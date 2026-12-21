import * as i18n from '$lib/paraglide/messages';
import pg from 'pg';
import type { DbConnection } from '$lib/types/workspace';
import { compileNamedSql, quoteIdentifier } from './sql-helpers';
import type {
	ActiveTunnel,
	SqlConnectionHandle,
	SqlDriver,
	SqlQueryOptions,
	SqlQueryResult
} from './types';

const { Client } = pg;

const PG_PARAM_BATCH_LIMIT = 500;

function getPgClient(handle: SqlConnectionHandle): pg.Client {
	if (handle.engine !== 'postgres' || !handle.client) {
		throw new Error(i18n.srv_pg_invalid_handle());
	}
	return handle.client as pg.Client;
}

export class PostgresDriver implements SqlDriver {
	readonly engine = 'postgres' as const;

	async connect(config: DbConnection, tunnel?: ActiveTunnel | null): Promise<SqlConnectionHandle> {
		const host = tunnel ? tunnel.localHost : config.host;
		const port = tunnel ? tunnel.localPort : Number(config.port) || 5432;

		const client = new Client({
			host,
			port,
			database: config.database,
			user: config.user,
			password: config.password,
			connectionTimeoutMillis: 10000,
			keepAlive: true,
			keepAliveInitialDelayMillis: 15000
		});

		await client.connect();

		return {
			engine: this.engine,
			connectionId: config.id,
			client,
			release: async () => {
				await client.end().catch(() => {});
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
		const client = getPgClient(handle);
		const compiled = compileNamedSql(sql, params, 'pg');
		const timeoutMs =
			options?.timeoutMs && options.timeoutMs > 0 ? Math.floor(options.timeoutMs) : undefined;
		const res = timeoutMs
			? await client.query({
					text: compiled.text,
					values: compiled.values,
					query_timeout: timeoutMs
				} as pg.QueryConfig)
			: await client.query(compiled.text, compiled.values);
		const rows = (res.rows ?? []) as T[];
		return {
			rows,
			rowCount: res.rowCount ?? rows.length,
			affectedRows: res.rowCount ?? 0,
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
		const client = getPgClient(handle);
		const allRows: Record<string, unknown>[] = [];
		let totalAffected = 0;

		await client.query('BEGIN');
		try {
			for (const row of rows) {
				const compiled = compileNamedSql(sql, row, 'pg');
				const res = await client.query(compiled.text, compiled.values);
				if (res.rows?.length) allRows.push(...(res.rows as Record<string, unknown>[]));
				totalAffected += res.rowCount ?? 0;
			}
			await client.query('COMMIT');
		} catch (err) {
			await client.query('ROLLBACK').catch(() => {});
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

		const client = getPgClient(handle);
		const quotedTable = quoteIdentifier(table, 'pg');
		const quotedCols = columns.map((c) => quoteIdentifier(c, 'pg')).join(', ');
		const insertedRows: Record<string, unknown>[] = [];
		let totalAffected = 0;

		await client.query('BEGIN');
		try {
			for (let offset = 0; offset < rows.length; offset += PG_PARAM_BATCH_LIMIT) {
				const chunk = rows.slice(offset, offset + PG_PARAM_BATCH_LIMIT);
				const values: unknown[] = [];
				const tuples: string[] = [];

				for (const row of chunk) {
					const placeholders: string[] = [];
					for (const col of columns) {
						values.push(row[col] ?? null);
						placeholders.push(`$${values.length}`);
					}
					tuples.push(`(${placeholders.join(', ')})`);
				}

				const sql = `INSERT INTO ${quotedTable} (${quotedCols}) VALUES ${tuples.join(', ')} RETURNING *`;
				const res = await client.query(sql, values);
				insertedRows.push(...((res.rows ?? []) as Record<string, unknown>[]));
				totalAffected += res.rowCount ?? chunk.length;
			}
			await client.query('COMMIT');
		} catch (err) {
			await client.query('ROLLBACK').catch(() => {});
			throw err;
		}

		return {
			rows: insertedRows,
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

		const client = getPgClient(handle);
		const quotedTable = quoteIdentifier(table, 'pg');
		const quotedKey = quoteIdentifier(keyColumn, 'pg');
		const quotedCols = columns.map((c) => quoteIdentifier(c, 'pg')).join(', ');
		const updateCols = columns.filter((c) => c !== keyColumn);
		const conflictClause =
			updateCols.length > 0
				? `DO UPDATE SET ${updateCols
						.map((c) => `${quoteIdentifier(c, 'pg')} = EXCLUDED.${quoteIdentifier(c, 'pg')}`)
						.join(', ')}`
				: 'DO NOTHING';

		const upsertedRows: Record<string, unknown>[] = [];
		let totalAffected = 0;

		await client.query('BEGIN');
		try {
			for (let offset = 0; offset < rows.length; offset += PG_PARAM_BATCH_LIMIT) {
				const chunk = rows.slice(offset, offset + PG_PARAM_BATCH_LIMIT);
				const values: unknown[] = [];
				const tuples: string[] = [];

				for (const row of chunk) {
					const placeholders: string[] = [];
					for (const col of columns) {
						values.push(row[col] ?? null);
						placeholders.push(`$${values.length}`);
					}
					tuples.push(`(${placeholders.join(', ')})`);
				}

				const sql = `INSERT INTO ${quotedTable} (${quotedCols}) VALUES ${tuples.join(', ')} ON CONFLICT (${quotedKey}) ${conflictClause} RETURNING *`;
				const res = await client.query(sql, values);
				upsertedRows.push(...((res.rows ?? []) as Record<string, unknown>[]));
				totalAffected += res.rowCount ?? chunk.length;
			}
			await client.query('COMMIT');
		} catch (err) {
			await client.query('ROLLBACK').catch(() => {});
			throw err;
		}

		return {
			rows: upsertedRows,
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
				message: i18n.srv_pg_connected({
					host: config.host,
					port: String(config.port || '5432'),
					db: config.database || ''
				})
			};
		} catch (err) {
			return {
				ok: false,
				latencyMs: Date.now() - startedAt,
				message: err instanceof Error ? err.message : i18n.srv_pg_conn_failed()
			};
		} finally {
			if (handle) await this.close(handle);
		}
	}

	async close(handle: SqlConnectionHandle): Promise<void> {
		await handle.release();
	}
}
