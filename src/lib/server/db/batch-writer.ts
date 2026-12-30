import * as i18n from '$lib/paraglide/messages';
import type { ImporterDuplicatePolicy, ImporterWriteMode } from '$lib/types/workspace';
import type { DbSession } from '../drivers/db-session';
import { engineToDialect, quoteIdentifier, type SqlDialect } from '../drivers/sql-helpers';
import { statementReturnsRows, type SqliteDbClient } from '../drivers/sqlite';

export interface BatchWriteOptions {
	table: string;
	columns: string[];
	rows: Record<string, unknown>[];
	writeMode: ImporterWriteMode;
	duplicatePolicy?: ImporterDuplicatePolicy;
	keyColumns?: string[];
	primaryKeyColumns?: string[];
	updateColumns?: string[];
	batchSize?: number;
	stopOnError?: boolean;
	rowOffset?: number;
}

export interface BatchRowFailure {
	rowIndex: number;
	keyValue?: string;
	error: string;
	rawPreview?: string;
}

export interface BatchWriteResult {
	inserted: number;
	updated: number;
	skipped: number;
	failed: number;
	batchesCompleted: number;
	totalBatches: number;
	errors: BatchRowFailure[];
}

function summarizeRowPreview(row: Record<string, unknown>): string {
	try {
		const raw = JSON.stringify(row);
		return raw.length > 180 ? `${raw.slice(0, 177)}...` : raw;
	} catch {
		return '[unserializable row]';
	}
}

function summarizeKeyValue(row: Record<string, unknown>, keyColumns: string[]): string | undefined {
	if (keyColumns.length === 0) return undefined;
	const parts = keyColumns.map((k) => row[k]).filter((v) => v !== undefined && v !== null);
	return parts.length > 0 ? parts.map(String).join(':') : undefined;
}

