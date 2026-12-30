import * as i18n from '$lib/paraglide/messages';
import type { Connection as MysqlConnection } from 'mysql2/promise';
import type pg from 'pg';
import type { SqlColumnMeta, SqlForeignKeyMeta, SqlTableMeta } from '$lib/codemirror/sql/types';
import type {
	DbExplorerBootstrapPayload,
	DbExplorerCachedSqlCatalog,
	DbExplorerColumn,
	DbExplorerConnection,
	DbExplorerConstraint,
	DbExplorerDatabase,
	DbExplorerFkMapping,
	DbExplorerGridResult,
	DbExplorerIndex,
	DbExplorerIndexColumn,
	DbExplorerIndexType,
	DbExplorerRoutineDef,
	DbExplorerTable,
	DbExplorerViewDef
} from '$lib/types/db-explorer';
import type { DbConnection, WorkspaceData } from '$lib/types/workspace';
import { NO_LENGTH_COLUMN_TYPES } from '$lib/utils/sql-ddl';
import { getSqlEngineProfile } from '$lib/utils/sql-engines';
import { assertSqlDriverAvailable } from '../drivers';
import { withDbConnection, type DbSession } from '../drivers/db-session';
import {
	engineToDialect,
	quoteIdentifier,
	splitQualifiedTable,
	validateSafeWhereClause,
	type SqlDialect
} from '../drivers/sql-helpers';
import type { SqliteDbClient } from '../drivers/sqlite';
import {
	listCopyScripts,
	listCustomFroms,
	listSavedQueries,
	loadExplorerPreferences
} from './explorer-store';
import { readDbExplorerTabsState } from '../workspace/state-store';
import {
	beginTxSession,
	getActiveTxSession,
	normalizeRowRecords,
	runRawStatement,
	splitSqlStatements
} from './query-runner';
import {
	getCachedExplorerDatabases,
	getCachedExplorerObjects,
	getCachedExplorerTableDetail,
	getCachedSqlCatalog,
	invalidateConnectionSchemaCache,
	listCachedCatalogObjects,
	listCachedSqlCatalogs,
	setCachedDatabases,
	setCachedExplorerDatabases,
	setCachedExplorerObjects,
	setCachedExplorerTableDetail,
	setCachedSqlCatalog,
	setCachedTables
} from './schema-cache';

