import * as i18n from '$lib/paraglide/messages';
import type {
	DbColumnSchema,
	DbConstraintSchema,
	DbIndexSchema,
	DbMigrationTableSummary,
	DbTableSchema,
	SqlEngine,
	WorkspaceData
} from '$lib/types/workspace';
import { NO_LENGTH_COLUMN_TYPES } from '$lib/utils/sql-ddl';
import { assertSqlDriverAvailable } from '../drivers';
import { withDbConnection } from '../drivers/db-session';
import {
	engineToDialect as resolveEngineDialect,
	quoteIdentifier,
	splitQualifiedTable,
	type SqlDialect
} from '../drivers/sql-helpers';
import {
	getCachedDatabases,
	getCachedTableSchema,
	getCachedTables,
	invalidateConnectionSchemaCache,
	setCachedDatabases,
	setCachedTableSchema,
	setCachedTables
} from './schema-cache';

export function engineToDialect(engine: SqlEngine): SqlDialect {
	assertSqlDriverAvailable(engine);
	return resolveEngineDialect(engine);
}

export async function fetchDatabases(
	workspace: WorkspaceData,
	connectionId: string,
	options?: { refresh?: boolean }
): Promise<string[]> {
	const dataDir = workspace.settings.dataDir;
	if (options?.refresh) {
		await invalidateConnectionSchemaCache(connectionId, undefined, dataDir);
	} else {
		const cached = await getCachedDatabases(connectionId, dataDir);
		if (cached && cached.length > 0) return cached;
	}

	const dbs = await withDbConnection(workspace, connectionId, async (session) => {
		const primary = session.connection.database?.trim();
		if (session.driver.engine === 'sqlite') {
			const res = await session.driver.query<{ name?: string }>(
				session.handle,
				'PRAGMA database_list'
			);
			const list = res.rows.map((r) => String(r.name ?? '').trim()).filter(Boolean);
			return list.length > 0 ? Array.from(new Set(list)) : ['main'];
		}
		if (session.driver.engine === 'mysql') {
			const res = await session.driver.query<{ Database?: string; SCHEMA_NAME?: string }>(
				session.handle,
				`SELECT schema_name AS SCHEMA_NAME FROM information_schema.schemata
				 WHERE schema_name NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
				 ORDER BY schema_name`
			);
			const list = res.rows
				.map((r) => String(r.SCHEMA_NAME ?? r.Database ?? '').trim())
				.filter(Boolean);
			if (primary && !list.includes(primary)) list.unshift(primary);
			return Array.from(new Set(list));
		}

		const res = await session.driver.query<{ datname: string }>(
			session.handle,
			`SELECT datname FROM pg_database
			 WHERE datistemplate = false
			 ORDER BY datname`
		);
		const list = res.rows.map((r) => String(r.datname || '').trim()).filter(Boolean);
		if (primary && !list.includes(primary)) list.unshift(primary);
		return Array.from(new Set(list));
	});

	await setCachedDatabases(connectionId, dbs, dataDir);
	return dbs;
}

