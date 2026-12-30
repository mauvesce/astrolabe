import os from 'node:os';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import type { DbConnection } from '$lib/types/workspace';
import { compileNamedSql, quoteIdentifier } from './sql-helpers';
import type {
	ActiveTunnel,
	SqlConnectionHandle,
	SqlDriver,
	SqlQueryOptions,
	SqlQueryResult
} from './types';

export interface SqliteColumnInfo {
	name: string;
	type?: string | null;
}

export interface SqliteStatementLike {
	all(...params: unknown[]): Record<string, unknown>[];
	run(...params: unknown[]): { changes: number | bigint; lastInsertRowid?: number | bigint };
	columns(): SqliteColumnInfo[];
}

export interface SqliteDbClient {
	readonly filePath: string;
	closed: boolean;
	prepare(sql: string): SqliteStatementLike;
	exec(sql: string): void;
	close(): void;
}

export function resolveSqliteFilePath(config: DbConnection): string {
	const raw = (config.filePath || config.database || '').trim();
	if (!raw) {
		throw new Error(i18n.srv_sqlite_path_req());
	}
	if (raw === ':memory:' || raw.startsWith('file:')) {
		return raw;
	}
	if (raw === '~') return os.homedir();
	if (raw.startsWith('~/') || raw.startsWith('~\\')) {
		return path.join(os.homedir(), raw.slice(2));
	}
	return path.resolve(raw);
}

export function normalizeSqliteParam(val: unknown): unknown {
	if (val === undefined || val === null) return null;
	if (typeof val === 'boolean') return val ? 1 : 0;
	if (typeof val === 'number' || typeof val === 'string' || typeof val === 'bigint') return val;
	if (val instanceof Uint8Array || Buffer.isBuffer(val)) return val;
	if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
	if (typeof val === 'object') return JSON.stringify(val);
	return String(val);
}

async function openNativeSqlite(filePath: string): Promise<SqliteDbClient> {
	const isBun = typeof (globalThis as Record<string, unknown>).Bun !== 'undefined';

	if (isBun) {
		const modName = 'bun:sqlite';
		const mod = (await import(/* @vite-ignore */ modName)) as {
			Database: new (filename: string, options?: { create?: boolean }) => {
				query(sql: string): {
					all(...params: unknown[]): Record<string, unknown>[];
					run(...params: unknown[]): { changes: number; lastInsertRowid?: number | bigint };
					columnNames?: string[];
					columnTypes?: (string | null)[];
				};
				exec(sql: string): void;
				close(): void;
			};
		};
		const db = new mod.Database(filePath, { create: true });
		const wrapper: SqliteDbClient = {
			filePath,
			closed: false,
			prepare(sql: string): SqliteStatementLike {
				const stmt = db.query(sql);
				return {
					all(...params: unknown[]) {
						return stmt.all(...params.map(normalizeSqliteParam));
					},
					run(...params: unknown[]) {
						return stmt.run(...params.map(normalizeSqliteParam));
					},
					columns() {
						const names = stmt.columnNames ?? [];
						const types = stmt.columnTypes ?? [];
						return names.map((name, idx) => ({ name, type: types[idx] ?? null }));
					}
				};
			},
			exec(sql: string) {
				db.exec(sql);
			},
			close() {
				if (wrapper.closed) return;
				wrapper.closed = true;
				db.close();
			}
		};
		return wrapper;
	}

	const nodeModName = 'node:sqlite';
	const mod = (await import(/* @vite-ignore */ nodeModName)) as {
		DatabaseSync: new (filename: string) => {
			prepare(sql: string): {
				all(...params: unknown[]): Record<string, unknown>[];
				run(...params: unknown[]): { changes: number | bigint; lastInsertRowid?: number | bigint };
				columns?: () => Array<{ name: string; type?: string | null }>;
			};
			exec(sql: string): void;
			close(): void;
		};
	};
	const db = new mod.DatabaseSync(filePath);
	const wrapper: SqliteDbClient = {
		filePath,
		closed: false,
		prepare(sql: string): SqliteStatementLike {
			const stmt = db.prepare(sql);
			return {
				all(...params: unknown[]) {
					return stmt.all(...params.map(normalizeSqliteParam));
				},
				run(...params: unknown[]) {
					return stmt.run(...params.map(normalizeSqliteParam));
				},
				columns() {
					if (typeof stmt.columns === 'function') {
						try {
							return stmt.columns().map((c) => ({ name: c.name, type: c.type ?? null }));
						} catch {
							return [];
						}
					}
					return [];
				}
			};
		},
		exec(sql: string) {
			db.exec(sql);
		},
		close() {
			if (wrapper.closed) return;
			wrapper.closed = true;
			db.close();
		}
	};
	return wrapper;
}