function buildInsertChunkSql(
	dialect: SqlDialect,
	table: string,
	columns: string[],
	chunk: Record<string, unknown>[],
	effectiveMode: 'insert' | 'upsert',
	duplicatePolicy: ImporterDuplicatePolicy,
	keyColumns: string[],
	updateColumns: string[]
): { sql: string; values: unknown[] } {
	const qTable = quoteIdentifier(table, dialect);
	const qCols = columns.map((c) => quoteIdentifier(c, dialect)).join(', ');
	const values: unknown[] = [];
	const tuples: string[] = [];

	for (const row of chunk) {
		const placeholders: string[] = [];
		for (const col of columns) {
			values.push(row[col] === undefined ? null : row[col]);
			placeholders.push(dialect === 'pg' ? `$${values.length}` : '?');
		}
		tuples.push(`(${placeholders.join(', ')})`);
	}

	const keySet = new Set(keyColumns.map((k) => k.toLowerCase()));
	const effectiveUpdateCols = (
		updateColumns.length > 0
			? updateColumns.filter((c) => columns.includes(c))
			: columns.filter((c) => !keySet.has(c.toLowerCase()))
	);

	if (dialect === 'pg') {
		let suffix = '';
		if (effectiveMode === 'upsert' || (effectiveMode === 'insert' && (duplicatePolicy === 'update' || duplicatePolicy === 'overwrite'))) {
			if (keyColumns.length > 0) {
				const qKeys = keyColumns.map((k) => quoteIdentifier(k, 'pg')).join(', ');
				suffix =
					effectiveUpdateCols.length > 0
						? ` ON CONFLICT (${qKeys}) DO UPDATE SET ${effectiveUpdateCols
								.map((c) => `${quoteIdentifier(c, 'pg')} = EXCLUDED.${quoteIdentifier(c, 'pg')}`)
								.join(', ')}`
						: ` ON CONFLICT (${qKeys}) DO NOTHING`;
			}
		} else if (effectiveMode === 'insert' && duplicatePolicy === 'skip') {
			if (keyColumns.length > 0) {
				const qKeys = keyColumns.map((k) => quoteIdentifier(k, 'pg')).join(', ');
				suffix = ` ON CONFLICT (${qKeys}) DO NOTHING`;
			} else {
				suffix = ' ON CONFLICT DO NOTHING';
			}
		}

		// Postgres system column xmax = 0 indicates a fresh insert vs update in ON CONFLICT
		const returning =
			suffix.includes('DO UPDATE') ? ' RETURNING (xmax = 0) AS _inserted' : '';

		return {
			sql: `INSERT INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')}${suffix}${returning}`,
			values
		};
	}

	if (dialect === 'sqlite') {
		if (effectiveMode === 'insert' && duplicatePolicy === 'skip') {
			return {
				sql: `INSERT OR IGNORE INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')}`,
				values
			};
		}
		if (
			effectiveMode === 'upsert' ||
			(effectiveMode === 'insert' &&
				(duplicatePolicy === 'update' || duplicatePolicy === 'overwrite'))
		) {
			if (keyColumns.length > 0) {
				const qKeys = keyColumns.map((k) => quoteIdentifier(k, 'sqlite')).join(', ');
				const suffix =
					effectiveUpdateCols.length > 0
						? ` ON CONFLICT (${qKeys}) DO UPDATE SET ${effectiveUpdateCols
								.map(
									(c) =>
										`${quoteIdentifier(c, 'sqlite')} = excluded.${quoteIdentifier(c, 'sqlite')}`
								)
								.join(', ')}`
						: ` ON CONFLICT (${qKeys}) DO NOTHING`;
				return {
					sql: `INSERT INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')}${suffix}`,
					values
				};
			}
		}
		return {
			sql: `INSERT INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')}`,
			values
		};
	}

	// MySQL
	if (effectiveMode === 'insert' && duplicatePolicy === 'skip') {
		return {
			sql: `INSERT IGNORE INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')}`,
			values
		};
	}
	if (effectiveMode === 'upsert' || (effectiveMode === 'insert' && (duplicatePolicy === 'update' || duplicatePolicy === 'overwrite'))) {
		const updateSet =
			effectiveUpdateCols.length > 0
				? effectiveUpdateCols
						.map((c) => `${quoteIdentifier(c, 'mysql')} = VALUES(${quoteIdentifier(c, 'mysql')})`)
						.join(', ')
				: keyColumns.length > 0
					? `${quoteIdentifier(keyColumns[0], 'mysql')} = VALUES(${quoteIdentifier(keyColumns[0], 'mysql')})`
					: `${quoteIdentifier(columns[0], 'mysql')} = VALUES(${quoteIdentifier(columns[0], 'mysql')})`;
		return {
			sql: `INSERT INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')} ON DUPLICATE KEY UPDATE ${updateSet}`,
			values
		};
	}

	return {
		sql: `INSERT INTO ${qTable} (${qCols}) VALUES ${tuples.join(', ')}`,
		values
	};
}

async function execRawSql(
	session: DbSession,
	sql: string,
	values: unknown[]
): Promise<{ rowCount: number; affectedRows: number; changedRows?: number; rows: Record<string, unknown>[] }> {
	if (session.driver.engine === 'postgres') {
		const client = session.handle.client as {
			query: (text: string, vals: unknown[]) => Promise<{ rowCount: number | null; rows: Record<string, unknown>[] }>;
		};
		const res = await client.query(sql, values);
		return {
			rowCount: res.rowCount ?? res.rows?.length ?? 0,
			affectedRows: res.rowCount ?? 0,
			rows: res.rows ?? []
		};
	}

	if (session.driver.engine === 'mysql') {
		const conn = session.handle.client as {
			query: (
				sql: string,
				vals: unknown[]
			) => Promise<[unknown, unknown]>;
		};
		const [res] = await conn.query(sql, values);
		if (Array.isArray(res)) {
			return { rowCount: res.length, affectedRows: res.length, rows: res as Record<string, unknown>[] };
		}
		const header = res as { affectedRows?: number; changedRows?: number };
		return {
			rowCount: header.affectedRows ?? 0,
			affectedRows: header.affectedRows ?? 0,
			changedRows: header.changedRows,
			rows: []
		};
	}

	if (session.driver.engine === 'sqlite') {
		const client = session.handle.client as SqliteDbClient;
		const stmt = client.prepare(sql);
		if (statementReturnsRows(sql, stmt)) {
			const rows = stmt.all(...values);
			return { rowCount: rows.length, affectedRows: rows.length, rows };
		}
		const info = stmt.run(...values);
		const affected = Number(info.changes ?? 0);
		return { rowCount: affected, affectedRows: affected, rows: [] };
	}

	throw new Error(i18n.srv_db_unsupported_engine({ engine: session.driver.engine }));
}