function formatBytes(bytes: number | null | undefined): string {
	const n = Number(bytes ?? 0);
	if (!Number.isFinite(n) || n <= 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let idx = 0;
	let val = n;
	while (val >= 1024 && idx < units.length - 1) {
		val /= 1024;
		idx++;
	}
	return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function normalizeIndexType(raw: string | null | undefined): DbExplorerIndexType {
	const upper = String(raw || 'BTREE').toUpperCase();
	if (upper === 'HASH' || upper === 'GIN' || upper === 'GIST' || upper === 'FULLTEXT') {
		return upper;
	}
	return 'BTREE';
}

function mapPgReferentialAction(code: string | null | undefined): DbExplorerConstraint['onDelete'] {
	switch (code) {
		case 'c':
			return 'CASCADE';
		case 'n':
			return 'SET NULL';
		case 'r':
			return 'RESTRICT';
		default:
			return 'NO ACTION';
	}
}

function mapMysqlReferentialAction(raw: string | null | undefined): DbExplorerConstraint['onDelete'] {
	const u = String(raw || 'NO ACTION').toUpperCase();
	if (u === 'CASCADE' || u === 'SET NULL' || u === 'RESTRICT') return u;
	return 'NO ACTION';
}

function formatSqlPreviewLiteral(val: unknown): string {
	if (val === null || val === undefined) return 'NULL';
	if (typeof val === 'number' || typeof val === 'boolean') return String(val);
	if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
	return `'${String(val).replace(/'/g, "''")}'`;
}

function validateSafeClauseExpression(raw: string, label: string): string | null {
	const cleaned = raw.trim();
	if (!cleaned) return null;
	if (cleaned.includes(';') || cleaned.includes('--') || cleaned.includes('/*')) {
		throw new Error(i18n.srv_dbe_clause_no_semicolon({ label }));
	}
	if (
		/\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|exec|execute|union\s+select|into\s+outfile|into\s+dumpfile)\b/i.test(
			cleaned
		)
	) {
		throw new Error(i18n.srv_dbe_clause_disallowed({ label }));
	}
	return cleaned;
}

function buildOrderByPrefixStrip(raw: string): string {
	return raw.trim().replace(/^order\s+by\s+/i, '').trim();
}

function buildGroupByPrefixStrip(raw: string): string {
	return raw.trim().replace(/^group\s+by\s+/i, '').trim();
}

// ---------- 1. Bootstrap (Lazy — Zero DB Connections Opened Upfront) ----------

export async function bootstrapExplorer(
	workspace: WorkspaceData
): Promise<DbExplorerBootstrapPayload> {
	const dataDir = workspace.settings.dataDir;
	const dbConns = workspace.connections.filter((c): c is DbConnection => c.type === 'db');
	const [customFroms, savedQueries, copyScripts, prefs, cachedCatalog, sqlCatalogs, persistedTabs] =
		await Promise.all([
			listCustomFroms(dataDir),
			listSavedQueries(dataDir),
			listCopyScripts(dataDir),
			loadExplorerPreferences(dataDir),
			listCachedCatalogObjects(
				dbConns.map((c) => c.id),
				dataDir
			),
			listCachedSqlCatalogs(
				dbConns.map((c) => c.id),
				dataDir
			),
			readDbExplorerTabsState(dataDir)
		]);

	const connections: DbExplorerConnection[] = dbConns.map((c) => {
		const profile = getSqlEngineProfile(c.engine);
		const defaultDb = c.database?.trim() || profile.defaultDatabase;
		const savedVis = prefs.visibleDatabases[c.id];
		return {
			id: c.id,
			name: c.name,
			engine: c.engine,
			host: profile.capabilities.requiresNetwork ? c.host || 'localhost' : c.filePath || c.database || '',
			port: profile.capabilities.requiresNetwork ? c.port || profile.defaultPortStr : '',
			user: c.user || '',
			version: profile.label,
			connected: false,
			defaultDatabase: defaultDb,
			visibleDatabases: Array.isArray(savedVis) ? savedVis : [],
			databases: [],
			databasesLoaded: false
		};
	});

	return {
		workspaces: [],
		connections,
		customFroms,
		savedQueries,
		copyScripts,
		cachedCatalog,
		sqlCatalogs,
		persistedTabs,
		history: []
	};
}

// ---------- 2. Lazy Database List Introspection ----------

export interface ExplorerDatabasesPayload {
	version: string;
	databases: DbExplorerDatabase[];
}

export async function listExplorerDatabases(
	workspace: WorkspaceData,
	connectionId: string,
	refresh = false
): Promise<ExplorerDatabasesPayload> {
	const dataDir = workspace.settings.dataDir;
	if (refresh) {
		await invalidateConnectionSchemaCache(connectionId, undefined, dataDir);
	} else {
		const cached = await getCachedExplorerDatabases<ExplorerDatabasesPayload>(connectionId, dataDir);
		if (cached) return cached;
	}

	const payload = await withDbConnection(workspace, connectionId, async (session) => {
		if (session.driver.engine === 'sqlite') {
			const verRes = await session.driver.query<{ v?: string }>(
				session.handle,
				'SELECT sqlite_version() AS v'
			);
			const version = `SQLite ${String(verRes.rows[0]?.v ?? '').trim()}`.trim();

			const [dbListRes, pageCountRes, pageSizeRes] = await Promise.all([
				session.driver.query<{ name?: string; file?: string }>(
					session.handle,
					'PRAGMA database_list'
				),
				session.driver.query<Record<string, unknown>>(session.handle, 'PRAGMA page_count'),
				session.driver.query<Record<string, unknown>>(session.handle, 'PRAGMA page_size')
			]);
			const pageCount = Number(Object.values(pageCountRes.rows[0] ?? {})[0] ?? 0);
			const pageSize = Number(Object.values(pageSizeRes.rows[0] ?? {})[0] ?? 0);
			const sizeLabel = pageCount > 0 && pageSize > 0 ? formatBytes(pageCount * pageSize) : '—';

			const dbNames = dbListRes.rows
				.map((r) => String(r.name ?? '').trim())
				.filter(Boolean);
			const names = dbNames.length > 0 ? dbNames : ['main'];
			const databases: DbExplorerDatabase[] = names.map((name, idx) => ({
				name,
				encoding: 'UTF-8',
				collation: 'BINARY',
				sizeLabel: idx === 0 ? sizeLabel : '—',
				tables: [],
				views: [],
				routines: [],
				objectsLoaded: false
			}));

			return { version, databases };
		}

		if (session.driver.engine === 'mysql') {
			const verRes = await session.driver.query<{ v?: string; V?: string }>(
				session.handle,
				`SELECT VERSION() AS v`
			);
			const version = `MySQL ${String(verRes.rows[0]?.v ?? verRes.rows[0]?.V ?? '').trim()}`.trim();

			const dbRes = await session.driver.query<Record<string, unknown>>(
				session.handle,
				`SELECT s.schema_name AS db_name,
				        s.default_character_set_name AS encoding,
				        s.default_collation_name AS collation,
				        COALESCE(SUM(t.data_length + t.index_length), 0) AS size_bytes
				 FROM information_schema.schemata s
				 LEFT JOIN information_schema.tables t ON t.table_schema = s.schema_name
				 WHERE s.schema_name NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
				 GROUP BY s.schema_name, s.default_character_set_name, s.default_collation_name
				 ORDER BY s.schema_name`
			);

			const databases: DbExplorerDatabase[] = dbRes.rows.map((r) => ({
				name: String(r.db_name ?? r.DB_NAME ?? ''),
				encoding: String(r.encoding ?? r.ENCODING ?? 'utf8mb4'),
				collation: String(r.collation ?? r.COLLATION ?? 'utf8mb4_0900_ai_ci'),
				sizeLabel: formatBytes(Number(r.size_bytes ?? r.SIZE_BYTES ?? 0)),
				tables: [],
				views: [],
				routines: [],
				objectsLoaded: false
			})).filter((d) => Boolean(d.name));

			const primary = session.connection.database?.trim();
			if (primary && !databases.some((d) => d.name === primary)) {
				databases.unshift({
					name: primary,
					encoding: 'utf8mb4',
					collation: 'utf8mb4_0900_ai_ci',
					sizeLabel: '—',
					tables: [],
					views: [],
					routines: [],
					objectsLoaded: false
				});
			}

			return { version, databases };
		}

		// PostgreSQL
		const verRes = await session.driver.query<{ v: string }>(
			session.handle,
			`SHOW server_version`
		);
		const version = `PostgreSQL ${String(verRes.rows[0]?.v ?? '').split(' ')[0]}`.trim();

		const dbRes = await session.driver.query<{
			db_name: string;
			encoding: string;
			collation: string;
			owner: string;
			size_label: string;
		}>(
			session.handle,
			`SELECT d.datname AS db_name,
			        pg_encoding_to_char(d.encoding) AS encoding,
			        d.datcollate AS collation,
			        pg_get_userbyid(d.datdba) AS owner,
			        pg_size_pretty(pg_database_size(d.datname)) AS size_label
			 FROM pg_database d
			 WHERE d.datistemplate = false
			 ORDER BY d.datname`
		);

		const databases: DbExplorerDatabase[] = dbRes.rows.map((r) => ({
			name: r.db_name,
			encoding: r.encoding || 'UTF8',
			collation: r.collation || 'en_US.UTF-8',
			owner: r.owner || undefined,
			sizeLabel: r.size_label || '—',
			tables: [],
			views: [],
			routines: [],
			objectsLoaded: false
		}));

		return { version, databases };
	});

	await Promise.all([
		setCachedExplorerDatabases(connectionId, payload, dataDir),
		setCachedDatabases(connectionId, payload.databases.map((d) => d.name), dataDir)
	]);
	return payload;
}

// ---------- 3. Lazy Database Objects (Tables, Views, Routines) ----------

export interface ExplorerDatabaseObjectsPayload {
	tables: DbExplorerTable[];
	views: DbExplorerViewDef[];
	routines: DbExplorerRoutineDef[];
}

export async function listExplorerDatabaseObjects(
	workspace: WorkspaceData,
	connectionId: string,
	database: string,
	refresh = false
): Promise<ExplorerDatabaseObjectsPayload> {
	const dataDir = workspace.settings.dataDir;
	const targetDb = database.trim();
	if (!targetDb) {
		throw new Error(i18n.srv_dbe_db_name_req());
	}

	if (refresh) {
		await invalidateConnectionSchemaCache(connectionId, targetDb, dataDir);
	} else {
		const cached = await getCachedExplorerObjects<ExplorerDatabaseObjectsPayload>(
			connectionId,
			targetDb,
			dataDir
		);
		if (cached) return cached;
	}

	const objects = await withDbConnection(
		workspace,
		connectionId,
		async (session) => {
			if (session.driver.engine === 'sqlite') {
				const dbName = targetDb || 'main';
				const qDb = quoteIdentifier(dbName, 'sqlite');
				const res = await session.driver.query<{ type?: string; name?: string; sql?: string }>(
					session.handle,
					`SELECT type, name, sql FROM ${qDb}.sqlite_master
					 WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
					 ORDER BY name`
				);

				const tables: DbExplorerTable[] = [];
				const views: DbExplorerViewDef[] = [];
				for (const r of res.rows) {
					const name = String(r.name ?? '').trim();
					if (!name) continue;
					if (r.type === 'view') {
						views.push({
							name,
							schema: dbName,
							definition: String(r.sql ?? ''),
							columns: []
						});
					} else {
						tables.push({
							name,
							schema: dbName,
							rowCountEstimate: 0,
							sizeLabel: '—',
							columns: [],
							indexes: [],
							constraints: [],
							properties: { comment: '' }
						});
					}
				}
				return { tables, views, routines: [] };
			}

			if (session.driver.engine === 'mysql') {
				const tblRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT table_name, table_schema, engine, table_collation, table_comment,
					        COALESCE(table_rows, 0) AS table_rows,
					        COALESCE(data_length + index_length, 0) AS size_bytes
					 FROM information_schema.tables
					 WHERE table_schema = :targetDb AND table_type = 'BASE TABLE'
					 ORDER BY table_name`,
					{ targetDb }
				);

				const tables: DbExplorerTable[] = tblRes.rows
					.map((r) => {
						const name = String(r.table_name ?? r.TABLE_NAME ?? '').trim();
						return {
							name,
							schema: String(r.table_schema ?? r.TABLE_SCHEMA ?? targetDb),
							rowCountEstimate: Number(r.table_rows ?? r.TABLE_ROWS ?? 0),
							sizeLabel: formatBytes(Number(r.size_bytes ?? r.SIZE_BYTES ?? 0)),
							columns: [],
							indexes: [],
							constraints: [],
							properties: {
								engine: String(r.engine ?? r.ENGINE ?? 'InnoDB'),
								collation: String(r.table_collation ?? r.TABLE_COLLATION ?? ''),
								comment: String(r.table_comment ?? r.TABLE_COMMENT ?? '')
							},
							schemaLoaded: false
						} satisfies DbExplorerTable;
					})
					.filter((t) => Boolean(t.name));

				const viewRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT table_name, table_schema, view_definition
					 FROM information_schema.views
					 WHERE table_schema = :targetDb
					 ORDER BY table_name`,
					{ targetDb }
				);

				const views: DbExplorerViewDef[] = viewRes.rows
					.map((r) => ({
						name: String(r.table_name ?? r.TABLE_NAME ?? '').trim(),
						schema: String(r.table_schema ?? r.TABLE_SCHEMA ?? targetDb),
						definition: String(r.view_definition ?? r.VIEW_DEFINITION ?? ''),
						columns: []
					}))
					.filter((v) => Boolean(v.name));

				const routines: DbExplorerRoutineDef[] = [];
				try {
					const rtRes = await session.driver.query<Record<string, unknown>>(
						session.handle,
						`SELECT routine_name, routine_type, dtd_identifier, routine_definition
						 FROM information_schema.routines
						 WHERE routine_schema = :targetDb
						 ORDER BY routine_name`,
						{ targetDb }
					);
					for (const r of rtRes.rows) {
						const name = String(r.routine_name ?? r.ROUTINE_NAME ?? '').trim();
						if (!name) continue;
						const rtype = String(r.routine_type ?? r.ROUTINE_TYPE ?? 'FUNCTION').toUpperCase();
						routines.push({
							name,
							kind: rtype === 'PROCEDURE' ? 'procedure' : 'function',
							returnType: String(r.dtd_identifier ?? r.DTD_IDENTIFIER ?? '') || undefined,
							definition: String(
								r.routine_definition ?? r.ROUTINE_DEFINITION ?? `-- ${rtype} ${name}`
							)
						});
					}
				} catch {
					// permissions may restrict routine listing
				}

				try {
					const trigRes = await session.driver.query<Record<string, unknown>>(
						session.handle,
						`SELECT trigger_name, action_timing, event_manipulation, event_object_table, action_statement
						 FROM information_schema.triggers
						 WHERE trigger_schema = :targetDb
						 ORDER BY trigger_name`,
						{ targetDb }
					);
					for (const r of trigRes.rows) {
						const name = String(r.trigger_name ?? r.TRIGGER_NAME ?? '').trim();
						if (!name) continue;
						routines.push({
							name,
							kind: 'trigger',
							definition: `-- ${String(r.action_timing ?? r.ACTION_TIMING ?? '')} ${String(r.event_manipulation ?? r.EVENT_MANIPULATION ?? '')} ON ${String(r.event_object_table ?? r.EVENT_OBJECT_TABLE ?? '')}\n${String(r.action_statement ?? r.ACTION_STATEMENT ?? '')}`
						});
					}
				} catch {
					// optional
				}

				return { tables, views, routines };
			}

			// PostgreSQL
			const tblRes = await session.driver.query<{
				table_schema: string;
				table_name: string;
				row_est: number;
				size_label: string;
				tablespace: string | null;
				table_comment: string | null;
			}>(
				session.handle,
				`SELECT n.nspname AS table_schema,
				        c.relname AS table_name,
				        GREATEST(c.reltuples, 0)::bigint AS row_est,
				        pg_size_pretty(pg_total_relation_size(c.oid)) AS size_label,
				        COALESCE(ts.spcname, 'pg_default') AS tablespace,
				        obj_description(c.oid, 'pg_class') AS table_comment
				 FROM pg_class c
				 JOIN pg_namespace n ON n.oid = c.relnamespace
				 LEFT JOIN pg_tablespace ts ON ts.oid = c.reltablespace
				 WHERE c.relkind IN ('r', 'p')
				   AND n.nspname NOT IN ('pg_catalog', 'information_schema')
				 ORDER BY CASE WHEN n.nspname = 'public' THEN 0 ELSE 1 END, n.nspname, c.relname`
			);

			const tables: DbExplorerTable[] = tblRes.rows.map((r) => ({
				name: r.table_schema === 'public' ? r.table_name : `${r.table_schema}.${r.table_name}`,
				schema: r.table_schema,
				rowCountEstimate: Number(r.row_est ?? 0),
				sizeLabel: r.size_label || '—',
				columns: [],
				indexes: [],
				constraints: [],
				properties: {
					tablespace: r.tablespace || 'pg_default',
					comment: r.table_comment || ''
				},
				schemaLoaded: false
			}));

			const viewRes = await session.driver.query<{
				schemaname: string;
				viewname: string;
				definition: string;
			}>(
				session.handle,
				`SELECT schemaname, viewname, definition
				 FROM pg_views
				 WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
				 ORDER BY CASE WHEN schemaname = 'public' THEN 0 ELSE 1 END, schemaname, viewname`
			);

			const views: DbExplorerViewDef[] = viewRes.rows.map((r) => ({
				name: r.schemaname === 'public' ? r.viewname : `${r.schemaname}.${r.viewname}`,
				schema: r.schemaname,
				definition: r.definition || '',
				columns: []
			}));

			const routines: DbExplorerRoutineDef[] = [];
			try {
				const fnRes = await session.driver.query<{
					schema_name: string;
					routine_name: string;
					prokind: string;
					return_type: string;
					definition: string;
				}>(
					session.handle,
					`SELECT n.nspname AS schema_name,
					        p.proname AS routine_name,
					        p.prokind::text AS prokind,
					        pg_get_function_result(p.oid) AS return_type,
					        pg_get_functiondef(p.oid) AS definition
					 FROM pg_proc p
					 JOIN pg_namespace n ON n.oid = p.pronamespace
					 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
					   AND p.prokind IN ('f', 'p')
					 ORDER BY n.nspname, p.proname
					 LIMIT 200`
				);
				for (const r of fnRes.rows) {
					routines.push({
						name: r.schema_name === 'public' ? r.routine_name : `${r.schema_name}.${r.routine_name}`,
						kind: r.prokind === 'p' ? 'procedure' : 'function',
						returnType: r.return_type || undefined,
						definition: r.definition || ''
					});
				}
			} catch {
				// some extensions/aggregate functions cannot be dumped with pg_get_functiondef
			}

			try {
				const trigRes = await session.driver.query<{
					tgname: string;
					definition: string;
				}>(
					session.handle,
					`SELECT t.tgname, pg_get_triggerdef(t.oid) AS definition
					 FROM pg_trigger t
					 JOIN pg_class c ON c.oid = t.tgrelid
					 JOIN pg_namespace n ON n.oid = c.relnamespace
					 WHERE NOT t.tgisinternal
					   AND n.nspname NOT IN ('pg_catalog', 'information_schema')
					 ORDER BY t.tgname
					 LIMIT 200`
				);
				for (const r of trigRes.rows) {
					routines.push({
						name: r.tgname,
						kind: 'trigger',
						definition: r.definition || ''
					});
				}
			} catch {
				// optional
			}

			try {
				const seqRes = await session.driver.query<{
					schemaname: string;
					sequencename: string;
					data_type: string;
					start_value: string;
					increment_by: string;
				}>(
					session.handle,
					`SELECT schemaname, sequencename, data_type, start_value::text, increment_by::text
					 FROM pg_sequences
					 WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
					 ORDER BY schemaname, sequencename
					 LIMIT 200`
				);
				for (const r of seqRes.rows) {
					const nm = r.schemaname === 'public' ? r.sequencename : `${r.schemaname}.${r.sequencename}`;
					routines.push({
						name: nm,
						kind: 'sequence',
						definition: `CREATE SEQUENCE ${nm} AS ${r.data_type} START WITH ${r.start_value} INCREMENT BY ${r.increment_by};`
					});
				}
			} catch {
				// optional
			}

			return { tables, views, routines };
		},
		targetDb
	);

	await Promise.all([
		setCachedExplorerObjects(connectionId, targetDb, objects, dataDir),
		setCachedTables(
			connectionId,
			targetDb,
			objects.tables.map((t) => ({
				name: t.name,
				schema: t.schema,
				...(t.properties.engine ? { engine: t.properties.engine } : {})
			})),
			dataDir
		)
	]);

	return objects;
}