function getClient(handle: SqlConnectionHandle): SqliteDbClient {
	if (handle.engine !== 'sqlite' || !handle.client) {
		throw new Error(i18n.srv_sqlite_invalid_handle());
	}
	return handle.client as SqliteDbClient;
}

export function statementReturnsRows(sql: string, stmt: SqliteStatementLike): boolean {
	try {
		const cols = stmt.columns();
		if (cols.length > 0) return true;
	} catch {
		// Fall through to keyword heuristic
	}
	const trimmed = sql
		.replace(/^\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*/g, '')
		.trim()
		.toUpperCase();
	if (
		trimmed.startsWith('SELECT') ||
		trimmed.startsWith('WITH') ||
		trimmed.startsWith('EXPLAIN') ||
		trimmed.startsWith('VALUES')
	) {
		return true;
	}
	if (trimmed.startsWith('PRAGMA') && !trimmed.includes('=')) {
		return true;
	}
	if (/\bRETURNING\b/i.test(trimmed)) {
		return true;
	}
	return false;
}

export class SqliteDriver implements SqlDriver {
	readonly engine = 'sqlite' as const;

	async connect(config: DbConnection, _tunnel?: ActiveTunnel | null): Promise<SqlConnectionHandle> {
		const filePath = resolveSqliteFilePath(config);
		const client = await openNativeSqlite(filePath);
		try {
			client.exec('PRAGMA foreign_keys = ON;');
			client.exec('PRAGMA busy_timeout = 5000;');
		} catch {
			// Ignore pragma errors on read-only files
		}
		return {
			engine: 'sqlite',
			connectionId: config.id,
			client,
			release: async () => {
				client.close();
			}
		};
	}

	async query<T = Record<string, unknown>>(
		handle: SqlConnectionHandle,
		sql: string,
		params: Record<string, unknown> = {},
		_options?: SqlQueryOptions
	): Promise<SqlQueryResult<T>> {
		const client = getClient(handle);
		const startedAt = Date.now();
		const compiled = compileNamedSql(sql, params, 'sqlite');
		const stmt = client.prepare(compiled.text);
		if (statementReturnsRows(compiled.text, stmt)) {
			const rows = stmt.all(...compiled.values) as T[];
			return {
				rows,
				rowCount: rows.length,
				durationMs: Date.now() - startedAt
			};
		}
		const info = stmt.run(...compiled.values);
		const affected = Number(info.changes ?? 0);
		return {
			rows: [],
			rowCount: 0,
			affectedRows: affected,
			durationMs: Date.now() - startedAt
		};
	}

	async execute(
		handle: SqlConnectionHandle,
		sql: string,
		params: Record<string, unknown> = {}
	): Promise<SqlQueryResult> {
		const client = getClient(handle);
		const startedAt = Date.now();
		const compiled = compileNamedSql(sql, params, 'sqlite');
		if (compiled.values.length === 0 && compiled.text.includes(';')) {
			client.exec(compiled.text);
			return {
				rows: [],
				rowCount: 0,
				affectedRows: 0,
				durationMs: Date.now() - startedAt
			};
		}
		const stmt = client.prepare(compiled.text);
		const info = stmt.run(...compiled.values);
		const affected = Number(info.changes ?? 0);
		return {
			rows: [],
			rowCount: 0,
			affectedRows: affected,
			durationMs: Date.now() - startedAt
		};
	}