export async function fetchTables(
	workspace: WorkspaceData,
	connectionId: string,
	database: string,
	options?: { refresh?: boolean }
): Promise<DbMigrationTableSummary[]> {
	const dataDir = workspace.settings.dataDir;
	const targetDb = database.trim();
	if (options?.refresh) {
		await invalidateConnectionSchemaCache(connectionId, targetDb, dataDir);
	} else {
		const cached = await getCachedTables(connectionId, targetDb, dataDir);
		if (cached) return cached;
	}

	const tables = await withDbConnection(
		workspace,
		connectionId,
		async (session) => {
			if (session.driver.engine === 'sqlite') {
				const dbName = targetDb || 'main';
				const qDb = quoteIdentifier(dbName, 'sqlite');
				const res = await session.driver.query<{ name?: string }>(
					session.handle,
					`SELECT name FROM ${qDb}.sqlite_master
					 WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
					 ORDER BY name`
				);
				return res.rows
					.map((r) => {
						const name = String(r.name ?? '').trim();
						return {
							name,
							schema: dbName,
							fullName: name,
							engine: 'SQLite'
						};
					})
					.filter((t) => Boolean(t.name));
			}

			if (session.driver.engine === 'mysql') {
				const dbName = targetDb || session.connection.database;
				const res = await session.driver.query<{
					table_schema?: string;
					TABLE_SCHEMA?: string;
					table_name?: string;
					TABLE_NAME?: string;
					engine?: string;
					ENGINE?: string;
				}>(
					session.handle,
					`SELECT table_schema, table_name, engine
					 FROM information_schema.tables
					 WHERE table_type = 'BASE TABLE'
					   AND table_schema = :dbName
					 ORDER BY table_name`,
					{ dbName }
				);
				return res.rows
					.map((r) => {
						const name = String(r.table_name ?? r.TABLE_NAME ?? '').trim();
						const schema = String(r.table_schema ?? r.TABLE_SCHEMA ?? dbName).trim();
						const engine = r.engine ?? r.ENGINE;
						return {
							name,
							schema,
							...(engine ? { engine: String(engine) } : {})
						} satisfies DbMigrationTableSummary;
					})
					.filter((t) => Boolean(t.name));
			}

			const res = await session.driver.query<{
				table_schema: string;
				table_name: string;
			}>(
				session.handle,
				`SELECT table_schema, table_name
				 FROM information_schema.tables
				 WHERE table_type IN ('BASE TABLE', 'PARTITIONED TABLE')
				   AND table_schema NOT IN ('pg_catalog', 'information_schema')
				 ORDER BY CASE WHEN table_schema = 'public' THEN 0 ELSE 1 END, table_schema, table_name`
			);
			return res.rows.map((r) => ({
				name: r.table_schema === 'public' ? r.table_name : `${r.table_schema}.${r.table_name}`,
				schema: r.table_schema
			}));
		},
		targetDb
	);

	await setCachedTables(connectionId, targetDb, tables, dataDir);
	return tables;
}

function formatPgColumnLength(row: {
	data_type: string;
	character_maximum_length: number | null;
	numeric_precision: number | null;
	numeric_scale: number | null;
}): string | null {
	if (row.character_maximum_length !== null && row.character_maximum_length !== undefined) {
		return String(row.character_maximum_length);
	}
	if (
		/numeric|decimal/i.test(row.data_type) &&
		row.numeric_precision !== null &&
		row.numeric_precision !== undefined
	) {
		return row.numeric_scale !== null && row.numeric_scale !== undefined
			? `${row.numeric_precision},${row.numeric_scale}`
			: String(row.numeric_precision);
	}
	return null;
}

function formatMysqlColumnLength(row: {
	data_type: string;
	column_type: string;
	character_maximum_length: number | null;
	numeric_precision: number | null;
	numeric_scale: number | null;
}): string | null {
	if (NO_LENGTH_COLUMN_TYPES.has(row.data_type.toLowerCase())) {
		return null;
	}
	const parenMatch = row.column_type?.match(/\(([^)]+)\)/);
	if (parenMatch && /char|binary|decimal|numeric|float|double|enum|set/i.test(row.data_type)) {
		return parenMatch[1];
	}
	if (row.character_maximum_length !== null && row.character_maximum_length !== undefined) {
		return String(row.character_maximum_length);
	}
	if (
		/decimal|numeric/i.test(row.data_type) &&
		row.numeric_precision !== null &&
		row.numeric_precision !== undefined
	) {
		return row.numeric_scale !== null && row.numeric_scale !== undefined
			? `${row.numeric_precision},${row.numeric_scale}`
			: String(row.numeric_precision);
	}
	return null;
}