function buildKeyTupleSignature(row: Record<string, unknown>, keyColumns: string[]): string | null {
	const parts: string[] = [];
	for (const k of keyColumns) {
		const v = row[k];
		if (v === null || v === undefined) return null;
		parts.push(String(v));
	}
	return parts.join('\u0000');
}

async function fetchExistingMysqlKeys(
	session: DbSession,
	table: string,
	keyColumns: string[],
	chunk: Record<string, unknown>[]
): Promise<Set<string>> {
	const existing = new Set<string>();
	const validRows = chunk.filter((r) => keyColumns.every((k) => r[k] !== null && r[k] !== undefined));
	if (validRows.length === 0) return existing;

	const qTable = quoteIdentifier(table, 'mysql');
	const qSelectCols = keyColumns.map((k) => quoteIdentifier(k, 'mysql')).join(', ');
	const values: unknown[] = [];
	let whereSql: string;

	if (keyColumns.length === 1) {
		const k = keyColumns[0];
		const placeholders = validRows.map((r) => {
			values.push(r[k]);
			return '?';
		});
		whereSql = `${quoteIdentifier(k, 'mysql')} IN (${placeholders.join(', ')})`;
	} else {
		const tuples = validRows.map((r) => {
			const phs = keyColumns.map((k) => {
				values.push(r[k]);
				return '?';
			});
			return `(${phs.join(', ')})`;
		});
		whereSql = `(${qSelectCols}) IN (${tuples.join(', ')})`;
	}

	const res = await execRawSql(session, `SELECT ${qSelectCols} FROM ${qTable} WHERE ${whereSql}`, values);
	for (const row of res.rows) {
		const sig = buildKeyTupleSignature(row, keyColumns);
		if (sig !== null) existing.add(sig);
	}
	return existing;
}

async function executeUpdateRow(
	session: DbSession,
	dialect: SqlDialect,
	table: string,
	setColumns: string[],
	keyColumns: string[],
	row: Record<string, unknown>
): Promise<boolean> {
	if (setColumns.length === 0 || keyColumns.length === 0) {
		throw new Error(i18n.srv_bw_update_cols_req());
	}
	const qTable = quoteIdentifier(table, dialect);
	const values: unknown[] = [];
	const setParts = setColumns.map((c) => {
		values.push(row[c] === undefined ? null : row[c]);
		const ph = dialect === 'pg' ? `$${values.length}` : '?';
		return `${quoteIdentifier(c, dialect)} = ${ph}`;
	});
	const whereParts = keyColumns.map((k) => {
		const val = row[k];
		if (val === null || val === undefined) {
			return `${quoteIdentifier(k, dialect)} IS NULL`;
		}
		values.push(val);
		const ph = dialect === 'pg' ? `$${values.length}` : '?';
		return `${quoteIdentifier(k, dialect)} = ${ph}`;
	});
	const sql = `UPDATE ${qTable} SET ${setParts.join(', ')} WHERE ${whereParts.join(' AND ')}`;
	const res = await execRawSql(session, sql, values);
	return res.affectedRows > 0;
}

