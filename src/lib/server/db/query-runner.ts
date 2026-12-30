import crypto from 'node:crypto';
import * as i18n from '$lib/paraglide/messages';
import type { Connection as MysqlConnection, FieldPacket, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type pg from 'pg';
import type { DbExplorerColumn, DbExplorerRowRecord } from '$lib/types/db-explorer';
import type { WorkspaceData } from '$lib/types/workspace';
import { assertSqlDriverAvailable } from '../drivers';
import { openDbSession, withDbConnection, type DbSession } from '../drivers/db-session';
import { engineToDialect, type SqlDialect } from '../drivers/sql-helpers';
import { statementReturnsRows, type SqliteDbClient } from '../drivers/sqlite';

interface ActiveTxSession {
	id: string;
	connectionId: string;
	database: string;
	session: DbSession;
	createdAt: number;
	lastUsedAt: number;
	timer: ReturnType<typeof setTimeout>;
}

interface ActiveRunningQuery {
	queryId: string;
	connectionId: string;
	database: string;
	engine: 'postgres' | 'mysql';
	backendPid?: number;
}

const TX_IDLE_TTL_MS = 15 * 60 * 1000;
const MAX_ACTIVE_TX_SESSIONS = 25;

interface QueryRunnerRegistry {
	txSessions: Map<string, ActiveTxSession>;
	runningQueries: Map<string, ActiveRunningQuery>;
}

const globalQueryRegistry = globalThis as unknown as {
	__apiBenchQueryRegistry?: QueryRunnerRegistry;
};

function getQueryRegistry(): QueryRunnerRegistry {
	if (!globalQueryRegistry.__apiBenchQueryRegistry) {
		globalQueryRegistry.__apiBenchQueryRegistry = {
			txSessions: new Map<string, ActiveTxSession>(),
			runningQueries: new Map<string, ActiveRunningQuery>()
		};
	}
	return globalQueryRegistry.__apiBenchQueryRegistry;
}

const txSessions = getQueryRegistry().txSessions;
const runningQueries = getQueryRegistry().runningQueries;

// PostgreSQL built-in OID -> readable type name mapping
const PG_OID_TYPES: Record<number, string> = {
	16: 'boolean',
	17: 'bytea',
	20: 'bigint',
	21: 'smallint',
	23: 'integer',
	25: 'text',
	114: 'json',
	142: 'xml',
	700: 'real',
	701: 'double precision',
	1042: 'char',
	1043: 'varchar',
	1082: 'date',
	1083: 'time',
	1114: 'timestamp',
	1184: 'timestamptz',
	1700: 'numeric',
	2950: 'uuid',
	3802: 'jsonb'
};

// MySQL field type code -> readable type name mapping
const MYSQL_FIELD_TYPES: Record<number, string> = {
	0: 'decimal',
	1: 'tinyint',
	2: 'smallint',
	3: 'int',
	4: 'float',
	5: 'double',
	7: 'timestamp',
	8: 'bigint',
	9: 'mediumint',
	10: 'date',
	11: 'time',
	12: 'datetime',
	13: 'year',
	15: 'varchar',
	16: 'bit',
	245: 'json',
	246: 'decimal',
	249: 'tinytext',
	250: 'mediumtext',
	251: 'longtext',
	252: 'text',
	253: 'varchar',
	254: 'char'
};

function inferTypeFromValue(val: unknown): string {
	if (val === null || val === undefined) return 'text';
	if (typeof val === 'boolean') return 'boolean';
	if (typeof val === 'number') return Number.isInteger(val) ? 'bigint' : 'numeric';
	if (val instanceof Date) return 'timestamptz';
	if (Buffer.isBuffer(val)) return 'bytea';
	if (typeof val === 'object') return 'jsonb';
	return 'text';
}

export function normalizeCellValue(val: unknown): unknown {
	if (val === null || val === undefined) return null;
	if (val instanceof Date) {
		return Number.isNaN(val.getTime()) ? null : val.toISOString();
	}
	if (Buffer.isBuffer(val)) return `\\x${val.toString('hex')}`;
	if (typeof val === 'bigint') return val.toString();
	return val;
}

export function normalizeRowRecords(
	rawRows: Record<string, unknown>[],
	pkColumns: string[] = [],
	pageOffset = 0
): DbExplorerRowRecord[] {
	return rawRows.map((raw, idx) => {
		const rec: DbExplorerRowRecord = { __rowKey: '' };
		for (const [k, v] of Object.entries(raw)) {
			rec[k] = normalizeCellValue(v);
		}
		if (pkColumns.length > 0 && pkColumns.every((pk) => rec[pk] !== undefined && rec[pk] !== null)) {
			rec.__rowKey = pkColumns.map((pk) => String(rec[pk])).join('::');
		} else {
			rec.__rowKey = `row_${pageOffset + idx}`;
		}
		return rec;
	});
}

/**
 * Splits a SQL script into top-level executable statements while respecting
 * quoted strings, dollar-quoted PostgreSQL bodies, quoted identifiers, and comments.
 */
export function splitSqlStatements(sql: string, dialect: SqlDialect = 'pg'): string[] {
	const out: string[] = [];
	let cur = '';
	let i = 0;
	const len = sql.length;

	while (i < len) {
		const ch = sql[i];
		const next = sql[i + 1] ?? '';

		// Single-line comment --
		if (ch === '-' && next === '-') {
			const nl = sql.indexOf('\n', i);
			const end = nl === -1 ? len : nl + 1;
			cur += sql.slice(i, end);
			i = end;
			continue;
		}

		// Block comment /* ... */
		if (ch === '/' && next === '*') {
			const close = sql.indexOf('*/', i + 2);
			const end = close === -1 ? len : close + 2;
			cur += sql.slice(i, end);
			i = end;
			continue;
		}

		// Single-quoted string literal
		if (ch === "'") {
			let j = i + 1;
			while (j < len) {
				if (sql[j] === "'" && sql[j + 1] === "'") {
					j += 2;
					continue;
				}
				if (dialect === 'mysql' && sql[j] === '\\') {
					j += 2;
					continue;
				}
				if (sql[j] === "'") {
					j++;
					break;
				}
				j++;
			}
			cur += sql.slice(i, j);
			i = j;
			continue;
		}

		// Double-quoted or backtick identifier
		if (ch === '"' || ch === '`') {
			const quote = ch;
			let j = i + 1;
			while (j < len) {
				if (sql[j] === quote && sql[j + 1] === quote) {
					j += 2;
					continue;
				}
				if (sql[j] === quote) {
					j++;
					break;
				}
				j++;
			}
			cur += sql.slice(i, j);
			i = j;
			continue;
		}

		// PostgreSQL dollar-quoted string ($tag$...$tag$)
		if (dialect === 'pg' && ch === '$') {
			const rest = sql.slice(i);
			const match = rest.match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
			if (match) {
				const tag = match[0];
				const closeIdx = sql.indexOf(tag, i + tag.length);
				const end = closeIdx === -1 ? len : closeIdx + tag.length;
				cur += sql.slice(i, end);
				i = end;
				continue;
			}
		}

		if (ch === ';') {
			const trimmed = stripLeadingComments(cur).trim();
			if (trimmed) out.push(cur.trim());
			cur = '';
			i++;
			continue;
		}

		cur += ch;
		i++;
	}

	const tail = stripLeadingComments(cur).trim();
	if (tail) out.push(cur.trim());
	return out;
}

function stripLeadingComments(sql: string): string {
	let s = sql.trim();
	while (s) {
		if (s.startsWith('--')) {
			const nl = s.indexOf('\n');
			s = nl === -1 ? '' : s.slice(nl + 1).trim();
			continue;
		}
		if (s.startsWith('/*')) {
			const end = s.indexOf('*/');
			s = end === -1 ? '' : s.slice(end + 2).trim();
			continue;
		}
		break;
	}
	return s;
}

export function isDdlSql(sql: string): boolean {
	const cleaned = stripLeadingComments(sql);
	return /^(CREATE|ALTER|DROP|TRUNCATE|RENAME|COMMENT\s+ON)\b/i.test(cleaned);
}

// ---------- Transaction Session Registry ----------

function touchTxSession(entry: ActiveTxSession): void {
	clearTimeout(entry.timer);
	entry.lastUsedAt = Date.now();
	entry.timer = setTimeout(() => {
		void closeTxSession(entry.id, 'rollback');
	}, TX_IDLE_TTL_MS);
}

async function closeTxSession(txSessionId: string, mode: 'commit' | 'rollback'): Promise<void> {
	const entry = txSessions.get(txSessionId);
	if (!entry) return;
	txSessions.delete(txSessionId);
	clearTimeout(entry.timer);
	let txEndedCleanly = false;
	try {
		if (entry.session.driver.engine === 'postgres') {
			const client = entry.session.handle.client as pg.Client;
			await client.query(mode === 'commit' ? 'COMMIT' : 'ROLLBACK');
		} else if (entry.session.driver.engine === 'mysql') {
			const conn = entry.session.handle.client as MysqlConnection;
			if (mode === 'commit') await conn.commit();
			else await conn.rollback();
		} else if (entry.session.driver.engine === 'sqlite') {
			const client = entry.session.handle.client as SqliteDbClient;
			client.exec(mode === 'commit' ? 'COMMIT' : 'ROLLBACK');
		}
		txEndedCleanly = true;
	} finally {
		await entry.session.close({ discard: !txEndedCleanly });
	}
}

export function getActiveTxSession(
	txSessionId: string,
	connectionId: string,
	database?: string
): DbSession {
	const entry = txSessions.get(txSessionId);
	if (!entry) {
		throw new Error(i18n.srv_qr_tx_expired());
	}
	if (entry.connectionId !== connectionId) {
		throw new Error(i18n.srv_qr_tx_diff_conn());
	}
	if (database && entry.database && entry.database !== database) {
		throw new Error(i18n.srv_qr_tx_diff_db());
	}
	touchTxSession(entry);
	return entry.session;
}

export async function beginTxSession(
	workspace: WorkspaceData,
	connectionId: string,
	database?: string
): Promise<{ txSessionId: string; durationMs: number }> {
	const startedAt = Date.now();
	if (txSessions.size >= MAX_ACTIVE_TX_SESSIONS) {
		// Evict oldest idle session safely
		let oldest: ActiveTxSession | null = null;
		for (const s of txSessions.values()) {
			if (!oldest || s.lastUsedAt < oldest.lastUsedAt) oldest = s;
		}
		if (oldest) await closeTxSession(oldest.id, 'rollback').catch(() => {});
	}

	const session = await openDbSession(workspace, connectionId, database);
	try {
		if (session.driver.engine === 'postgres') {
			const client = session.handle.client as pg.Client;
			await client.query('BEGIN');
		} else if (session.driver.engine === 'mysql') {
			const conn = session.handle.client as MysqlConnection;
			await conn.beginTransaction();
		} else if (session.driver.engine === 'sqlite') {
			const client = session.handle.client as SqliteDbClient;
			client.exec('BEGIN');
		} else {
			throw new Error(i18n.srv_qr_tx_unsupported_engine({ engine: session.driver.engine }));
		}
	} catch (err) {
		await session.close({ discard: true });
		throw err;
	}

	const id = crypto.randomBytes(16).toString('hex');
	const entry: ActiveTxSession = {
		id,
		connectionId,
		database: database?.trim() || session.connection.database,
		session,
		createdAt: Date.now(),
		lastUsedAt: Date.now(),
		timer: setTimeout(() => {
			void closeTxSession(id, 'rollback');
		}, TX_IDLE_TTL_MS)
	};
	txSessions.set(id, entry);
	return { txSessionId: id, durationMs: Date.now() - startedAt };
}

export async function commitTxSession(txSessionId: string): Promise<{ durationMs: number }> {
	const startedAt = Date.now();
	if (!txSessions.has(txSessionId)) {
		throw new Error(i18n.srv_qr_tx_none_commit());
	}
	await closeTxSession(txSessionId, 'commit');
	return { durationMs: Date.now() - startedAt };
}

export async function rollbackTxSession(txSessionId: string): Promise<{ durationMs: number }> {
	const startedAt = Date.now();
	if (!txSessions.has(txSessionId)) {
		return { durationMs: Date.now() - startedAt };
	}
	await closeTxSession(txSessionId, 'rollback');
	return { durationMs: Date.now() - startedAt };
}

// ---------- Low-Level Single Statement Execution ----------

export interface RawStatementOutcome {
	columns: DbExplorerColumn[];
	rows: DbExplorerRowRecord[];
	hasResultSet: boolean;
	affectedRows: number;
	command?: string;
}

export async function runRawStatement(
	session: DbSession,
	sql: string,
	values?: unknown[],
	options?: { timeoutMs?: number; queryId?: string; database?: string }
): Promise<RawStatementOutcome> {
	const timeoutMs =
		options?.timeoutMs && options.timeoutMs > 0 ? Math.floor(options.timeoutMs) : 30000;

	if (session.driver.engine === 'postgres') {
		const client = session.handle.client as pg.Client & { processID?: number };
		if (options?.queryId) {
			runningQueries.set(options.queryId, {
				queryId: options.queryId,
				connectionId: session.connection.id,
				database: options.database || session.connection.database,
				engine: 'postgres',
				backendPid: client.processID
			});
		}
		try {
			const res =
				values && values.length > 0
					? await client.query({ text: sql, values, query_timeout: timeoutMs } as pg.QueryConfig)
					: await client.query({ text: sql, query_timeout: timeoutMs } as pg.QueryConfig);

			const hasResultSet = Array.isArray(res.fields) && res.fields.length > 0;
			const rawRows = (res.rows ?? []) as Record<string, unknown>[];
			const columns: DbExplorerColumn[] = hasResultSet
				? res.fields.map((f, idx) => ({
						id: `col_${idx}_${f.name}`,
						name: f.name,
						type:
							PG_OID_TYPES[f.dataTypeID] ??
							inferTypeFromValue(rawRows[0]?.[f.name]),
						nullable: true,
						primaryKey: false,
						autoIncrement: false,
						defaultValue: null
					}))
				: [];

			return {
				columns,
				rows: hasResultSet ? normalizeRowRecords(rawRows) : [],
				hasResultSet,
				affectedRows: res.rowCount ?? rawRows.length,
				command: res.command
			};
		} finally {
			if (options?.queryId) runningQueries.delete(options.queryId);
		}
	}

	if (session.driver.engine === 'mysql') {
		const conn = session.handle.client as MysqlConnection & { threadId?: number };
		if (options?.queryId) {
			runningQueries.set(options.queryId, {
				queryId: options.queryId,
				connectionId: session.connection.id,
				database: options.database || session.connection.database,
				engine: 'mysql',
				backendPid: conn.threadId
			});
		}
		try {
			const [result, fields] =
				values && values.length > 0
					? await conn.query<RowDataPacket[] | ResultSetHeader>(
							{ sql, timeout: timeoutMs },
							values
						)
					: await conn.query<RowDataPacket[] | ResultSetHeader>({ sql, timeout: timeoutMs });

			if (Array.isArray(result)) {
				const rawRows = result as unknown as Record<string, unknown>[];
				const fieldList = (Array.isArray(fields) ? fields : []) as FieldPacket[];
				const columns: DbExplorerColumn[] =
					fieldList.length > 0
						? fieldList.map((f, idx) => ({
								id: `col_${idx}_${f.name}`,
								name: f.name,
								type:
									(typeof f.columnType === 'number'
										? MYSQL_FIELD_TYPES[f.columnType]
										: undefined) ?? inferTypeFromValue(rawRows[0]?.[f.name]),
								nullable: true,
								primaryKey: false,
								autoIncrement: false,
								defaultValue: null
							}))
						: Object.keys(rawRows[0] ?? {}).map((name, idx) => ({
								id: `col_${idx}_${name}`,
								name,
								type: inferTypeFromValue(rawRows[0]?.[name]),
								nullable: true,
								primaryKey: false,
								autoIncrement: false,
								defaultValue: null
							}));

				return {
					columns,
					rows: normalizeRowRecords(rawRows),
					hasResultSet: true,
					affectedRows: rawRows.length
				};
			}

			return {
				columns: [],
				rows: [],
				hasResultSet: false,
				affectedRows: result.affectedRows ?? 0
			};
		} finally {
			if (options?.queryId) runningQueries.delete(options.queryId);
		}
	}

	if (session.driver.engine === 'sqlite') {
		const client = session.handle.client as SqliteDbClient;
		const stmt = client.prepare(sql);
		const bindValues = values ?? [];
		if (statementReturnsRows(sql, stmt)) {
			const rawRows = stmt.all(...bindValues);
			const metaCols = stmt.columns();
			const columns: DbExplorerColumn[] =
				metaCols.length > 0
					? metaCols.map((c, idx) => ({
							id: `col_${idx}_${c.name}`,
							name: c.name,
							type: c.type || inferTypeFromValue(rawRows[0]?.[c.name]),
							nullable: true,
							primaryKey: false,
							autoIncrement: false,
							defaultValue: null
						}))
					: Object.keys(rawRows[0] ?? {}).map((name, idx) => ({
							id: `col_${idx}_${name}`,
							name,
							type: inferTypeFromValue(rawRows[0]?.[name]),
							nullable: true,
							primaryKey: false,
							autoIncrement: false,
							defaultValue: null
						}));

			return {
				columns,
				rows: normalizeRowRecords(rawRows),
				hasResultSet: true,
				affectedRows: rawRows.length
			};
		}

		const info = stmt.run(...bindValues);
		return {
			columns: [],
			rows: [],
			hasResultSet: false,
			affectedRows: Number(info.changes ?? 0)
		};
	}

	throw new Error(i18n.srv_qr_unsupported_engine({ engine: session.driver.engine }));
}

export async function cancelActiveQuery(
	workspace: WorkspaceData,
	queryId: string
): Promise<{ cancelled: boolean }> {
	const active = runningQueries.get(queryId);
	if (!active || !active.backendPid) {
		return { cancelled: false };
	}
	try {
		await withDbConnection(
			workspace,
			active.connectionId,
			async (session) => {
				if (active.engine === 'postgres') {
					const client = session.handle.client as pg.Client;
					await client.query('SELECT pg_cancel_backend($1)', [active.backendPid]);
				} else if (active.engine === 'mysql') {
					const conn = session.handle.client as MysqlConnection;
					await conn.query('KILL QUERY ?', [active.backendPid]);
				}
			},
			active.database
		);
		return { cancelled: true };
	} catch {
		return { cancelled: false };
	}
}

// ---------- General Multi-Statement Query Execution ----------

export interface GeneralQueryRequest {
	connectionId: string;
	database?: string;
	sql: string;
	params?: Record<string, unknown>;
	txSessionId?: string | null;
	autoBeginTx?: boolean;
	timeoutMs?: number;
	queryId?: string;
}

export interface GeneralQueryResponse {
	columns: DbExplorerColumn[];
	rows: DbExplorerRowRecord[];
	hasResultSet: boolean;
	affectedRows: number;
	durationMs: number;
	statementsExecuted: number;
	message: string;
	txSessionId: string | null;
	inTransaction: boolean;
	ddlExecuted: boolean;
}

export async function executeGeneralQuery(
	workspace: WorkspaceData,
	req: GeneralQueryRequest
): Promise<GeneralQueryResponse> {
	const startedAt = Date.now();
	const rawSql = req.sql.trim();
	if (!rawSql) {
		throw new Error(i18n.api_err_query_sql_empty());
	}

	const connDef = workspace.connections.find(
		(c) => c.type === 'db' && c.id === req.connectionId
	);
	if (!connDef || connDef.type !== 'db') {
		throw new Error(i18n.srv_db_conn_not_found({ id: req.connectionId }));
	}
	assertSqlDriverAvailable(connDef.engine);

	const dialect = engineToDialect(connDef.engine);
	const statements = splitSqlStatements(rawSql, dialect);
	if (statements.length === 0) {
		throw new Error(i18n.srv_qr_no_executable_sql());
	}

	let activeTxId = req.txSessionId || null;

	// Handle explicit single-statement transaction control typed in console
	if (statements.length === 1) {
		const single = stripLeadingComments(statements[0]);
		if (/^(BEGIN(\s+TRANSACTION)?|START\s+TRANSACTION)\b/i.test(single)) {
			if (!activeTxId) {
				const started = await beginTxSession(workspace, req.connectionId, req.database);
				activeTxId = started.txSessionId;
			}
			return {
				columns: [],
				rows: [],
				hasResultSet: false,
				affectedRows: 0,
				durationMs: Date.now() - startedAt,
				statementsExecuted: 1,
				message: i18n.srv_qr_tx_started(),
				txSessionId: activeTxId,
				inTransaction: true,
				ddlExecuted: false
			};
		}
		if (/^COMMIT(\s+TRANSACTION)?\b/i.test(single)) {
			if (activeTxId) {
				await commitTxSession(activeTxId);
				activeTxId = null;
			}
			return {
				columns: [],
				rows: [],
				hasResultSet: false,
				affectedRows: 0,
				durationMs: Date.now() - startedAt,
				statementsExecuted: 1,
				message: i18n.srv_qr_tx_committed(),
				txSessionId: null,
				inTransaction: false,
				ddlExecuted: false
			};
		}
		if (/^ROLLBACK(\s+TRANSACTION)?\b/i.test(single)) {
			if (activeTxId) {
				await rollbackTxSession(activeTxId);
				activeTxId = null;
			}
			return {
				columns: [],
				rows: [],
				hasResultSet: false,
				affectedRows: 0,
				durationMs: Date.now() - startedAt,
				statementsExecuted: 1,
				message: i18n.srv_qr_tx_rolled_back(),
				txSessionId: null,
				inTransaction: false,
				ddlExecuted: false
			};
		}
	}

	// If manual mode (autoBeginTx) and no TX session yet, begin one automatically
	if (!activeTxId && req.autoBeginTx) {
		const started = await beginTxSession(workspace, req.connectionId, req.database);
		activeTxId = started.txSessionId;
	}

	let ddlExecuted = false;
	let lastOutcome: RawStatementOutcome = {
		columns: [],
		rows: [],
		hasResultSet: false,
		affectedRows: 0
	};
	let totalAffected = 0;

	const runAll = async (session: DbSession) => {
		for (const stmt of statements) {
			if (isDdlSql(stmt)) ddlExecuted = true;
			if (req.params && Object.keys(req.params).length > 0 && statements.length === 1) {
				const res = await session.driver.query<Record<string, unknown>>(
					session.handle,
					stmt,
					req.params,
					{ timeoutMs: req.timeoutMs }
				);
				const first = res.rows[0];
				const cols: DbExplorerColumn[] = first
					? Object.keys(first).map((name, idx) => ({
							id: `col_${idx}_${name}`,
							name,
							type: inferTypeFromValue(first[name]),
							nullable: true,
							primaryKey: false,
							autoIncrement: false,
							defaultValue: null
						}))
					: [];
				lastOutcome = {
					columns: cols,
					rows: normalizeRowRecords(res.rows),
					hasResultSet: res.rows.length > 0 || cols.length > 0,
					affectedRows: res.affectedRows ?? res.rowCount
				};
			} else {
				lastOutcome = await runRawStatement(session, stmt, undefined, {
					timeoutMs: req.timeoutMs,
					queryId: req.queryId,
					database: req.database
				});
			}
			totalAffected += lastOutcome.affectedRows;
		}
	};

	if (activeTxId) {
		const session = getActiveTxSession(activeTxId, req.connectionId, req.database);
		await runAll(session);
	} else {
		await withDbConnection(workspace, req.connectionId, runAll, req.database);
	}

	const durationMs = Date.now() - startedAt;
	const msg = lastOutcome.hasResultSet
		? `Returned ${lastOutcome.rows.length} row${lastOutcome.rows.length === 1 ? '' : 's'} in ${durationMs} ms.`
		: statements.length > 1
			? `Executed ${statements.length} statements (${totalAffected} affected) in ${durationMs} ms.`
			: `${lastOutcome.command || 'Query'} OK — ${lastOutcome.affectedRows} row${lastOutcome.affectedRows === 1 ? '' : 's'} affected in ${durationMs} ms.`;

	return {
		columns: lastOutcome.columns,
		rows: lastOutcome.rows,
		hasResultSet: lastOutcome.hasResultSet,
		affectedRows: lastOutcome.hasResultSet ? lastOutcome.rows.length : totalAffected,
		durationMs,
		statementsExecuted: statements.length,
		message: msg,
		txSessionId: activeTxId,
		inTransaction: Boolean(activeTxId),
		ddlExecuted
	};
}