export async function fetchTableSchema(
	workspace: WorkspaceData,
	connectionId: string,
	database: string,
	tableName: string,
	options?: { refresh?: boolean }
): Promise<DbTableSchema> {
	const dataDir = workspace.settings.dataDir;
	const targetDb = database.trim();
	const trimmedTable = tableName.trim();
	if (!trimmedTable) {
		throw new Error(i18n.srv_introspect_table_req());
	}

	if (!options?.refresh) {
		const cached = await getCachedTableSchema(connectionId, targetDb, trimmedTable, dataDir);
		if (cached) return cached;
	}

	const schema = await withDbConnection(
		workspace,
		connectionId,
		async (session) => {
			if (session.driver.engine === 'sqlite') {
				const dbName = targetDb || 'main';
				const { table: rawTbl } = splitQualifiedTable(trimmedTable, dbName);
				const qDb = quoteIdentifier(dbName, 'sqlite');
				const qTbl = quoteIdentifier(rawTbl, 'sqlite');

				const colRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`PRAGMA ${qDb}.table_info(${qTbl})`
				);
				if (colRes.rows.length === 0) {
					throw new Error(i18n.srv_dbe_mysql_table_not_found({ table: trimmedTable, schema: dbName }));
				}

				const pkCols: string[] = [];
				const columns: DbColumnSchema[] = colRes.rows.map((r) => {
					const name = String(r.name ?? '');
					const rawType = String(r.type ?? 'TEXT').trim() || 'TEXT';
					const typeMatch = /^([A-Za-z0-9_ ]+?)(?:\(([^)]+)\))?$/.exec(rawType);
					const baseType = (typeMatch?.[1] || rawType).trim().toLowerCase();
					const lengthPart = typeMatch?.[2]?.trim() || null;
					const isPk = Number(r.pk ?? 0) > 0;
					if (isPk) pkCols.push(name);
					const nullable = Number(r.notnull ?? 0) === 0 && !isPk;
					const defaultVal =
						r.dflt_value === null || r.dflt_value === undefined ? null : String(r.dflt_value);
					return {
						name,
						dataType: baseType,
						length: NO_LENGTH_COLUMN_TYPES.has(baseType) ? null : lengthPart,
						nullable,
						defaultValue: defaultVal,
						isPrimaryKey: isPk
					};
				});

				const idxListRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`PRAGMA ${qDb}.index_list(${qTbl})`
				);
				const indexes: DbIndexSchema[] = [];
				for (const idxRow of idxListRes.rows) {
					const idxName = String(idxRow.name ?? '');
					if (!idxName) continue;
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
						name: idxName,
						columns: idxCols,
						unique,
						method: 'BTREE'
					});
				}

				const constraints: DbConstraintSchema[] = [];
				if (pkCols.length > 0) {
					constraints.push({
						name: `pk_${rawTbl}`,
						kind: 'PRIMARY KEY',
						definition: `PRIMARY KEY (${pkCols.join(', ')})`
					});
				}

				const fkRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`PRAGMA ${qDb}.foreign_key_list(${qTbl})`
				);
				const fkById = new Map<
					string,
					{ columns: string[]; refTable: string; refColumns: string[]; onUpdate?: string; onDelete?: string }
				>();
				for (const fkRow of fkRes.rows) {
					const fkId = String(fkRow.id ?? '0');
					const entry = fkById.get(fkId) ?? {
						columns: [],
						refTable: String(fkRow.table ?? ''),
						refColumns: [],
						onUpdate: fkRow.on_update ? String(fkRow.on_update) : undefined,
						onDelete: fkRow.on_delete ? String(fkRow.on_delete) : undefined
					};
					if (fkRow.from) entry.columns.push(String(fkRow.from));
					if (fkRow.to) entry.refColumns.push(String(fkRow.to));
					fkById.set(fkId, entry);
				}
				for (const [fkId, fk] of fkById) {
					const rules = [
						fk.onUpdate ? `ON UPDATE ${fk.onUpdate}` : '',
						fk.onDelete ? `ON DELETE ${fk.onDelete}` : ''
					]
						.filter(Boolean)
						.join(' ');
					constraints.push({
						name: `fk_${rawTbl}_${fkId}`,
						kind: 'FOREIGN KEY',
						definition: `FOREIGN KEY (${fk.columns.join(', ')}) REFERENCES ${fk.refTable} (${fk.refColumns.join(', ')})${rules ? ' ' + rules : ''}`
					});
				}

				return {
					table: rawTbl,
					columns,
					indexes,
					constraints
				};
			}

			if (session.driver.engine === 'mysql') {
				const dbName = targetDb || session.connection.database;
				const { schema: schemaPart, table: rawTbl } = splitQualifiedTable(trimmedTable, dbName);
				const targetSchema = schemaPart || dbName;

				const colRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT column_name, data_type, column_type, character_maximum_length,
					        numeric_precision, numeric_scale, is_nullable, column_default,
					        column_key, column_comment
					 FROM information_schema.columns
					 WHERE table_schema = :targetSchema AND table_name = :rawTbl
					 ORDER BY ordinal_position`,
					{ targetSchema, rawTbl }
				);

				if (colRes.rows.length === 0) {
					throw new Error(i18n.srv_dbe_mysql_table_not_found({ table: trimmedTable, schema: targetSchema }));
				}

				const pkCols = new Set<string>();
				const columns: DbColumnSchema[] = colRes.rows.map((r) => {
					const name = String(r.column_name ?? r.COLUMN_NAME ?? '');
					const dataType = String(r.data_type ?? r.DATA_TYPE ?? 'varchar').toLowerCase();
					const columnType = String(r.column_type ?? r.COLUMN_TYPE ?? '');
					const isPk = String(r.column_key ?? r.COLUMN_KEY ?? '').toUpperCase() === 'PRI';
					if (isPk) pkCols.add(name);
					const rawDef = r.column_default ?? r.COLUMN_DEFAULT;
					const comment = r.column_comment ?? r.COLUMN_COMMENT;
					return {
						name,
						dataType,
						length: formatMysqlColumnLength({
							data_type: dataType,
							column_type: columnType,
							character_maximum_length:
								r.character_maximum_length !== null && r.character_maximum_length !== undefined
									? Number(r.character_maximum_length)
									: r.CHARACTER_MAXIMUM_LENGTH !== null && r.CHARACTER_MAXIMUM_LENGTH !== undefined
										? Number(r.CHARACTER_MAXIMUM_LENGTH)
										: null,
							numeric_precision:
								r.numeric_precision !== null && r.numeric_precision !== undefined
									? Number(r.numeric_precision)
									: r.NUMERIC_PRECISION !== null && r.NUMERIC_PRECISION !== undefined
										? Number(r.NUMERIC_PRECISION)
										: null,
							numeric_scale:
								r.numeric_scale !== null && r.numeric_scale !== undefined
									? Number(r.numeric_scale)
									: r.NUMERIC_SCALE !== null && r.NUMERIC_SCALE !== undefined
										? Number(r.NUMERIC_SCALE)
										: null
						}),
						nullable: String(r.is_nullable ?? r.IS_NULLABLE ?? 'YES').toUpperCase() === 'YES',
						defaultValue: rawDef === null || rawDef === undefined ? null : String(rawDef),
						isPrimaryKey: isPk,
						...(comment ? { comment: String(comment) } : {})
					};
				});

				const statRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT index_name, non_unique, seq_in_index, column_name, index_type
					 FROM information_schema.statistics
					 WHERE table_schema = :targetSchema AND table_name = :rawTbl
					 ORDER BY index_name, seq_in_index`,
					{ targetSchema, rawTbl }
				);

				const idxMap = new Map<string, DbIndexSchema>();
				const pkOrdered: string[] = [];
				for (const row of statRes.rows) {
					const idxName = String(row.index_name ?? row.INDEX_NAME ?? '');
					const colName = String(row.column_name ?? row.COLUMN_NAME ?? '');
					const nonUnique = Number(row.non_unique ?? row.NON_UNIQUE ?? 1);
					const idxType = String(row.index_type ?? row.INDEX_TYPE ?? 'BTREE').toLowerCase();
					if (idxName === 'PRIMARY') {
						if (colName) pkOrdered.push(colName);
						continue;
					}
					const existing = idxMap.get(idxName);
					if (existing) {
						if (colName) existing.columns.push(colName);
					} else {
						idxMap.set(idxName, {
							name: idxName,
							columns: colName ? [colName] : [],
							unique: nonUnique === 0,
							method: idxType
						});
					}
				}

				const constraints: DbConstraintSchema[] = [];
				if (pkOrdered.length > 0 || pkCols.size > 0) {
					const finalPkCols = pkOrdered.length > 0 ? pkOrdered : Array.from(pkCols);
					constraints.push({
						name: `PRIMARY`,
						kind: 'PRIMARY KEY',
						definition: `PRIMARY KEY (${finalPkCols.join(', ')})`
					});
				}

				const conRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`SELECT tc.constraint_name, tc.constraint_type, kcu.column_name,
					        kcu.referenced_table_name, kcu.referenced_column_name
					 FROM information_schema.table_constraints tc
					 LEFT JOIN information_schema.key_column_usage kcu
					   ON tc.constraint_schema = kcu.constraint_schema
					  AND tc.table_name = kcu.table_name
					  AND tc.constraint_name = kcu.constraint_name
					 WHERE tc.table_schema = :targetSchema AND tc.table_name = :rawTbl
					   AND tc.constraint_type IN ('FOREIGN KEY', 'UNIQUE', 'CHECK')
					 ORDER BY tc.constraint_name, kcu.ordinal_position`,
					{ targetSchema, rawTbl }
				);

				const conGroups = new Map<
					string,
					{
						kind: DbConstraintSchema['kind'];
						cols: string[];
						refTable?: string;
						refCols: string[];
					}
				>();
				for (const row of conRes.rows) {
					const name = String(row.constraint_name ?? row.CONSTRAINT_NAME ?? '');
					const rawType = String(row.constraint_type ?? row.CONSTRAINT_TYPE ?? '').toUpperCase();
					const kind: DbConstraintSchema['kind'] =
						rawType === 'FOREIGN KEY'
							? 'FOREIGN KEY'
							: rawType === 'UNIQUE'
								? 'UNIQUE'
								: 'CHECK';
					const col = String(row.column_name ?? row.COLUMN_NAME ?? '');
					const refTbl = String(row.referenced_table_name ?? row.REFERENCED_TABLE_NAME ?? '');
					const refCol = String(row.referenced_column_name ?? row.REFERENCED_COLUMN_NAME ?? '');
					const entry = conGroups.get(name) ?? { kind, cols: [], refCols: [] };
					if (col) entry.cols.push(col);
					if (refTbl) entry.refTable = refTbl;
					if (refCol) entry.refCols.push(refCol);
					conGroups.set(name, entry);
				}

				for (const [name, g] of conGroups.entries()) {
					let definition = `${g.kind} (${g.cols.join(', ')})`;
					if (g.kind === 'FOREIGN KEY' && g.refTable) {
						definition = `FOREIGN KEY (${g.cols.join(', ')}) REFERENCES ${g.refTable} (${g.refCols.join(', ')})`;
					}
					constraints.push({ name, kind: g.kind, definition });
				}

				return {
					table: trimmedTable,
					columns,
					indexes: Array.from(idxMap.values()),
					constraints
				} satisfies DbTableSchema;
			}

			// PostgreSQL introspection
			const { schema: pgSchema, table: pgTable } = splitQualifiedTable(trimmedTable, 'public');
			const targetSchema = pgSchema || 'public';

			const colRes = await session.driver.query<{
				column_name: string;
				data_type: string;
				udt_name: string;
				character_maximum_length: number | null;
				numeric_precision: number | null;
				numeric_scale: number | null;
				is_nullable: string;
				column_default: string | null;
			}>(
				session.handle,
				`SELECT column_name, data_type, udt_name, character_maximum_length,
				        numeric_precision, numeric_scale, is_nullable, column_default
				 FROM information_schema.columns
				 WHERE table_schema = :targetSchema AND table_name = :pgTable
				 ORDER BY ordinal_position`,
				{ targetSchema, pgTable }
			);

			if (colRes.rows.length === 0) {
				throw new Error(i18n.srv_dbe_pg_table_not_found({ schema: targetSchema, table: pgTable }));
			}

			const idxRes = await session.driver.query<{
				index_name: string;
				is_primary: boolean;
				is_unique: boolean;
				method: string;
				columns: string[];
			}>(
				session.handle,
				`SELECT idx.relname AS index_name,
				        i.indisprimary AS is_primary,
				        i.indisunique AS is_unique,
				        am.amname AS method,
				        ARRAY(
				          SELECT a.attname
				          FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
				          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
				          ORDER BY k.ord
				        ) AS columns
				 FROM pg_class t
				 JOIN pg_namespace n ON n.oid = t.relnamespace
				 JOIN pg_index i ON i.indrelid = t.oid
				 JOIN pg_class idx ON idx.oid = i.indexrelid
				 JOIN pg_am am ON am.oid = idx.relam
				 WHERE n.nspname = :targetSchema AND t.relname = :pgTable
				 ORDER BY i.indisprimary DESC, idx.relname`,
				{ targetSchema, pgTable }
			);

			const pkCols = new Set<string>();
			const indexes: DbIndexSchema[] = [];
			for (const row of idxRes.rows) {
				const cols = Array.isArray(row.columns) ? row.columns.map(String) : [];
				if (row.is_primary) {
					cols.forEach((c) => pkCols.add(c));
					continue;
				}
				indexes.push({
					name: row.index_name,
					columns: cols,
					unique: Boolean(row.is_unique),
					method: row.method || 'btree'
				});
			}

			const columns: DbColumnSchema[] = colRes.rows.map((r) => {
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
				return {
					name: r.column_name,
					dataType: normType,
					length: formatPgColumnLength(r),
					nullable: r.is_nullable === 'YES',
					defaultValue: r.column_default,
					isPrimaryKey: pkCols.has(r.column_name)
				};
			});

			const conRes = await session.driver.query<{
				name: string;
				contype: string;
				definition: string;
			}>(
				session.handle,
				`SELECT c.conname AS name,
				        c.contype AS contype,
				        pg_get_constraintdef(c.oid, true) AS definition
				 FROM pg_constraint c
				 JOIN pg_class t ON t.oid = c.conrelid
				 JOIN pg_namespace n ON n.oid = t.relnamespace
				 WHERE n.nspname = :targetSchema AND t.relname = :pgTable
				   AND c.contype IN ('p', 'u', 'f', 'c')
				 ORDER BY CASE c.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'f' THEN 2 ELSE 3 END, c.conname`,
				{ targetSchema, pgTable }
			);

			const constraints: DbConstraintSchema[] = conRes.rows.map((r) => ({
				name: r.name,
				kind:
					r.contype === 'p'
						? 'PRIMARY KEY'
						: r.contype === 'u'
							? 'UNIQUE'
							: r.contype === 'f'
								? 'FOREIGN KEY'
								: 'CHECK',
				definition: r.definition
			}));

			return {
				table: trimmedTable,
				columns,
				indexes,
				constraints
			} satisfies DbTableSchema;
		},
		targetDb
	);

	await setCachedTableSchema(connectionId, targetDb, trimmedTable, schema, dataDir);
	return schema;
}

// ---------- Schema Diffing & DDL Generation ----------
export { buildMigrationSqlScript, compareTableSchemas } from '$lib/utils/sql-ddl';