// ---------- 4. Lazy Full Table Schema Introspection ----------

export async function fetchExplorerTableDetail(
	workspace: WorkspaceData,
	connectionId: string,
	database: string,
	tableName: string,
	refresh = false
): Promise<DbExplorerTable> {
	const dataDir = workspace.settings.dataDir;
	const targetDb = database.trim();
	const trimmedTable = tableName.trim();
	if (!targetDb || !trimmedTable) {
		throw new Error(i18n.srv_dbe_db_table_req());
	}

	if (!refresh) {
		const cached = await getCachedExplorerTableDetail<DbExplorerTable>(
			connectionId,
			targetDb,
			trimmedTable,
			dataDir
		);
		if (cached) return cached;
	}

	const detail = await withDbConnection(
		workspace,
		connectionId,
		async (session) => {
			if (session.driver.engine === 'sqlite') {
				const dbName = targetDb || 'main';
				const { table: rawTbl } = splitQualifiedTable(trimmedTable, dbName);
				const qDb = quoteIdentifier(dbName, 'sqlite');
				const qTbl = quoteIdentifier(rawTbl, 'sqlite');

				const [colRes, ddlRes, idxListRes, fkRes] = await Promise.all([
					session.driver.query<Record<string, unknown>>(
						session.handle,
						`PRAGMA ${qDb}.table_info(${qTbl})`
					),
					session.driver.query<{ sql?: string }>(
						session.handle,
						`SELECT sql FROM ${qDb}.sqlite_master WHERE type = 'table' AND name = :rawTbl`,
						{ rawTbl }
					),
					session.driver.query<Record<string, unknown>>(
						session.handle,
						`PRAGMA ${qDb}.index_list(${qTbl})`
					),
					session.driver.query<Record<string, unknown>>(
						session.handle,
						`PRAGMA ${qDb}.foreign_key_list(${qTbl})`
					)
				]);

				if (colRes.rows.length === 0) {
					throw new Error(i18n.srv_dbe_mysql_table_not_found({ table: trimmedTable, schema: dbName }));
				}

				const createSql = String(ddlRes.rows[0]?.sql ?? '');
				const hasAutoincrementKeyword = /\bAUTOINCREMENT\b/i.test(createSql);

				const toFkAction = (
					raw: unknown
				): DbExplorerConstraint['onUpdate'] => {
					const up = String(raw ?? 'NO ACTION').toUpperCase();
					if (up === 'CASCADE' || up === 'RESTRICT' || up === 'SET NULL' || up === 'NO ACTION') {
						return up;
					}
					return 'NO ACTION';
				};

				const fkByCol = new Map<string, string>();
				const fkGroups = new Map<
					string,
					{
						columns: string[];
						refTable: string;
						refColumns: string[];
						onUpdate: DbExplorerConstraint['onUpdate'];
						onDelete: DbExplorerConstraint['onDelete'];
					}
				>();
				for (const fkRow of fkRes.rows) {
					const fkId = String(fkRow.id ?? '0');
					const colName = String(fkRow.from ?? '');
					const refTable = String(fkRow.table ?? '');
					const refCol = String(fkRow.to ?? '');
					if (colName && refTable && refCol) {
						fkByCol.set(colName.toLowerCase(), `${refTable}.${refCol}`);
					}
					const entry = fkGroups.get(fkId) ?? {
						columns: [] as string[],
						refTable,
						refColumns: [] as string[],
						onUpdate: toFkAction(fkRow.on_update),
						onDelete: toFkAction(fkRow.on_delete)
					};
					if (colName) entry.columns.push(colName);
					if (refCol) entry.refColumns.push(refCol);
					fkGroups.set(fkId, entry);
				}

				const pkCols: string[] = [];
				const columns: DbExplorerColumn[] = colRes.rows.map((r, i) => {
					const name = String(r.name ?? '');
					const rawType = String(r.type ?? 'TEXT').trim() || 'TEXT';
					const typeMatch = /^([A-Za-z0-9_ ]+?)(?:\(([^)]+)\))?$/.exec(rawType);
					const baseType = (typeMatch?.[1] || rawType).trim();
					const lengthPart = typeMatch?.[2]?.trim();
					const isPk = Number(r.pk ?? 0) > 0;
					if (isPk) pkCols.push(name);
					const nullable = Number(r.notnull ?? 0) === 0 && !isPk;
					const defaultVal =
						r.dflt_value === null || r.dflt_value === undefined ? null : String(r.dflt_value);
					const fkRef = fkByCol.get(name.toLowerCase());
					return {
						id: `col_${i}_${name}`,
						name,
						type: baseType,
						length:
							lengthPart && !NO_LENGTH_COLUMN_TYPES.has(baseType.toLowerCase())
								? lengthPart
								: undefined,
						nullable,
						primaryKey: isPk,
						autoIncrement:
							isPk &&
							baseType.toUpperCase() === 'INTEGER' &&
							(hasAutoincrementKeyword || pkCols.length === 1),
						defaultValue: defaultVal,
						isForeignKey: Boolean(fkRef),
						foreignKeyRef: fkRef
					};
				});

				const indexes: DbExplorerIndex[] = [];
				for (let i = 0; i < idxListRes.rows.length; i++) {
					const idxRow = idxListRes.rows[i];
					const idxName = String(idxRow.name ?? '');
					if (!idxName) continue;
					const origin = String(idxRow.origin ?? '');
					const unique = Number(idxRow.unique ?? 0) === 1;
					const infoRes = await session.driver.query<Record<string, unknown>>(
						session.handle,
						`PRAGMA ${qDb}.index_info(${quoteIdentifier(idxName, 'sqlite')})`
					);
					const idxCols = infoRes.rows
						.map((c) => String(c.name ?? '').trim())
						.filter(Boolean);
					if (idxCols.length === 0) continue;
					indexes.push({
						id: `idx_${i}_${idxName}`,
						name: idxName,
						type: 'BTREE',
						unique,
						isPrimary: origin === 'pk',
						columns: idxCols,
						columnSpecs: idxCols.map((c) => ({ name: c, order: 'ASC' as const }))
					});
				}

				const constraints: DbExplorerConstraint[] = [];
				if (pkCols.length > 0) {
					constraints.push({
						id: `con_pk_${rawTbl}`,
						name: `pk_${rawTbl}`,
						kind: 'PRIMARY KEY',
						columns: pkCols
					});
				}
				for (const [fkId, fk] of fkGroups) {
					constraints.push({
						id: `con_fk_${rawTbl}_${fkId}`,
						name: `fk_${rawTbl}_${fkId}`,
						kind: 'FOREIGN KEY',
						columns: fk.columns,
						refDatabase: dbName,
						refTable: fk.refTable,
						refColumns: fk.refColumns,
						fkMappings: fk.columns.map((c, idx) => ({
							id: `fkmap_${rawTbl}_${fkId}_${idx}`,
							column: c,
							refDatabase: dbName,
							refTable: fk.refTable,
							refColumn: fk.refColumns[idx] || fk.refColumns[0] || ''
						})),
						onUpdate: fk.onUpdate,
						onDelete: fk.onDelete
					});
				}

				return {
					name: rawTbl,
					schema: dbName,
					rowCountEstimate: 0,
					sizeLabel: '—',
					columns,
					indexes,
					constraints,
					properties: { comment: '' }
				};
			}

			if (session.driver.engine === 'mysql') {
				const dbName = targetDb || session.connection.database;
				const { schema: schemaPart, table: rawTbl } = splitQualifiedTable(trimmedTable, dbName);
				const targetSchema = schemaPart || dbName;

				const metaRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT engine, table_collation, table_comment,
					        COALESCE(table_rows, 0) AS table_rows,
					        COALESCE(data_length + index_length, 0) AS size_bytes
					 FROM information_schema.tables
					 WHERE table_schema = :targetSchema AND table_name = :rawTbl`,
					{ targetSchema, rawTbl }
				);
				const meta = metaRes.rows[0] ?? {};
				const tableCollation = String(meta.table_collation ?? meta.TABLE_COLLATION ?? '');
				const inferredCharset = tableCollation ? tableCollation.split('_')[0] : 'utf8mb4';

				const colRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT column_name, data_type, column_type, character_maximum_length,
					        numeric_precision, numeric_scale, is_nullable, column_default,
					        column_key, extra, column_comment
					 FROM information_schema.columns
					 WHERE table_schema = :targetSchema AND table_name = :rawTbl
					 ORDER BY ordinal_position`,
					{ targetSchema, rawTbl }
				);

				if (colRes.rows.length === 0) {
					throw new Error(
			i18n.srv_dbe_mysql_table_not_found({ table: trimmedTable, schema: targetSchema })
		);
				}

				const statRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT index_name, non_unique, seq_in_index, column_name, index_type, collation
					 FROM information_schema.statistics
					 WHERE table_schema = :targetSchema AND table_name = :rawTbl
					 ORDER BY (index_name = 'PRIMARY') DESC, index_name, seq_in_index`,
					{ targetSchema, rawTbl }
				);

				const idxMap = new Map<string, DbExplorerIndex>();
				const pkColSet = new Set<string>();
				for (const row of statRes.rows) {
					const idxName = String(row.index_name ?? row.INDEX_NAME ?? '');
					const colName = String(row.column_name ?? row.COLUMN_NAME ?? '');
					const nonUnique = Number(row.non_unique ?? row.NON_UNIQUE ?? 1);
					const idxType = normalizeIndexType(String(row.index_type ?? row.INDEX_TYPE ?? 'BTREE'));
					const colSort = String(row.collation ?? row.COLLATION ?? '').toUpperCase();
					const order: DbExplorerIndexColumn['order'] =
						colSort === 'D' ? 'DESC' : colSort === 'A' ? 'ASC' : 'NONE';
					const isPrimary = idxName === 'PRIMARY';
					if (isPrimary && colName) pkColSet.add(colName);

					const existing = idxMap.get(idxName);
					if (existing) {
						if (colName) {
							existing.columns.push(colName);
							existing.columnSpecs = [...(existing.columnSpecs ?? []), { name: colName, order }];
						}
					} else {
						idxMap.set(idxName, {
							id: `idx_${idxName}`,
							name: idxName,
							type: idxType,
							unique: isPrimary || nonUnique === 0,
							isPrimary,
							columns: colName ? [colName] : [],
							columnSpecs: colName ? [{ name: colName, order }] : []
						});
					}
				}

				// Constraints (FK, UNIQUE, CHECK — PKs are managed via Indexes)
				const constraints: DbExplorerConstraint[] = [];
				const fkColRefMap = new Map<string, string>();

				const conRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT tc.constraint_name, tc.constraint_type, kcu.column_name,
					        kcu.referenced_table_schema, kcu.referenced_table_name, kcu.referenced_column_name,
					        rc.delete_rule, rc.update_rule
					 FROM information_schema.table_constraints tc
					 LEFT JOIN information_schema.key_column_usage kcu
					   ON tc.constraint_schema = kcu.constraint_schema
					  AND tc.table_name = kcu.table_name
					  AND tc.constraint_name = kcu.constraint_name
					 LEFT JOIN information_schema.referential_constraints rc
					   ON tc.constraint_schema = rc.constraint_schema
					  AND tc.constraint_name = rc.constraint_name
					 WHERE tc.table_schema = :targetSchema AND tc.table_name = :rawTbl
					   AND tc.constraint_type IN ('FOREIGN KEY', 'UNIQUE')
					 ORDER BY tc.constraint_name, kcu.ordinal_position`,
					{ targetSchema, rawTbl }
				);

				const conGroups = new Map<
					string,
					{
						kind: 'FOREIGN KEY' | 'UNIQUE';
						cols: string[];
						refDb?: string;
						refTable?: string;
						refCols: string[];
						fkMappings: DbExplorerFkMapping[];
						onDelete?: DbExplorerConstraint['onDelete'];
						onUpdate?: DbExplorerConstraint['onUpdate'];
					}
				>();

				for (const row of conRes.rows) {
					const name = String(row.constraint_name ?? row.CONSTRAINT_NAME ?? '');
					const rawType = String(row.constraint_type ?? row.CONSTRAINT_TYPE ?? '').toUpperCase();
					const kind = rawType === 'FOREIGN KEY' ? 'FOREIGN KEY' : 'UNIQUE';
					const col = String(row.column_name ?? row.COLUMN_NAME ?? '');
					const refDb = String(row.referenced_table_schema ?? row.REFERENCED_TABLE_SCHEMA ?? '');
					const refTbl = String(row.referenced_table_name ?? row.REFERENCED_TABLE_NAME ?? '');
					const refCol = String(row.referenced_column_name ?? row.REFERENCED_COLUMN_NAME ?? '');
					const entry = conGroups.get(name) ?? {
						kind,
						cols: [],
						refCols: [],
						fkMappings: [],
						onDelete: mapMysqlReferentialAction(String(row.delete_rule ?? row.DELETE_RULE ?? '')),
						onUpdate: mapMysqlReferentialAction(String(row.update_rule ?? row.UPDATE_RULE ?? ''))
					};
					if (col) entry.cols.push(col);
					if (refDb) entry.refDb = refDb;
					if (refTbl) entry.refTable = refTbl;
					if (refCol) entry.refCols.push(refCol);
					if (kind === 'FOREIGN KEY' && col && refTbl && refCol) {
						entry.fkMappings.push({
							id: `fkm_${name}_${entry.fkMappings.length}`,
							column: col,
							refDatabase: refDb || targetSchema,
							refTable: refTbl,
							refColumn: refCol
						});
						fkColRefMap.set(col, `${refTbl}.${refCol}`);
					}
					conGroups.set(name, entry);
				}

				for (const [name, g] of conGroups.entries()) {
					constraints.push({
						id: `con_${name}`,
						name,
						kind: g.kind,
						columns: g.cols,
						...(g.kind === 'FOREIGN KEY'
							? {
									refDatabase: g.refDb || targetSchema,
									refTable: g.refTable,
									refColumns: g.refCols,
									fkMappings: g.fkMappings,
									onDelete: g.onDelete,
									onUpdate: g.onUpdate
								}
							: {})
					});
				}

				// CHECK constraints (MySQL 8.0.16+)
				try {
					const chkRes = await session.driver.query<Record<string, unknown>>(
						session.handle,
						`SELECT tc.constraint_name, cc.check_clause
						 FROM information_schema.table_constraints tc
						 JOIN information_schema.check_constraints cc
						   ON tc.constraint_schema = cc.constraint_schema
						  AND tc.constraint_name = cc.constraint_name
						 WHERE tc.table_schema = :targetSchema AND tc.table_name = :rawTbl
						   AND tc.constraint_type = 'CHECK'
						 ORDER BY tc.constraint_name`,
						{ targetSchema, rawTbl }
					);
					for (const row of chkRes.rows) {
						const name = String(row.constraint_name ?? row.CONSTRAINT_NAME ?? '');
						const expr = String(row.check_clause ?? row.CHECK_CLAUSE ?? '');
						if (!name) continue;
						constraints.push({
							id: `con_${name}`,
							name,
							kind: 'CHECK',
							columns: [],
							checkExpression: expr.replace(/^\((.*)\)$/, '$1')
						});
					}
				} catch {
					// older MySQL without check_constraints view
				}

				const columns: DbExplorerColumn[] = colRes.rows.map((r, idx) => {
					const name = String(r.column_name ?? r.COLUMN_NAME ?? '');
					const dataType = String(r.data_type ?? r.DATA_TYPE ?? 'varchar').toLowerCase();
					const colType = String(r.column_type ?? r.COLUMN_TYPE ?? '');
					const paren = colType.match(/\(([^)]+)\)/);
					const rawCharLen = r.character_maximum_length ?? r.CHARACTER_MAXIMUM_LENGTH;
					const length = NO_LENGTH_COLUMN_TYPES.has(dataType)
						? undefined
						: paren && /char|binary|decimal|numeric|float|double|enum|set/i.test(dataType)
							? paren[1]
							: rawCharLen !== null && rawCharLen !== undefined
								? String(rawCharLen)
								: undefined;
					const isPk = pkColSet.has(name) || String(r.column_key ?? r.COLUMN_KEY ?? '').toUpperCase() === 'PRI';
					const extra = String(r.extra ?? r.EXTRA ?? '').toLowerCase();
					const rawDef = r.column_default ?? r.COLUMN_DEFAULT;
					const fkRef = fkColRefMap.get(name);
					return {
						id: `col_${idx}_${name}`,
						name,
						type: dataType,
						length,
						nullable: String(r.is_nullable ?? r.IS_NULLABLE ?? 'YES').toUpperCase() === 'YES',
						primaryKey: isPk,
						autoIncrement: extra.includes('auto_increment'),
						defaultValue: rawDef === null || rawDef === undefined ? null : String(rawDef),
						comment: String(r.column_comment ?? r.COLUMN_COMMENT ?? ''),
						...(fkRef ? { isForeignKey: true, foreignKeyRef: fkRef } : {})
					};
				});

				return {
					name: trimmedTable,
					schema: targetSchema,
					rowCountEstimate: Number(meta.table_rows ?? meta.TABLE_ROWS ?? 0),
					sizeLabel: formatBytes(Number(meta.size_bytes ?? meta.SIZE_BYTES ?? 0)),
					columns,
					indexes: Array.from(idxMap.values()),
					constraints,
					properties: {
						engine: String(meta.engine ?? meta.ENGINE ?? 'InnoDB'),
						charset: inferredCharset,
						collation: tableCollation,
						comment: String(meta.table_comment ?? meta.TABLE_COMMENT ?? '')
					},
					schemaLoaded: true
				} satisfies DbExplorerTable;
			}

			// PostgreSQL full introspection
			const { schema: pgSchema, table: pgTable } = splitQualifiedTable(trimmedTable, 'public');
			const targetSchema = pgSchema || 'public';

			const tblMetaRes = await session.driver.query<{
				row_est: number;
				size_label: string;
				tablespace: string;
				table_comment: string | null;
			}>(
				session.handle,
				`SELECT GREATEST(c.reltuples, 0)::bigint AS row_est,
				        pg_size_pretty(pg_total_relation_size(c.oid)) AS size_label,
				        COALESCE(ts.spcname, 'pg_default') AS tablespace,
				        obj_description(c.oid, 'pg_class') AS table_comment
				 FROM pg_class c
				 JOIN pg_namespace n ON n.oid = c.relnamespace
				 LEFT JOIN pg_tablespace ts ON ts.oid = c.reltablespace
				 WHERE n.nspname = :targetSchema AND c.relname = :pgTable`,
				{ targetSchema, pgTable }
			);
			const tblMeta = tblMetaRes.rows[0];

			const colRes = await session.driver.query<{
				column_name: string;
				data_type: string;
				udt_name: string;
				character_maximum_length: number | null;
				numeric_precision: number | null;
				numeric_scale: number | null;
				is_nullable: string;
				column_default: string | null;
				is_identity: string | null;
				col_comment: string | null;
			}>(
				session.handle,
				`SELECT c.column_name,
				        c.data_type,
				        c.udt_name,
				        c.character_maximum_length,
				        c.numeric_precision,
				        c.numeric_scale,
				        c.is_nullable,
				        c.column_default,
				        c.is_identity,
				        col_description(cls.oid, c.ordinal_position) AS col_comment
				 FROM information_schema.columns c
				 JOIN pg_namespace ns ON ns.nspname = c.table_schema
				 JOIN pg_class cls ON cls.relnamespace = ns.oid AND cls.relname = c.table_name
				 WHERE c.table_schema = :targetSchema AND c.table_name = :pgTable
				 ORDER BY c.ordinal_position`,
				{ targetSchema, pgTable }
			);

			if (colRes.rows.length === 0) {
				throw new Error(i18n.srv_dbe_pg_table_not_found({ schema: targetSchema, table: pgTable }));
			}

			// Indexes including PK and sort order (indoption bit 0 = DESC)
			const idxRes = await session.driver.query<{
				index_name: string;
				is_primary: boolean;
				is_unique: boolean;
				method: string;
				col_specs: Array<{ name: string; desc: boolean }>;
			}>(
				session.handle,
				`SELECT idx.relname AS index_name,
				        i.indisprimary AS is_primary,
				        i.indisunique AS is_unique,
				        am.amname AS method,
				        COALESCE(
				          (
				            SELECT json_agg(
				              json_build_object(
				                'name', a.attname,
				                'desc', ((i.indoption[k.ord - 1] & 1) = 1)
				              ) ORDER BY k.ord
				            )
				            FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
				            JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
				          ),
				          '[]'::json
				        ) AS col_specs
				 FROM pg_class t
				 JOIN pg_namespace n ON n.oid = t.relnamespace
				 JOIN pg_index i ON i.indrelid = t.oid
				 JOIN pg_class idx ON idx.oid = i.indexrelid
				 JOIN pg_am am ON am.oid = idx.relam
				 WHERE n.nspname = :targetSchema AND t.relname = :pgTable
				 ORDER BY i.indisprimary DESC, idx.relname`,
				{ targetSchema, pgTable }
			);

			const pkColSet = new Set<string>();
			const indexes: DbExplorerIndex[] = idxRes.rows.map((row) => {
				const rawSpecs = Array.isArray(row.col_specs) ? row.col_specs : [];
				const specs: DbExplorerIndexColumn[] = rawSpecs
					.filter((s) => Boolean(s?.name))
					.map((s) => ({
						name: String(s.name),
						order: s.desc ? 'DESC' : 'NONE'
					}));
				if (row.is_primary) {
					specs.forEach((s) => pkColSet.add(s.name));
				}
				return {
					id: `idx_${row.index_name}`,
					name: row.index_name,
					type: normalizeIndexType(row.method),
					unique: Boolean(row.is_primary || row.is_unique),
					isPrimary: Boolean(row.is_primary),
					columns: specs.map((s) => s.name),
					columnSpecs: specs
				};
			});

			// Constraints (f, u, c)
			const conRes = await session.driver.query<{
				name: string;
				contype: string;
				definition: string;
				cols: string[];
				ref_schema: string | null;
				ref_table: string | null;
				ref_cols: string[];
				confdeltype: string | null;
				confupdtype: string | null;
			}>(
				session.handle,
				`SELECT c.conname AS name,
				        c.contype::text AS contype,
				        pg_get_constraintdef(c.oid, true) AS definition,
				        COALESCE(
				          ARRAY(
				            SELECT a.attname
				            FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
				            JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
				            ORDER BY k.ord
				          ),
				          ARRAY[]::text[]
				        ) AS cols,
				        rn.nspname AS ref_schema,
				        rt.relname AS ref_table,
				        COALESCE(
				          ARRAY(
				            SELECT ra.attname
				            FROM unnest(c.confkey) WITH ORDINALITY AS fk(attnum, ord)
				            JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = fk.attnum
				            ORDER BY fk.ord
				          ),
				          ARRAY[]::text[]
				        ) AS ref_cols,
				        c.confdeltype::text AS confdeltype,
				        c.confupdtype::text AS confupdtype
				 FROM pg_constraint c
				 JOIN pg_class t ON t.oid = c.conrelid
				 JOIN pg_namespace n ON n.oid = t.relnamespace
				 LEFT JOIN pg_class rt ON rt.oid = c.confrelid
				 LEFT JOIN pg_namespace rn ON rn.oid = rt.relnamespace
				 WHERE n.nspname = :targetSchema AND t.relname = :pgTable
				   AND c.contype IN ('u', 'f', 'c')
				 ORDER BY CASE c.contype WHEN 'f' THEN 0 WHEN 'u' THEN 1 ELSE 2 END, c.conname`,
				{ targetSchema, pgTable }
			);

			const fkColRefMap = new Map<string, string>();
			const constraints: DbExplorerConstraint[] = conRes.rows.map((r) => {
				const cols = Array.isArray(r.cols) ? r.cols.map(String) : [];
				const refCols = Array.isArray(r.ref_cols) ? r.ref_cols.map(String) : [];
				if (r.contype === 'f') {
					const refTbl =
						r.ref_schema && r.ref_schema !== 'public' && r.ref_table
							? `${r.ref_schema}.${r.ref_table}`
							: r.ref_table || '';
					const fkMappings: DbExplorerFkMapping[] = cols.map((col, idx) => {
						const refCol = refCols[idx] || refCols[0] || '';
						if (refTbl && refCol) fkColRefMap.set(col, `${refTbl}.${refCol}`);
						return {
							id: `fkm_${r.name}_${idx}`,
							column: col,
							refDatabase: targetDb,
							refTable: refTbl,
							refColumn: refCol
						};
					});
					return {
						id: `con_${r.name}`,
						name: r.name,
						kind: 'FOREIGN KEY',
						columns: cols,
						refDatabase: targetDb,
						refTable: refTbl,
						refColumns: refCols,
						fkMappings,
						onDelete: mapPgReferentialAction(r.confdeltype),
						onUpdate: mapPgReferentialAction(r.confupdtype)
					};
				}
				if (r.contype === 'u') {
					return {
						id: `con_${r.name}`,
						name: r.name,
						kind: 'UNIQUE',
						columns: cols
					};
				}
				const checkExpr = r.definition.replace(/^CHECK\s*\((.*)\)$/i, '$1').trim();
				return {
					id: `con_${r.name}`,
					name: r.name,
					kind: 'CHECK',
					columns: cols,
					checkExpression: checkExpr
				};
			});

			const columns: DbExplorerColumn[] = colRes.rows.map((r, idx) => {
				const normType =
					r.data_type === 'USER-DEFINED' || r.data_type === 'ARRAY'
						? r.udt_name
						: r.data_type === 'character varying'
							? 'varchar'
							: r.data_type === 'character'
								? 'char'
								: r.data_type === 'timestamp without time zone'
									? 'timestamp'
									: r.data_type === 'timestamp with time zone'
										? 'timestamptz'
										: r.data_type;
				let length: string | undefined;
				if (r.character_maximum_length !== null && r.character_maximum_length !== undefined) {
					length = String(r.character_maximum_length);
				} else if (
					/numeric|decimal/i.test(r.data_type) &&
					r.numeric_precision !== null &&
					r.numeric_precision !== undefined
				) {
					length =
						r.numeric_scale !== null && r.numeric_scale !== undefined
							? `${r.numeric_precision},${r.numeric_scale}`
							: String(r.numeric_precision);
				}
				const isAuto =
					r.is_identity === 'YES' || Boolean(r.column_default && /nextval\(/i.test(r.column_default));
				const fkRef = fkColRefMap.get(r.column_name);
				return {
					id: `col_${idx}_${r.column_name}`,
					name: r.column_name,
					type: normType,
					length,
					nullable: r.is_nullable === 'YES',
					primaryKey: pkColSet.has(r.column_name),
					autoIncrement: isAuto,
					defaultValue: r.column_default,
					comment: r.col_comment || '',
					...(fkRef ? { isForeignKey: true, foreignKeyRef: fkRef } : {})
				};
			});

			return {
				name: trimmedTable,
				schema: targetSchema,
				rowCountEstimate: Number(tblMeta?.row_est ?? 0),
				sizeLabel: tblMeta?.size_label || '—',
				columns,
				indexes,
				constraints,
				properties: {
					tablespace: tblMeta?.tablespace || 'pg_default',
					comment: tblMeta?.table_comment || ''
				},
				schemaLoaded: true
			} satisfies DbExplorerTable;
		},
		targetDb
	);

	await setCachedExplorerTableDetail(connectionId, targetDb, trimmedTable, detail, dataDir);
	return detail;
}

