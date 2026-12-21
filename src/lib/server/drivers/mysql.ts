import * as i18n from '$lib/paraglide/messages';
import mysql, { type Connection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import type { DbConnection } from '$lib/types/workspace';
import { compileNamedSql, quoteIdentifier } from './sql-helpers';
import type {
	ActiveTunnel,
	SqlConnectionHandle,
	SqlDriver,
	SqlQueryOptions,
	SqlQueryResult
} from './types';

const MYSQL_PARAM_BATCH_LIMIT = 500;

function getMysqlConnection(handle: SqlConnectionHandle): Connection {
	if (handle.engine !== 'mysql' || !handle.client) {
		throw new Error(i18n.srv_mysql_invalid_handle());
	}
	return handle.client as Connection;
}

export class MysqlDriver implements SqlDriver {
	readonly engine = 'mysql' as const;

	async connect(config: DbConnection, tunnel?: ActiveTunnel | null): Promise<SqlConnectionHandle> {
		const host = tunnel ? tunnel.localHost : config.host;
		const port = tunnel ? tunnel.localPort : Number(config.port) || 3306;

		const conn = await mysql.createConnection({
			host,
			port,
			database: config.database,
			user: config.user,
			password: config.password,
			connectTimeout: 10000,
			dateStrings: true,
			enableKeepAlive: true,
			keepAliveInitialDelay: 15000
		});

		return {
			engine: this.engine,
			connectionId: config.id,
			client: conn,
			release: async () => {
				await conn.end().catch(() => {});
			}
		};
	}

	async query<T = Record<string, unknown>>(
		handle: SqlConnectionHandle,
		sql: string,
		params: Record<string, unknown> = {},
		options?: SqlQueryOptions
	): Promise<SqlQueryResult<T>> {
		const startedAt = Date.now();
		const conn = getMysqlConnection(handle);
		const compiled = compileNamedSql(sql, params, 'mysql');
		const timeoutMs =
			options?.timeoutMs && options.timeoutMs > 0 ? Math.floor(options.timeoutMs) : undefined;
		const [result] = timeoutMs
			? await conn.query<RowDataPacket[] | ResultSetHeader>(
					{ sql: compiled.text, timeout: timeoutMs },
					compiled.values
				)
			: await conn.query<RowDataPacket[] | ResultSetHeader>(compiled.text, compiled.values);

		if (Array.isArray(result)) {
			const rows = result as unknown as T[];
			return {
				rows,
				rowCount: rows.length,
				affectedRows: rows.length,
				durationMs: Date.now() - startedAt
			};
		}

		return {
			rows: [],
			rowCount: result.affectedRows ?? 0,
			affectedRows: result.affectedRows ?? 0,
			durationMs: Date.now() - startedAt
		};
	}

	async execute(
		handle: SqlConnectionHandle,
		sql: string,
		params: Record<string, unknown> = {}
	): Promise<SqlQueryResult> {
		return this.query(handle, sql, params);
	}

	async batchExecute(
		handle: SqlConnectionHandle,
		sql: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult> {
		const startedAt = Date.now();
		if (rows.length === 0) {
			return { rows: [], rowCount: 0, affectedRows: 0, durationMs: 0 };
		}
		const conn = getMysqlConnection(handle);
		const allRows: Record<string, unknown>[] = [];
		let totalAffected = 0;

		await conn.beginTransaction();
		try {
			for (const row of rows) {
				const compiled = compileNamedSql(sql, row, 'mysql');
				const [result] = await conn.query<RowDataPacket[] | ResultSetHeader>(
					compiled.text,
					compiled.values
				);
				if (Array.isArray(result)) {
					allRows.push(...(result as unknown as Record<string, unknown>[]));
					totalAffected += result.length;
				} else {
					totalAffected += result.affectedRows ?? 0;
				}
			}
			await conn.commit();
		} catch (err) {
			await conn.rollback().catch(() => {});
			throw err;
		}

		return {
			rows: allRows,
			rowCount: totalAffected,
			affectedRows: totalAffected,
			durationMs: Date.now() - startedAt
		};
	}

	async batchInsert(
		handle: SqlConnectionHandle,
		table: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult> {
		const startedAt = Date.now();
		if (rows.length === 0) {
			return { rows: [], rowCount: 0, affectedRows: 0, durationMs: 0 };
		}
		const columns = Array.from(
			new Set(rows.flatMap((r) => Object.keys(r).filter((k) => k.trim().length > 0)))
		);
		if (columns.length === 0) {
			throw new Error(i18n.srv_sql_batch_col_req());
		}

		const conn = getMysqlConnection(handle);
		const quotedTable = quoteIdentifier(table, 'mysql');
		const quotedCols = columns.map((c) => quoteIdentifier(c, 'mysql')).join(', ');
		let totalAffected = 0;

		await conn.beginTransaction();
		try {
			for (let offset = 0; offset < rows.length; offset += MYSQL_PARAM_BATCH_LIMIT) {
				const chunk = rows.slice(offset, offset + MYSQL_PARAM_BATCH_LIMIT);
				const values: unknown[] = [];
				const tuples: string[] = [];

				for (const row of chunk) {
					const placeholders: string[] = [];
					for (const col of columns) {
						values.push(row[col] ?? null);
						placeholders.push('?');
					}
					tuples.push(`(${placeholders.join(', ')})`);
				}

				const sql = `INSERT INTO ${quotedTable} (${quotedCols}) VALUES ${tuples.join(', ')}`;
				const [result] = await conn.query<ResultSetHeader>(sql, values);
				totalAffected += result.affectedRows ?? chunk.length;
			}
			await conn.commit();
		} catch (err) {
			await conn.rollback().catch(() => {});
			throw err;
		}

		return {
			rows: [],
			rowCount: totalAffected,
			affectedRows: totalAffected,
			durationMs: Date.now() - startedAt
		};
	}

	async upsert(
		handle: SqlConnectionHandle,
		table: string,
		keyColumn: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult> {
		const startedAt = Date.now();
		if (rows.length === 0) {
			return { rows: [], rowCount: 0, affectedRows: 0, durationMs: 0 };
		}
		if (!keyColumn.trim()) {
			throw new Error(i18n.srv_sql_upsert_key_req());
		}

		const columns = Array.from(
			new Set(rows.flatMap((r) => Object.keys(r).filter((k) => k.trim().length > 0)))
		);
		if (columns.length === 0) {
			throw new Error(i18n.srv_sql_upsert_col_req());
		}

		const conn = getMysqlConnection(handle);
		const quotedTable = quoteIdentifier(table, 'mysql');
		const quotedCols = columns.map((c) => quoteIdentifier(c, 'mysql')).join(', ');
		const updateCols = columns.filter((c) => c !== keyColumn);
		const duplicateClause =
			updateCols.length > 0
				? `ON DUPLICATE KEY UPDATE ${updateCols
						.map((c) => `${quoteIdentifier(c, 'mysql')} = VALUES(${quoteIdentifier(c, 'mysql')})`)
						.join(', ')}`
				: `ON DUPLICATE KEY UPDATE ${quoteIdentifier(keyColumn, 'mysql')} = VALUES(${quoteIdentifier(keyColumn, 'mysql')})`;

		let totalAffected = 0;

		await conn.beginTransaction();
		try {
			for (let offset = 0; offset < rows.length; offset += MYSQL_PARAM_BATCH_LIMIT) {
				const chunk = rows.slice(offset, offset + MYSQL_PARAM_BATCH_LIMIT);
				const values: unknown[] = [];
				const tuples: string[] = [];

				for (const row of chunk) {
					const placeholders: string[] = [];
					for (const col of columns) {
						values.push(row[col] ?? null);
						placeholders.push('?');
					}
					tuples.push(`(${placeholders.join(', ')})`);
				}

				const sql = `INSERT INTO ${quotedTable} (${quotedCols}) VALUES ${tuples.join(', ')} ${duplicateClause}`;
				const [result] = await conn.query<ResultSetHeader>(sql, values);
				totalAffected += result.affectedRows ?? chunk.length;
			}
			await conn.commit();
		} catch (err) {
			await conn.rollback().catch(() => {});
			throw err;
		}

		return {
			rows: [],
			rowCount: totalAffected,
			affectedRows: totalAffected,
			durationMs: Date.now() - startedAt
		};
	}

	async testConnection(
		config: DbConnection,
		tunnel?: ActiveTunnel | null
	): Promise<{ ok: boolean; latencyMs: number; message: string }> {
		const startedAt = Date.now();
		let handle: SqlConnectionHandle | null = null;
		try {
			handle = await this.connect(config, tunnel);
			await this.query(handle, 'SELECT 1 AS ok');
			return {
				ok: true,
				latencyMs: Date.now() - startedAt,
				message: i18n.srv_mysql_connected({
					host: config.host,
					port: String(config.port || '3306'),
					db: config.database || ''
				})
			};
		} catch (err) {
			return {
				ok: false,
				latencyMs: Date.now() - startedAt,
				message: err instanceof Error ? err.message : i18n.srv_mysql_conn_failed()
			};
		} finally {
			if (handle) await this.close(handle);
		}
	}

	async close(handle: SqlConnectionHandle): Promise<void> {
		await handle.release();
	}
}
