import type {
	DbConnection,
	DbDataMigrationMode,
	DbDataMigrationPreview,
	DbDataMigrationResult,
	DbMigrationTableSummary,
	DbSchemaApplyResult,
	DbSchemaComparisonResult,
	WorkspaceData
} from '$lib/types/workspace';
import { withDbConnection } from '../drivers/db-session';
import { quoteIdentifier, validateSafeWhereClause } from '../drivers/sql-helpers';
import { writeBatchRows } from './batch-writer';
import {
	buildMigrationSqlScript,
	compareTableSchemas,
	engineToDialect,
	fetchDatabases,
	fetchTableSchema,
	fetchTables
} from './introspect';
import { invalidateTableSchemaCache } from './schema-cache';

function requireDbConnection(workspace: WorkspaceData, connectionId?: string, role = 'Database'): DbConnection {
	const dbConns = workspace.connections.filter((c): c is DbConnection => c.type === 'db');
	if (!connectionId?.trim()) {
		throw new Error(`${role} connection is not selected. Configure a database connection first.`);
	}
	const found = dbConns.find((c) => c.id === connectionId);
	if (!found) {
		throw new Error(`${role} connection "${connectionId}" was not found.`);
	}
	return found;
}

export async function listMigrationDatabases(
	workspace: WorkspaceData,
	connectionId?: string,
	refresh?: boolean
): Promise<string[]> {
	const conn = requireDbConnection(workspace, connectionId, 'Database');
	return fetchDatabases(workspace, conn.id, { refresh });
}

export async function listMigrationTables(
	workspace: WorkspaceData,
	connectionId?: string,
	database?: string,
	refresh?: boolean
): Promise<DbMigrationTableSummary[]> {
	const conn = requireDbConnection(workspace, connectionId, 'Database');
	const db = database?.trim() || conn.database;
	return fetchTables(workspace, conn.id, db, { refresh });
}

export async function compareMigrationSchemas(
	workspace: WorkspaceData,
	input: {
		sourceConnectionId?: string;
		sourceDatabase?: string;
		sourceTable?: string;
		targetConnectionId?: string;
		targetDatabase?: string;
		targetTable?: string;
		refresh?: boolean;
	}
): Promise<DbSchemaComparisonResult> {
	const srcConn = requireDbConnection(workspace, input.sourceConnectionId, 'Source');
	const tgtConn = requireDbConnection(workspace, input.targetConnectionId, 'Target');
	const srcDb = input.sourceDatabase?.trim() || srcConn.database;
	const tgtDb = input.targetDatabase?.trim() || tgtConn.database;
	const srcTbl = input.sourceTable?.trim();
	const tgtTbl = input.targetTable?.trim() || srcTbl;
	if (!srcTbl || !tgtTbl) {
		throw new Error('Both source and target table names are required.');
	}

	const [sourceSchema, targetSchema] = await Promise.all([
		fetchTableSchema(workspace, srcConn.id, srcDb, srcTbl, { refresh: input.refresh }),
		fetchTableSchema(workspace, tgtConn.id, tgtDb, tgtTbl, { refresh: input.refresh })
	]);

	const sourceLabel = `${srcConn.name} · ${srcDb}.${srcTbl}`;
	const targetLabel = `${tgtConn.name} · ${tgtDb}.${tgtTbl}`;
	const { diffs, warnings } = compareTableSchemas(sourceSchema, targetSchema, tgtConn.engine);

	const summary = {
		added: diffs.filter((d) => d.kind === 'added').length,
		modified: diffs.filter((d) => d.kind === 'modified').length,
		removed: diffs.filter((d) => d.kind === 'removed').length,
		matched: diffs.filter((d) => d.kind === 'matched').length
	};

	return {
		sourceLabel,
		targetLabel,
		sourceTable: sourceSchema,
		targetTable: targetSchema,
		diffs,
		summary,
		sqlScript: buildMigrationSqlScript(diffs, undefined, sourceLabel, targetLabel),
		warnings
	};
}