// ---------- 4b. Bulk Single-Pass SQL Autocomplete Catalog Introspection ----------

export async function introspectExplorerSqlCatalog(
	workspace: WorkspaceData,
	connectionId: string,
	database: string,
	refresh = false
): Promise<DbExplorerCachedSqlCatalog> {
	const dataDir = workspace.settings.dataDir;
	const targetDb = database.trim();
	if (!targetDb) {
		throw new Error(i18n.srv_dbe_db_name_introspect_req());
	}

	if (!refresh) {
		const cached = await getCachedSqlCatalog(connectionId, targetDb, dataDir);
		if (cached) return cached;
	}

	const catalog = await withDbConnection(
		workspace,
		connectionId,
		async (session): Promise<DbExplorerCachedSqlCatalog> => {
			const engine = session.driver.engine;
			const tables: Record<string, SqlTableMeta> = {};

			if (engine === 'sqlite') {
				const qDb = quoteIdentifier(targetDb, 'sqlite');
				const tblRes = await session.driver.query<{ name?: string }>(
					session.handle,
					`SELECT name FROM ${qDb}.sqlite_master
					 WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
					 ORDER BY name`
				);
				for (const row of tblRes.rows) {
					const tbl = String(row.name ?? '').trim();
					if (!tbl) continue;
					const qTbl = quoteIdentifier(tbl, 'sqlite');
					const [colRes, fkRes] = await Promise.all([
						session.driver.query<Record<string, unknown>>(
							session.handle,
							`PRAGMA ${qDb}.table_info(${qTbl})`
						),
						session.driver.query<Record<string, unknown>>(
							session.handle,
							`PRAGMA ${qDb}.foreign_key_list(${qTbl})`
						)
					]);
					const fkMap = new Map<string, { database?: string; table: string; column: string }>();
					for (const fk of fkRes.rows) {
						const fromCol = String(fk.from ?? '').toLowerCase();
						const refTbl = String(fk.table ?? '');
						const refCol = String(fk.to ?? '');
						if (fromCol && refTbl && refCol) {
							fkMap.set(fromCol, { database: targetDb, table: refTbl, column: refCol });
						}
					}
					const cols: SqlColumnMeta[] = colRes.rows.map((c) => {
						const colName = String(c.name ?? '');
						const isPk = Number(c.pk ?? 0) > 0;
						const hasDefault = c.dflt_value !== null && c.dflt_value !== undefined;
						return {
							name: colName,
							type: String(c.type ?? 'TEXT').trim() || 'TEXT',
							nullable: Number(c.notnull ?? 0) === 0 && !isPk,
							hasDefault,
							isPrimaryKey: isPk,
							foreignKey: fkMap.get(colName.toLowerCase())
						};
					});
					tables[tbl] = { columns: cols };
				}
			} else if (engine === 'mysql') {
				const [colRes, fkRes] = await Promise.all([
					session.driver.query<Record<string, unknown>>(
						session.handle,
						`SELECT table_name, column_name, column_type, data_type, is_nullable,
						        column_default, column_key, extra
						 FROM information_schema.columns
						 WHERE table_schema = :targetDb
						 ORDER BY table_name, ordinal_position`,
						{ targetDb }
					),
					session.driver.query<Record<string, unknown>>(
						session.handle,
						`SELECT table_name, column_name, referenced_table_schema,
						        referenced_table_name, referenced_column_name
						 FROM information_schema.key_column_usage
						 WHERE table_schema = :targetDb
						   AND referenced_table_name IS NOT NULL`,
						{ targetDb }
					)
				]);

				const fkMap = new Map<string, SqlForeignKeyMeta>();
				for (const r of fkRes.rows) {
					const tbl = String(r.table_name ?? r.TABLE_NAME ?? '');
					const col = String(r.column_name ?? r.COLUMN_NAME ?? '');
					const refTbl = String(r.referenced_table_name ?? r.REFERENCED_TABLE_NAME ?? '');
					const refCol = String(r.referenced_column_name ?? r.REFERENCED_COLUMN_NAME ?? '');
					const refDb = String(r.referenced_table_schema ?? r.REFERENCED_TABLE_SCHEMA ?? '');
					if (tbl && col && refTbl && refCol) {
						fkMap.set(`${tbl}::${col}`, {
							...(refDb && refDb !== targetDb ? { database: refDb } : {}),
							table: refTbl,
							column: refCol
						});
					}
				}

				for (const r of colRes.rows) {
					const tbl = String(r.table_name ?? r.TABLE_NAME ?? '');
					const name = String(r.column_name ?? r.COLUMN_NAME ?? '');
					if (!tbl || !name) continue;
					if (!tables[tbl]) tables[tbl] = { columns: [] };
					const colType = String(
						r.column_type ?? r.COLUMN_TYPE ?? r.data_type ?? r.DATA_TYPE ?? ''
					);
					const isNullable = String(r.is_nullable ?? r.IS_NULLABLE ?? 'YES').toUpperCase() === 'YES';
					const rawDef = r.column_default ?? r.COLUMN_DEFAULT;
					const colKey = String(r.column_key ?? r.COLUMN_KEY ?? '').toUpperCase();
					const extra = String(r.extra ?? r.EXTRA ?? '').toLowerCase();
					const fk = fkMap.get(`${tbl}::${name}`);
					const colMeta: SqlColumnMeta = {
						name,
						type: colType,
						nullable: isNullable,
						hasDefault:
							extra.includes('auto_increment') ||
							(rawDef !== null && rawDef !== undefined && String(rawDef).trim() !== ''),
						isPrimaryKey: colKey === 'PRI',
						...(fk ? { foreignKey: fk } : {})
					};
					tables[tbl].columns.push(colMeta);
				}

				return {
					connectionId,
					database: targetDb,
					dialect: 'mysql',
					cachedAt: new Date().toISOString(),
					tables
				};
			}

			// PostgreSQL
			const [colRes, conRes] = await Promise.all([
				session.driver.query<{
					table_schema: string;
					table_name: string;
					column_name: string;
					udt_name: string;
					data_type: string;
					is_nullable: string;
					column_default: string | null;
					is_identity: string;
				}>(
					session.handle,
					`SELECT table_schema, table_name, column_name, udt_name, data_type,
					        is_nullable, column_default, is_identity
					 FROM information_schema.columns
					 WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
					 ORDER BY table_schema, table_name, ordinal_position`
				),
				session.driver.query<{
					contype: string;
					src_schema: string;
					src_table: string;
					cols: string[];
					ref_schema: string | null;
					ref_table: string | null;
					ref_cols: string[] | null;
				}>(
					session.handle,
					`SELECT c.contype,
					        n.nspname AS src_schema,
					        t.relname AS src_table,
					        ARRAY(
					          SELECT a.attname
					          FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
					          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
					          ORDER BY k.ord
					        ) AS cols,
					        rn.nspname AS ref_schema,
					        rt.relname AS ref_table,
					        CASE WHEN c.contype = 'f' THEN ARRAY(
					          SELECT ra.attname
					          FROM unnest(c.confkey) WITH ORDINALITY AS fk(attnum, ord)
					          JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = fk.attnum
					          ORDER BY fk.ord
					        ) ELSE NULL END AS ref_cols
					 FROM pg_constraint c
					 JOIN pg_class t ON t.oid = c.conrelid
					 JOIN pg_namespace n ON n.oid = t.relnamespace
					 LEFT JOIN pg_class rt ON rt.oid = c.confrelid
					 LEFT JOIN pg_namespace rn ON rn.oid = rt.relnamespace
					 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
					   AND c.contype IN ('p', 'f')`
				)
			]);

			const qualifyPg = (schema: string, table: string) =>
				schema && schema !== 'public' ? `${schema}.${table}` : table;

			const pkSet = new Set<string>();
			const fkMap = new Map<string, SqlForeignKeyMeta>();
			for (const r of conRes.rows) {
				const srcTbl = qualifyPg(r.src_schema, r.src_table);
				const cols = Array.isArray(r.cols) ? r.cols.map(String) : [];
				if (r.contype === 'p') {
					for (const col of cols) pkSet.add(`${srcTbl}::${col}`);
				} else if (r.contype === 'f' && r.ref_table) {
					const refTbl = qualifyPg(r.ref_schema || 'public', r.ref_table);
					const refCols = Array.isArray(r.ref_cols) ? r.ref_cols.map(String) : [];
					cols.forEach((col, idx) => {
						const refCol = refCols[idx] || refCols[0] || '';
						if (refCol) {
							fkMap.set(`${srcTbl}::${col}`, {
								table: refTbl,
								column: refCol
							});
						}
					});
				}
			}

			for (const r of colRes.rows) {
				const tbl = qualifyPg(r.table_schema, r.table_name);
				if (!tables[tbl]) tables[tbl] = { columns: [] };
				const fk = fkMap.get(`${tbl}::${r.column_name}`);
				const colMeta: SqlColumnMeta = {
					name: r.column_name,
					type: r.udt_name || r.data_type || '',
					nullable: r.is_nullable === 'YES',
					hasDefault:
						r.is_identity === 'YES' ||
						Boolean(r.column_default !== null && r.column_default.trim() !== ''),
					isPrimaryKey: pkSet.has(`${tbl}::${r.column_name}`),
					...(fk ? { foreignKey: fk } : {})
				};
				tables[tbl].columns.push(colMeta);
			}

			return {
				connectionId,
				database: targetDb,
				dialect: 'postgresql',
				cachedAt: new Date().toISOString(),
				tables
			};
		},
		targetDb
	);

	await setCachedSqlCatalog(catalog, dataDir);
	return catalog;
}