export async function writeBatchRows(
	session: DbSession,
	options: BatchWriteOptions
): Promise<BatchWriteResult> {
	const dialect: SqlDialect = engineToDialect(session.driver.engine);
	const columns = options.columns.filter((c) => c.trim().length > 0);
	const rows = options.rows;
	if (columns.length === 0 || rows.length === 0) {
		return {
			inserted: 0,
			updated: 0,
			skipped: 0,
			failed: 0,
			batchesCompleted: 0,
			totalBatches: 0,
			errors: []
		};
	}

	const keyColumns = (options.keyColumns ?? []).filter((k) => columns.includes(k));
	const updateColumns = options.updateColumns ?? [];
	const duplicatePolicy = options.duplicatePolicy ?? 'fail';
	// Keep parameter count safely below Postgres 65,535 param limit
	const maxRowsPerSql = Math.max(1, Math.min(options.batchSize || 250, Math.floor(4000 / columns.length)));
	const totalBatches = Math.ceil(rows.length / maxRowsPerSql);
	const rowOffset = options.rowOffset ?? 0;

	let inserted = 0;
	let updated = 0;
	let skipped = 0;
	let failed = 0;
	let batchesCompleted = 0;
	const errors: BatchRowFailure[] = [];

	const effectiveWriteMode: ImporterWriteMode =
		options.writeMode === 'insert' &&
		(duplicatePolicy === 'update' || duplicatePolicy === 'overwrite')
			? 'upsert'
			: options.writeMode;

	if (effectiveWriteMode === 'update') {
		if (keyColumns.length === 0) {
			throw new Error(i18n.srv_bw_update_matched_key_req());
		}
		const keySet = new Set(keyColumns.map((k) => k.toLowerCase()));
		const setCols = (
			updateColumns.length > 0
				? updateColumns.filter((c) => columns.includes(c) && !keySet.has(c.toLowerCase()))
				: columns.filter((c) => !keySet.has(c.toLowerCase()))
		);

		await execRawSql(session, dialect === 'pg' ? 'BEGIN' : 'START TRANSACTION', []);
		try {
			for (let idx = 0; idx < rows.length; idx++) {
				const row = rows[idx];
				try {
					const matched = await executeUpdateRow(
						session,
						dialect,
						options.table,
						setCols,
						keyColumns,
						row
					);
					if (matched) updated++;
					else skipped++;
				} catch (err) {
					failed++;
					errors.push({
						rowIndex: rowOffset + idx + 1,
						keyValue: summarizeKeyValue(row, keyColumns),
						error: err instanceof Error ? err.message : i18n.srv_bw_row_update_failed(),
						rawPreview: summarizeRowPreview(row)
					});
					if (options.stopOnError) {
						throw err;
					}
				}
			}
			await execRawSql(session, 'COMMIT', []);
			batchesCompleted = totalBatches;
		} catch (err) {
			await execRawSql(session, 'ROLLBACK', []).catch(() => {});
			if (!options.stopOnError) {
				throw err;
			}
		}
		return { inserted, updated, skipped, failed, batchesCompleted, totalBatches, errors };
	}

	if (effectiveWriteMode === 'upsert' && dialect !== 'mysql' && keyColumns.length === 0) {
		throw new Error(i18n.srv_bw_upsert_key_req());
	}

	// MySQL key-aware UPSERT:
	// MySQL's ON DUPLICATE KEY UPDATE triggers on ANY primary/unique index (ignoring keyColumns)
	// and cannot accurately distinguish unchanged duplicates from inserts via affectedRows.
	// Instead, match explicitly on keyColumns, UPDATE existing rows, and INSERT missing rows.
	if (dialect === 'mysql' && effectiveWriteMode === 'upsert' && keyColumns.length > 0) {
		const keySet = new Set(keyColumns.map((k) => k.toLowerCase()));
		const pkSet = new Set((options.primaryKeyColumns ?? []).map((p) => p.toLowerCase()));
		// Exclude keyColumns and non-key primary key columns from UPDATE SET to prevent PK collisions
		const setCols = (
			updateColumns.length > 0
				? updateColumns.filter((c) => columns.includes(c) && !keySet.has(c.toLowerCase()))
				: columns.filter((c) => !keySet.has(c.toLowerCase()) && !pkSet.has(c.toLowerCase()))
		);

		for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
			const start = batchIdx * maxRowsPerSql;
			const chunk = rows.slice(start, start + maxRowsPerSql);
			const existingKeys = await fetchExistingMysqlKeys(session, options.table, keyColumns, chunk);

			const toInsert: Array<{ row: Record<string, unknown>; rowIndex: number }> = [];
			const toUpdate: Array<{ row: Record<string, unknown>; rowIndex: number }> = [];

			for (let i = 0; i < chunk.length; i++) {
				const row = chunk[i];
				const sig = buildKeyTupleSignature(row, keyColumns);
				if (sig !== null && existingKeys.has(sig)) {
					toUpdate.push({ row, rowIndex: rowOffset + start + i + 1 });
				} else {
					toInsert.push({ row, rowIndex: rowOffset + start + i + 1 });
				}
			}

			// 1. Insert rows whose keyColumns do not exist in target
			if (toInsert.length > 0) {
				const insertChunk = toInsert.map((item) => item.row);
				const batchInsert = buildInsertChunkSql(
					'mysql',
					options.table,
					columns,
					insertChunk,
					'insert',
					'fail',
					keyColumns,
					updateColumns
				);
				try {
					const res = await execRawSql(session, batchInsert.sql, batchInsert.values);
					inserted += res.affectedRows > 0 ? res.affectedRows : insertChunk.length;
				} catch (batchErr) {
					if (options.stopOnError) {
						failed += 1;
						errors.push({
							rowIndex: toInsert[0].rowIndex,
							keyValue: summarizeKeyValue(toInsert[0].row, keyColumns),
							error: batchErr instanceof Error ? batchErr.message : i18n.srv_bw_batch_insert_failed(),
							rawPreview: summarizeRowPreview(toInsert[0].row)
						});
						return { inserted, updated, skipped, failed, batchesCompleted, totalBatches, errors };
					}
					for (const item of toInsert) {
						const single = buildInsertChunkSql(
							'mysql',
							options.table,
							columns,
							[item.row],
							'insert',
							'fail',
							keyColumns,
							updateColumns
						);
						try {
							await execRawSql(session, single.sql, single.values);
							inserted++;
						} catch (rowErr) {
							failed++;
							errors.push({
								rowIndex: item.rowIndex,
								keyValue: summarizeKeyValue(item.row, keyColumns),
								error: rowErr instanceof Error ? rowErr.message : i18n.srv_bw_row_insert_failed(),
								rawPreview: summarizeRowPreview(item.row)
							});
						}
					}
				}
			}

			// 2. Update rows whose keyColumns already exist in target
			for (const item of toUpdate) {
				if (setCols.length === 0) {
					skipped++;
					continue;
				}
				try {
					const qTable = quoteIdentifier(options.table, 'mysql');
					const values: unknown[] = [];
					const setParts = setCols.map((c) => {
						values.push(item.row[c] === undefined ? null : item.row[c]);
						return `${quoteIdentifier(c, 'mysql')} = ?`;
					});
					const whereParts = keyColumns.map((k) => {
						values.push(item.row[k]);
						return `${quoteIdentifier(k, 'mysql')} = ?`;
					});
					const res = await execRawSql(
						session,
						`UPDATE ${qTable} SET ${setParts.join(', ')} WHERE ${whereParts.join(' AND ')}`,
						values
					);
					if ((res.changedRows ?? res.affectedRows) > 0) {
						updated++;
					} else {
						skipped++;
					}
				} catch (rowErr) {
					failed++;
					errors.push({
						rowIndex: item.rowIndex,
						keyValue: summarizeKeyValue(item.row, keyColumns),
						error: rowErr instanceof Error ? rowErr.message : i18n.srv_bw_row_update_failed(),
						rawPreview: summarizeRowPreview(item.row)
					});
					if (options.stopOnError) {
						return { inserted, updated, skipped, failed, batchesCompleted, totalBatches, errors };
					}
				}
			}

			batchesCompleted++;
		}

		return { inserted, updated, skipped, failed, batchesCompleted, totalBatches, errors };
	}

	// Batch INSERT / UPSERT
	for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
		const start = batchIdx * maxRowsPerSql;
		const chunk = rows.slice(start, start + maxRowsPerSql);
		const { sql, values } = buildInsertChunkSql(
			dialect,
			options.table,
			columns,
			chunk,
			effectiveWriteMode,
			duplicatePolicy,
			keyColumns,
			updateColumns
		);

		try {
			const res = await execRawSql(session, sql, values);
			batchesCompleted++;
			if (effectiveWriteMode === 'upsert') {
				if (dialect === 'pg' && res.rows.length > 0) {
					for (const r of res.rows) {
						if (r._inserted) inserted++;
						else updated++;
					}
				} else if (dialect === 'mysql') {
					// In MySQL ON DUPLICATE KEY UPDATE: 1 per inserted row, 2 per updated row, 0 per unchanged duplicate
					if (res.affectedRows === 0) {
						skipped += chunk.length;
					} else {
						const approxUpdated = Math.max(0, Math.min(chunk.length, res.affectedRows - chunk.length));
						const approxInserted = Math.max(0, Math.min(chunk.length - approxUpdated, res.affectedRows - approxUpdated * 2));
						const approxSkipped = Math.max(0, chunk.length - approxInserted - approxUpdated);
						inserted += approxInserted;
						updated += approxUpdated;
						skipped += approxSkipped;
					}
				} else {
					inserted += res.affectedRows;
				}
			} else if (duplicatePolicy === 'skip') {
				const ins = Math.min(chunk.length, res.affectedRows);
				inserted += ins;
				skipped += Math.max(0, chunk.length - ins);
			} else {
				inserted += chunk.length;
			}
		} catch (batchErr) {
			if (options.stopOnError) {
				// Find exact failing row for error clarity
				failed += 1;
				errors.push({
					rowIndex: rowOffset + start + 1,
					keyValue: summarizeKeyValue(chunk[0], keyColumns),
					error: batchErr instanceof Error ? batchErr.message : i18n.srv_bw_batch_insert_failed(),
					rawPreview: summarizeRowPreview(chunk[0])
				});
				return { inserted, updated, skipped, failed, batchesCompleted, totalBatches, errors };
			}

			// Fallback row-by-row for this failed chunk so valid rows still succeed
			batchesCompleted++;
			for (let rIdx = 0; rIdx < chunk.length; rIdx++) {
				const row = chunk[rIdx];
				const single = buildInsertChunkSql(
					dialect,
					options.table,
					columns,
					[row],
					effectiveWriteMode,
					duplicatePolicy,
					keyColumns,
					updateColumns
				);
				try {
					const singleRes = await execRawSql(session, single.sql, single.values);
					if (effectiveWriteMode === 'upsert') {
						if (dialect === 'pg' && singleRes.rows[0]) {
							if (singleRes.rows[0]._inserted) inserted++;
							else updated++;
						} else if (dialect === 'mysql') {
							if (singleRes.affectedRows >= 2) updated++;
							else if (singleRes.affectedRows === 1) inserted++;
							else skipped++;
						} else {
							inserted++;
						}
					} else if (duplicatePolicy === 'skip') {
						if (singleRes.affectedRows > 0) inserted++;
						else skipped++;
					} else {
						inserted++;
					}
				} catch (rowErr) {
					failed++;
					errors.push({
						rowIndex: rowOffset + start + rIdx + 1,
						keyValue: summarizeKeyValue(row, keyColumns),
						error: rowErr instanceof Error ? rowErr.message : i18n.srv_bw_row_insert_failed(),
						rawPreview: summarizeRowPreview(row)
					});
				}
			}
		}
	}

	return {
		inserted,
		updated,
		skipped,
		failed,
		batchesCompleted,
		totalBatches,
		errors
	};
}