export async function generateMigrationScript(
	workspace: WorkspaceData,
	input: {
		sourceConnectionId?: string;
		sourceDatabase?: string;
		sourceTable?: string;
		targetConnectionId?: string;
		targetDatabase?: string;
		targetTable?: string;
		selectedDiffIds?: string[];
	}
): Promise<string> {
	const comparison = await compareMigrationSchemas(workspace, input);
	return buildMigrationSqlScript(
		comparison.diffs,
		input.selectedDiffIds,
		comparison.sourceLabel,
		comparison.targetLabel
	);
}

export async function applySchemaMigration(
	workspace: WorkspaceData,
	input: {
		sourceConnectionId?: string;
		sourceDatabase?: string;
		sourceTable?: string;
		targetConnectionId?: string;
		targetDatabase?: string;
		targetTable?: string;
		selectedDiffIds: string[];
	}
): Promise<DbSchemaApplyResult> {
	const startedAt = Date.now();
	const selectedSet = new Set(input.selectedDiffIds);
	const comparison = await compareMigrationSchemas(workspace, {
		...input,
		refresh: true
	});

	const chosenDiffs = comparison.diffs.filter(
		(d) => selectedSet.has(d.id) && d.kind !== 'matched' && Boolean(d.sqlPreview)
	);
	if (chosenDiffs.length === 0) {
		throw new Error('No applicable schema changes matched the selected diff IDs.');
	}

	const tgtConn = requireDbConnection(workspace, input.targetConnectionId, 'Target');
	const tgtDb = input.targetDatabase?.trim() || tgtConn.database;
	const tgtTbl = input.targetTable?.trim() || input.sourceTable?.trim() || '';

	const appliedIds: string[] = [];
	const errors: Array<{ diffId: string; statement: string; error: string }> = [];
	let statementsExecuted = 0;

	await withDbConnection(
		workspace,
		tgtConn.id,
		async (session) => {
			await session.driver.execute(session.handle, session.driver.engine === 'mysql' ? 'START TRANSACTION' : 'BEGIN');
			try {
				for (const diff of chosenDiffs) {
					const stmts = diff.sqlPreview
						.split(/;\s*(?:\r?\n|$)/)
						.map((s) => s.trim())
						.filter(Boolean);
					for (const stmt of stmts) {
						try {
							await session.driver.execute(session.handle, stmt);
							statementsExecuted++;
						} catch (err) {
							errors.push({
								diffId: diff.id,
								statement: stmt,
								error: err instanceof Error ? err.message : 'DDL statement failed.'
							});
							throw err;
						}
					}
					appliedIds.push(diff.id);
				}
				await session.driver.execute(session.handle, 'COMMIT');
			} catch {
				await session.driver.execute(session.handle, 'ROLLBACK').catch(() => {});
			}
		},
		tgtDb
	);

	await invalidateTableSchemaCache(tgtConn.id, tgtDb, tgtTbl, workspace.settings.dataDir);

	const ok = errors.length === 0;
	return {
		ok,
		appliedIds,
		statementsExecuted,
		durationMs: Date.now() - startedAt,
		message: ok
			? `Applied ${appliedIds.length} schema change(s) (${statementsExecuted} DDL statement(s)) to ${tgtDb}.${tgtTbl}.`
			: `Schema migration rolled back after error on ${errors[0]?.diffId}: ${errors[0]?.error}`,
		errors
	};
}

export async function previewMigrationData(
	workspace: WorkspaceData,
	input: {
		sourceConnectionId?: string;
		sourceDatabase?: string;
		sourceTable?: string;
		selectedColumns?: string[];
		whereClause?: string;
	}
): Promise<DbDataMigrationPreview> {
	const srcConn = requireDbConnection(workspace, input.sourceConnectionId, 'Source');
	const srcDb = input.sourceDatabase?.trim() || srcConn.database;
	const srcTbl = input.sourceTable?.trim();
	if (!srcTbl) {
		throw new Error('Source table is required.');
	}

	const dialect = engineToDialect(srcConn.engine);
	const schema = await fetchTableSchema(workspace, srcConn.id, srcDb, srcTbl);
	const validColNames = new Set(schema.columns.map((c) => c.name));

	const requestedCols = (input.selectedColumns ?? []).filter((c) => validColNames.has(c));
	const columns = requestedCols.length > 0 ? requestedCols : schema.columns.map((c) => c.name);
	if (columns.length === 0) {
		throw new Error(`No columns found for "${srcTbl}".`);
	}

	const safeWhere = validateSafeWhereClause(input.whereClause || '');
	const qCols = columns.map((c) => quoteIdentifier(c, dialect)).join(', ');
	const qTbl = quoteIdentifier(srcTbl, dialect);
	const whereSql = safeWhere ? ` WHERE ${safeWhere}` : '';
	const sql = `SELECT ${qCols} FROM ${qTbl}${whereSql} LIMIT 25`;

	const rows = await withDbConnection(
		workspace,
		srcConn.id,
		async (session) => {
			const res = await session.driver.query<Record<string, unknown>>(session.handle, sql);
			return res.rows;
		},
		srcDb
	);

	return {
		columns,
		rows,
		matchedWhereClause: safeWhere || '(no filter — all records)'
	};
}