// ---------- 5. Safe Paginated Data Query (Table, View, Custom From) ----------

export interface ExplorerDataQueryRequest {
	connectionId: string;
	database: string;
	kind: 'table' | 'view' | 'custom_from';
	objectName: string;
	customFromSql?: string;
	whereClause?: string;
	groupByClause?: string;
	orderByClause?: string;
	page?: number;
	pageSize?: number;
	txSessionId?: string | null;
	queryId?: string;
}

export async function queryExplorerData(
	workspace: WorkspaceData,
	req: ExplorerDataQueryRequest
): Promise<DbExplorerGridResult> {
	const startedAt = Date.now();
	const connDef = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === req.connectionId
	);
	if (!connDef) {
		throw new Error(i18n.srv_db_conn_not_found({ id: req.connectionId }));
	}
	assertSqlDriverAvailable(connDef.engine);
	const dialect: SqlDialect = engineToDialect(connDef.engine);
	const safeWhere = validateSafeWhereClause(req.whereClause || '');
	const safeGroupBy = validateSafeClauseExpression(
		buildGroupByPrefixStrip(req.groupByClause || ''),
		'GROUP BY'
	);
	const safeOrderBy = validateSafeClauseExpression(
		buildOrderByPrefixStrip(req.orderByClause || ''),
		'ORDER BY'
	);

	const pageSize = Math.max(1, Math.min(1000, Math.floor(Number(req.pageSize) || 25)));
	const requestedPage = Math.max(1, Math.floor(Number(req.page) || 1));

	let tableSchema: DbExplorerTable | null = null;
	if (req.kind === 'table') {
		tableSchema = await fetchExplorerTableDetail(
			workspace,
			req.connectionId,
			req.database,
			req.objectName
		);
	}

	let fromTarget: string;
	if (req.kind === 'custom_from') {
		const cfSql = (req.customFromSql || '').trim().replace(/;\s*$/, '');
		if (!cfSql) throw new Error(i18n.srv_dbe_cf_empty());
		const stmts = splitSqlStatements(cfSql, dialect);
		if (stmts.length !== 1 || !/^(SELECT|WITH)\b/i.test(stmts[0])) {
			throw new Error(i18n.srv_dbe_cf_readonly());
		}
		fromTarget = `(${stmts[0]}) AS ${quoteIdentifier('_cf', dialect)}`;
	} else {
		fromTarget = quoteIdentifier(req.objectName, dialect);
	}

	const whereSql = safeWhere ? `\nWHERE ${safeWhere}` : '';
	const groupSql = safeGroupBy ? `\nGROUP BY ${safeGroupBy}` : '';
	const orderSql = safeOrderBy ? `\nORDER BY ${safeOrderBy}` : '';

	const selectProjection = safeGroupBy ? `${safeGroupBy}, COUNT(*) AS row_count` : '*';
	const page = requestedPage;
	const offset = (page - 1) * pageSize;

	const execute = async (session: DbSession): Promise<DbExplorerGridResult> => {
		const dataSql = `SELECT ${selectProjection}\nFROM ${fromTarget}${whereSql}${groupSql}${orderSql}\nLIMIT ${pageSize + 1} OFFSET ${offset}`;
		const dataOutcome = await runRawStatement(session, dataSql, undefined, {
			queryId: req.queryId,
			database: req.database
		});

		const hasMore = dataOutcome.rows.length > pageSize;
		const slicedRows = hasMore ? dataOutcome.rows.slice(0, pageSize) : dataOutcome.rows;
		const totalRows = offset + slicedRows.length;
		const exactCount = !hasMore;
		const totalPages = hasMore ? page + 1 : Math.max(1, Math.ceil(totalRows / pageSize));

		const pkCols =
			!safeGroupBy && tableSchema
				? tableSchema.columns.filter((c) => c.primaryKey).map((c) => c.name)
				: [];

		// Prefer rich schema columns for non-grouped table queries; otherwise use query result metadata
		const columns: DbExplorerColumn[] =
			!safeGroupBy && tableSchema && tableSchema.columns.length > 0
				? tableSchema.columns
				: dataOutcome.columns;

		const rows = normalizeRowRecords(slicedRows, pkCols, offset);

		let editable = false;
		let readOnlyReason: string | undefined;
		if (req.kind === 'view') {
			readOnlyReason = 'Database views are read-only in Table Explorer';
		} else if (req.kind === 'custom_from') {
			readOnlyReason = 'Custom From virtual joins are read-only';
		} else if (safeGroupBy) {
			readOnlyReason = 'Grouped aggregate results are read-only';
		} else if (pkCols.length === 0) {
			readOnlyReason = 'Table has no primary key — add a primary key to enable inline editing';
		} else {
			editable = true;
		}

		const displaySql = `SELECT ${selectProjection}\nFROM ${fromTarget}${whereSql}${groupSql}${orderSql}\nLIMIT ${pageSize} OFFSET ${offset};`;

		return {
			columns,
			rows,
			totalRows,
			page,
			pageSize,
			totalPages,
			hasMore,
			exactCount,
			durationMs: Date.now() - startedAt,
			generatedSql: displaySql,
			editable,
			readOnlyReason,
			primaryKeyColumns: pkCols,
			grouped: Boolean(safeGroupBy)
		};
	};

	if (req.txSessionId) {
		const session = getActiveTxSession(req.txSessionId, req.connectionId, req.database);
		return execute(session);
	}
	return withDbConnection(workspace, req.connectionId, execute, req.database);
}