	async batchExecute(
		handle: SqlConnectionHandle,
		sql: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult> {
		const client = getClient(handle);
		const startedAt = Date.now();
		let affected = 0;

		client.exec('BEGIN');
		try {
			for (const row of rows) {
				const compiled = compileNamedSql(sql, row, 'sqlite');
				const info = client.prepare(compiled.text).run(...compiled.values);
				affected += Number(info.changes ?? 0);
			}
			client.exec('COMMIT');
		} catch (err) {
			try {
				client.exec('ROLLBACK');
			} catch {
				// ignore
			}
			throw err;
		}

		return {
			rows: [],
			rowCount: 0,
			affectedRows: affected,
			durationMs: Date.now() - startedAt
		};
	}

	async batchInsert(
		handle: SqlConnectionHandle,
		table: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult> {
		if (rows.length === 0) {
			return { rows: [], rowCount: 0, affectedRows: 0, durationMs: 0 };
		}
		const client = getClient(handle);
		const startedAt = Date.now();
		const columns = Array.from(
			rows.reduce((set, row) => {
				for (const key of Object.keys(row)) set.add(key);
				return set;
			}, new Set<string>())
		);
		if (columns.length === 0) {
			throw new Error(i18n.srv_sql_batch_col_req());
		}

		const quotedTable = quoteIdentifier(table, 'sqlite');
		const quotedCols = columns.map((c) => quoteIdentifier(c, 'sqlite')).join(', ');
		const placeholders = columns.map(() => '?').join(', ');
		const stmt = client.prepare(
			`INSERT INTO ${quotedTable} (${quotedCols}) VALUES (${placeholders})`
		);

		let affected = 0;
		client.exec('BEGIN');
		try {
			for (const row of rows) {
				const values = columns.map((col) => (col in row ? row[col] : null));
				const info = stmt.run(...values);
				affected += Number(info.changes ?? 0);
			}
			client.exec('COMMIT');
		} catch (err) {
			try {
				client.exec('ROLLBACK');
			} catch {
				// ignore
			}
			throw err;
		}

		return {
			rows: [],
			rowCount: 0,
			affectedRows: affected,
			durationMs: Date.now() - startedAt
		};
	}

	async upsert(
		handle: SqlConnectionHandle,
		table: string,
		keyColumn: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult> {
		if (rows.length === 0) {
			return { rows: [], rowCount: 0, affectedRows: 0, durationMs: 0 };
		}
		if (!keyColumn.trim()) {
			throw new Error(i18n.srv_sql_upsert_key_req());
		}
		const client = getClient(handle);
		const startedAt = Date.now();
		const columns = Array.from(
			rows.reduce((set, row) => {
				for (const key of Object.keys(row)) set.add(key);
				return set;
			}, new Set<string>())
		);
		if (columns.length === 0) {
			throw new Error(i18n.srv_sql_upsert_col_req());
		}

		const quotedTable = quoteIdentifier(table, 'sqlite');
		const quotedCols = columns.map((c) => quoteIdentifier(c, 'sqlite')).join(', ');
		const quotedKey = quoteIdentifier(keyColumn, 'sqlite');
		const updateCols = columns.filter((c) => c !== keyColumn);
		const conflictClause =
			updateCols.length > 0
				? `ON CONFLICT (${quotedKey}) DO UPDATE SET ${updateCols
						.map((c) => `${quoteIdentifier(c, 'sqlite')} = excluded.${quoteIdentifier(c, 'sqlite')}`)
						.join(', ')}`
				: `ON CONFLICT (${quotedKey}) DO NOTHING`;
		const placeholders = columns.map(() => '?').join(', ');
		const stmt = client.prepare(
			`INSERT INTO ${quotedTable} (${quotedCols}) VALUES (${placeholders}) ${conflictClause}`
		);

		let affected = 0;
		client.exec('BEGIN');
		try {
			for (const row of rows) {
				const values = columns.map((col) => (col in row ? row[col] : null));
				const info = stmt.run(...values);
				affected += Number(info.changes ?? 0);
			}
			client.exec('COMMIT');
		} catch (err) {
			try {
				client.exec('ROLLBACK');
			} catch {
				// ignore
			}
			throw err;
		}

		return {
			rows: [],
			rowCount: 0,
			affectedRows: affected,
			durationMs: Date.now() - startedAt
		};
	}

	async testConnection(
		config: DbConnection,
		_tunnel?: ActiveTunnel | null
	): Promise<{ ok: boolean; latencyMs: number; message: string }> {
		const startedAt = Date.now();
		let handle: SqlConnectionHandle | null = null;
		try {
			handle = await this.connect(config);
			const res = await this.query<{ version?: string }>(
				handle,
				'SELECT sqlite_version() AS version'
			);
			const version = res.rows[0]?.version || '3';
			return {
				ok: true,
				latencyMs: Date.now() - startedAt,
				message: i18n.srv_sqlite_connected({
					path: resolveSqliteFilePath(config),
					version
				})
			};
		} catch (err) {
			return {
				ok: false,
				latencyMs: Date.now() - startedAt,
				message: err instanceof Error ? err.message : i18n.srv_sqlite_conn_failed()
			};
		} finally {
			if (handle) await this.close(handle).catch(() => {});
		}
	}

	async close(handle: SqlConnectionHandle): Promise<void> {
		await handle.release();
	}
}