export async function runDataMigration(
	workspace: WorkspaceData,
	input: {
		sourceConnectionId?: string;
		sourceDatabase?: string;
		sourceTable?: string;
		targetConnectionId?: string;
		targetDatabase?: string;
		targetTable?: string;
		selectedColumns?: string[];
		whereClause?: string;
		mode?: DbDataMigrationMode;
		keyColumns?: string[];
		updateColumns?: string[];
		batchSize?: number;
		truncateTargetBeforeInsert?: boolean;
	}
): Promise<DbDataMigrationResult> {
	const startedAt = Date.now();
	const srcConn = requireDbConnection(workspace, input.sourceConnectionId, 'Source');
	const tgtConn = requireDbConnection(workspace, input.targetConnectionId, 'Target');
	const srcDb = input.sourceDatabase?.trim() || srcConn.database;
	const tgtDb = input.targetDatabase?.trim() || tgtConn.database;
	const srcTbl = input.sourceTable?.trim();
	const tgtTbl = input.targetTable?.trim() || srcTbl;
	if (!srcTbl || !tgtTbl) {
		throw new Error('Source and target tables are required.');
	}

	const mode: DbDataMigrationMode =
		input.mode === 'update' || input.mode === 'upsert' ? input.mode : 'insert';
	const batchSize = Math.max(10, Math.min(5000, Number(input.batchSize) || 500));

	const [srcSchema, tgtSchema] = await Promise.all([
		fetchTableSchema(workspace, srcConn.id, srcDb, srcTbl, { refresh: true }),
		fetchTableSchema(workspace, tgtConn.id, tgtDb, tgtTbl, { refresh: true })
	]);

	const srcValid = new Set(srcSchema.columns.map((c) => c.name));
	const tgtValid = new Set(tgtSchema.columns.map((c) => c.name));
	const requestedCols = (input.selectedColumns ?? []).filter((c) => srcValid.has(c) && tgtValid.has(c));
	if (requestedCols.length === 0) {
		throw new Error(
			'Select at least one column present in both source and target tables before running data migration.'
		);
	}

	const srcDialect = engineToDialect(srcConn.engine);
	const tgtDialect = engineToDialect(tgtConn.engine);
	const keyColumns = (input.keyColumns ?? []).filter((k) => requestedCols.includes(k));
	const updateColumns = (input.updateColumns ?? []).filter((c) => requestedCols.includes(c));
	if ((mode === 'update' || (mode === 'upsert' && tgtDialect !== 'mysql')) && keyColumns.length === 0) {
		throw new Error(`${mode.toUpperCase()} mode requires at least one key column included in selected columns.`);
	}

	const safeWhere = validateSafeWhereClause(input.whereClause || '');
	const qSrcTbl = quoteIdentifier(srcTbl, srcDialect);
	const qTgtTbl = quoteIdentifier(tgtTbl, tgtDialect);
	const qSrcCols = requestedCols.map((c) => quoteIdentifier(c, srcDialect)).join(', ');
	const whereSql = safeWhere ? ` WHERE ${safeWhere}` : '';

	const orderCols =
		keyColumns.length > 0
			? keyColumns
			: srcSchema.columns.filter((c) => c.isPrimaryKey && srcValid.has(c.name)).map((c) => c.name);
	const orderSql =
		orderCols.length > 0
			? ` ORDER BY ${orderCols.map((c) => quoteIdentifier(c, srcDialect)).join(', ')}`
			: '';

	// Compute counts ONLY when executing migration
	const sourceRecordCount = await withDbConnection(
		workspace,
		srcConn.id,
		async (session) => {
			const res = await session.driver.query<{ cnt: string | number }>(
				session.handle,
				`SELECT COUNT(*) AS cnt FROM ${qSrcTbl}${whereSql}`
			);
			return Number(res.rows[0]?.cnt ?? 0);
		},
		srcDb
	);

	let targetRecordCountBefore = 0;
	let inserted = 0;
	let updated = 0;
	let skipped = 0;
	let failed = 0;
	let totalProcessed = 0;
	const errors: DbDataMigrationResult['errors'] = [];

	await withDbConnection(
		workspace,
		tgtConn.id,
		async (tgtSession) => {
			const beforeRes = await tgtSession.driver.query<{ cnt: string | number }>(
				tgtSession.handle,
				`SELECT COUNT(*) AS cnt FROM ${qTgtTbl}`
			);
			targetRecordCountBefore = Number(beforeRes.rows[0]?.cnt ?? 0);

			if (mode === 'insert' && input.truncateTargetBeforeInsert) {
				const truncateSql =
					tgtDialect === 'pg'
						? `TRUNCATE TABLE ${qTgtTbl} RESTART IDENTITY CASCADE`
						: `TRUNCATE TABLE ${qTgtTbl}`;
				await tgtSession.driver.execute(tgtSession.handle, truncateSql);
				targetRecordCountBefore = 0;
			}

			for (let offset = 0; offset < sourceRecordCount; offset += batchSize) {
				const chunkRows = await withDbConnection(
					workspace,
					srcConn.id,
					async (srcSession) => {
						const res = await srcSession.driver.query<Record<string, unknown>>(
							srcSession.handle,
							`SELECT ${qSrcCols} FROM ${qSrcTbl}${whereSql}${orderSql} LIMIT ${batchSize} OFFSET ${offset}`
						);
						return res.rows;
					},
					srcDb
				);

				if (chunkRows.length === 0) break;

				const tgtPkColumns = tgtSchema.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
				const batchRes = await writeBatchRows(tgtSession, {
					table: tgtTbl,
					columns: requestedCols,
					rows: chunkRows,
					writeMode: mode,
					duplicatePolicy: mode === 'insert' ? 'fail' : 'update',
					keyColumns,
					primaryKeyColumns: tgtPkColumns,
					updateColumns,
					batchSize,
					stopOnError: false,
					rowOffset: offset
				});

				totalProcessed += chunkRows.length;
				inserted += batchRes.inserted;
				updated += batchRes.updated;
				skipped += batchRes.skipped;
				failed += batchRes.failed;
				for (const err of batchRes.errors) {
					if (errors.length < 50) {
						errors.push({
							rowIndex: err.rowIndex,
							keyValue: err.keyValue,
							error: err.error
						});
					}
				}
			}
		},
		tgtDb
	);

	const targetRecordCountAfter = await withDbConnection(
		workspace,
		tgtConn.id,
		async (tgtSession) => {
			const res = await tgtSession.driver.query<{ cnt: string | number }>(
				tgtSession.handle,
				`SELECT COUNT(*) AS cnt FROM ${qTgtTbl}`
			);
			return Number(res.rows[0]?.cnt ?? 0);
		},
		tgtDb
	);

	const ok = failed === 0;
	return {
		ok,
		mode,
		sourceRecordCount,
		targetRecordCountBefore,
		targetRecordCountAfter,
		totalProcessed,
		inserted,
		updated,
		skipped,
		failed,
		durationMs: Date.now() - startedAt,
		message: ok
			? `Completed ${mode.toUpperCase()} migration (${totalProcessed.toLocaleString()} rows processed: ${inserted} inserted, ${updated} updated, ${skipped} skipped).`
			: `Completed ${mode.toUpperCase()} migration with ${failed} row failure(s) (${inserted} inserted, ${updated} updated, ${skipped} skipped).`,
		errors
	};
}