export async function countExplorerData(
	workspace: WorkspaceData,
	req: ExplorerDataQueryRequest
): Promise<{ totalRows: number; totalPages: number; durationMs: number }> {
	const startedAt = Date.now();
	const connDef = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === req.connectionId
	);
	if (!connDef) {
		throw new Error(i18n.srv_db_conn_not_found({ id: req.connectionId }));
	}
	assertSqlDriverAvailable(connDef.engine);
	const dialect: SqlDialect = engineToDialect(connDef.engine);
	const pageSize = Math.max(1, Math.min(1000, Math.floor(Number(req.pageSize) || 25)));

	const safeWhere = validateSafeWhereClause(req.whereClause || '');
	const safeGroupBy = validateSafeClauseExpression(
		buildGroupByPrefixStrip(req.groupByClause || ''),
		'GROUP BY'
	);

	let fromTarget: string;
	if (req.kind === 'custom_from') {
		const cfSql = (req.customFromSql || '').trim().replace(/;\s*$/, '');
		if (!cfSql) throw new Error(i18n.srv_dbe_cf_empty());
		const stmts = splitSqlStatements(cfSql, dialect);
		if (stmts.length !== 1 || !/^(SELECT|WITH)\b/i.test(stmts[0])) {
			throw new Error(i18n.srv_dbe_cf_readonly());
		}
		fromTarget = `(${stmts[0]}) AS ${quoteIdentifier('_cf', dialect)}`;
	} else {
		fromTarget = quoteIdentifier(req.objectName, dialect);
	}

	const whereSql = safeWhere ? `\nWHERE ${safeWhere}` : '';
	const groupSql = safeGroupBy ? `\nGROUP BY ${safeGroupBy}` : '';
	const countSql = safeGroupBy
		? `SELECT COUNT(*) AS total FROM (SELECT 1 FROM ${fromTarget}${whereSql}${groupSql}) AS _grp_count`
		: `SELECT COUNT(*) AS total FROM ${fromTarget}${whereSql}`;

	const execute = async (session: DbSession) => {
		const countOutcome = await runRawStatement(session, countSql, undefined, {
			queryId: req.queryId,
			database: req.database
		});
		const totalRaw = countOutcome.rows[0]?.total ?? countOutcome.rows[0]?.TOTAL ?? 0;
		const totalRows = Math.max(0, Number(totalRaw) || 0);
		const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
		return {
			totalRows,
			totalPages,
			durationMs: Date.now() - startedAt
		};
	};

	if (req.txSessionId) {
		const session = getActiveTxSession(req.txSessionId, req.connectionId, req.database);
		return execute(session);
	}
	return withDbConnection(workspace, req.connectionId, execute, req.database);
}

// ---------- 6. Structured Parameterized Row Mutations ----------

export interface ExplorerRowUpdate {
	pkValues: Record<string, unknown>;
	changes: Record<string, unknown>;
}

export interface ExplorerMutateRowsRequest {
	connectionId: string;
	database: string;
	tableName: string;
	txSessionId?: string | null;
	autoBeginTx?: boolean;
	updates?: ExplorerRowUpdate[];
	inserts?: Record<string, unknown>[];
	deletes?: Record<string, unknown>[];
}

export interface ExplorerMutateRowsResponse {
	statements: string[];
	affectedRows: number;
	durationMs: number;
	txSessionId: string | null;
	inTransaction: boolean;
}

export async function mutateExplorerRows(
	workspace: WorkspaceData,
	req: ExplorerMutateRowsRequest
): Promise<ExplorerMutateRowsResponse> {
	const startedAt = Date.now();
	const updates = req.updates ?? [];
	const inserts = req.inserts ?? [];
	const deletes = req.deletes ?? [];

	if (updates.length === 0 && inserts.length === 0 && deletes.length === 0) {
		return {
			statements: [],
			affectedRows: 0,
			durationMs: 0,
			txSessionId: req.txSessionId || null,
			inTransaction: Boolean(req.txSessionId)
		};
	}

	const connDef = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === req.connectionId
	);
	if (!connDef) {
		throw new Error(i18n.srv_db_conn_not_found({ id: req.connectionId }));
	}
	assertSqlDriverAvailable(connDef.engine);
	const dialect: SqlDialect = engineToDialect(connDef.engine);
	const schema = await fetchExplorerTableDetail(
		workspace,
		req.connectionId,
		req.database,
		req.tableName
	);
	const validCols = new Map(schema.columns.map((c) => [c.name, c]));
	const pkCols = schema.columns.filter((c) => c.primaryKey).map((c) => c.name);
	if ((updates.length > 0 || deletes.length > 0) && pkCols.length === 0) {
		throw new Error(i18n.srv_dbe_no_pk({ table: req.tableName }));
	}

	const qTable = quoteIdentifier(req.tableName, dialect);
	const placeholder = (index: number) => (dialect === 'pg' ? `$${index}` : '?');
	const logStatements: string[] = [];

	// Build parameterized statements upfront
	const prepared: Array<{ sql: string; values: unknown[]; previewSql: string }> = [];

	// 1. UPDATEs
	for (const upd of updates) {
		const changeEntries = Object.entries(upd.changes).filter(([col]) => validCols.has(col));
		if (changeEntries.length === 0) continue;

		const values: unknown[] = [];
		const setClauses: string[] = [];
		const setPreview: string[] = [];
		for (const [col, val] of changeEntries) {
			values.push(val === undefined ? null : val);
			const qCol = quoteIdentifier(col, dialect);
			setClauses.push(`${qCol} = ${placeholder(values.length)}`);
			setPreview.push(`${qCol} = ${formatSqlPreviewLiteral(val)}`);
		}

		const whereClauses: string[] = [];
		const wherePreview: string[] = [];
		for (const pk of pkCols) {
			if (!Object.prototype.hasOwnProperty.call(upd.pkValues, pk)) {
				throw new Error(i18n.srv_dbe_missing_pk_val({ pk }));
			}
			const pkVal = upd.pkValues[pk];
			values.push(pkVal);
			const qPk = quoteIdentifier(pk, dialect);
			whereClauses.push(`${qPk} = ${placeholder(values.length)}`);
			wherePreview.push(`${qPk} = ${formatSqlPreviewLiteral(pkVal)}`);
		}

		prepared.push({
			sql: `UPDATE ${qTable} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`,
			values,
			previewSql: `UPDATE ${qTable} SET ${setPreview.join(', ')} WHERE ${wherePreview.join(' AND ')};`
		});
	}

	// 2. INSERTs
	for (const row of inserts) {
		const entries = Object.entries(row).filter(([col, val]) => {
			const meta = validCols.get(col);
			if (!meta) return false;
			if (val === undefined) return false;
			// Skip auto-increment PK column when blank/null so DB generates it
			if (meta.autoIncrement && (val === null || val === '')) return false;
			return true;
		});
		if (entries.length === 0) {
			prepared.push({
				sql:
					dialect === 'pg'
						? `INSERT INTO ${qTable} DEFAULT VALUES`
						: `INSERT INTO ${qTable} () VALUES ()`,
				values: [],
				previewSql: `INSERT INTO ${qTable} DEFAULT VALUES;`
			});
			continue;
		}
		const values: unknown[] = [];
		const qCols: string[] = [];
		const placeholders: string[] = [];
		const previewVals: string[] = [];
		for (const [col, val] of entries) {
			values.push(val === undefined ? null : val);
			qCols.push(quoteIdentifier(col, dialect));
			placeholders.push(placeholder(values.length));
			previewVals.push(formatSqlPreviewLiteral(val));
		}
		prepared.push({
			sql: `INSERT INTO ${qTable} (${qCols.join(', ')}) VALUES (${placeholders.join(', ')})`,
			values,
			previewSql: `INSERT INTO ${qTable} (${qCols.join(', ')}) VALUES (${previewVals.join(', ')});`
		});
	}

	// 3. DELETEs
	for (const delPk of deletes) {
		const values: unknown[] = [];
		const whereClauses: string[] = [];
		const wherePreview: string[] = [];
		for (const pk of pkCols) {
			if (!Object.prototype.hasOwnProperty.call(delPk, pk)) {
				throw new Error(i18n.srv_dbe_missing_pk_del({ pk }));
			}
			const pkVal = delPk[pk];
			values.push(pkVal);
			const qPk = quoteIdentifier(pk, dialect);
			whereClauses.push(`${qPk} = ${placeholder(values.length)}`);
			wherePreview.push(`${qPk} = ${formatSqlPreviewLiteral(pkVal)}`);
		}
		prepared.push({
			sql: `DELETE FROM ${qTable} WHERE ${whereClauses.join(' AND ')}`,
			values,
			previewSql: `DELETE FROM ${qTable} WHERE ${wherePreview.join(' AND ')};`
		});
	}

	let activeTxId = req.txSessionId || null;
	if (!activeTxId && req.autoBeginTx) {
		const started = await beginTxSession(workspace, req.connectionId, req.database);
		activeTxId = started.txSessionId;
	}

	let totalAffected = 0;

	const runPrepared = async (session: DbSession, wrapAtomic: boolean) => {
		if (wrapAtomic) {
			if (session.driver.engine === 'postgres') {
				await (session.handle.client as pg.Client).query('BEGIN');
			} else if (session.driver.engine === 'mysql') {
				await (session.handle.client as MysqlConnection).beginTransaction();
			} else if (session.driver.engine === 'sqlite') {
				(session.handle.client as SqliteDbClient).exec('BEGIN');
			}
		}
		try {
			for (const stmt of prepared) {
				const out = await runRawStatement(session, stmt.sql, stmt.values, {
					database: req.database
				});
				totalAffected += out.affectedRows;
				logStatements.push(stmt.previewSql);
			}
			if (wrapAtomic) {
				if (session.driver.engine === 'postgres') {
					await (session.handle.client as pg.Client).query('COMMIT');
				} else if (session.driver.engine === 'mysql') {
					await (session.handle.client as MysqlConnection).commit();
				} else if (session.driver.engine === 'sqlite') {
					(session.handle.client as SqliteDbClient).exec('COMMIT');
				}
			}
		} catch (err) {
			if (wrapAtomic) {
				if (session.driver.engine === 'postgres') {
					await (session.handle.client as pg.Client).query('ROLLBACK').catch(() => {});
				} else if (session.driver.engine === 'mysql') {
					await (session.handle.client as MysqlConnection).rollback().catch(() => {});
				} else if (session.driver.engine === 'sqlite') {
					try {
						(session.handle.client as SqliteDbClient).exec('ROLLBACK');
					} catch {
						// ignore
					}
				}
			}
			throw err;
		}
	};

	if (activeTxId) {
		const session = getActiveTxSession(activeTxId, req.connectionId, req.database);
		await runPrepared(session, false);
	} else {
		await withDbConnection(workspace, req.connectionId, (s) => runPrepared(s, true), req.database);
	}

	return {
		statements: logStatements,
		affectedRows: totalAffected,
		durationMs: Date.now() - startedAt,
		txSessionId: activeTxId,
		inTransaction: Boolean(activeTxId)
	};
}
