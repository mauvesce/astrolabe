import type { DbExplorerColumn, DbExplorerTable } from '$lib/types/db-explorer';
import type {
	DbColumnSchema,
	DbSchemaDiffItem,
	DbTableSchema,
	SqlEngine
} from '$lib/types/workspace';
import {
	escapeEngineString,
	getSqlEngineProfile,
	quoteEngineIdentifier
} from '$lib/utils/sql-engines';

export const NO_LENGTH_COLUMN_TYPES = new Set([
	'tinytext',
	'text',
	'mediumtext',
	'longtext',
	'tinyblob',
	'blob',
	'mediumblob',
	'longblob',
	'json',
	'jsonb',
	'bytea',
	'uuid',
	'date',
	'boolean',
	'bool',
	'xml'
]);

const STRING_LIKE_TYPE_FAMILIES = new Set([
	'char',
	'character',
	'bpchar',
	'varchar',
	'character varying',
	'text',
	'tinytext',
	'mediumtext',
	'longtext',
	'enum',
	'set',
	'uuid',
	'json',
	'jsonb',
	'citext',
	'xml'
]);

const SQL_DEFAULT_KEYWORDS = new Set([
	'NULL',
	'TRUE',
	'FALSE',
	'CURRENT_TIMESTAMP',
	'CURRENT_DATE',
	'CURRENT_TIME',
	'LOCALTIME',
	'LOCALTIMESTAMP',
	'CURRENT_USER',
	'SESSION_USER',
	'USER',
	'UTC_TIMESTAMP',
	'UTC_DATE',
	'UTC_TIME'
]);

export function escapeSqlString(val: string, engine: SqlEngine = 'postgres'): string {
	return escapeEngineString(val, engine);
}

export function quoteSqlStringLiteral(val: string, engine: SqlEngine = 'postgres'): string {
	return `'${escapeSqlString(val, engine)}'`;
}

export function quoteSqlIdentifier(id: string, engine: SqlEngine = 'postgres'): string {
	return quoteEngineIdentifier(id, engine);
}

export function makeIdentifierQuoter(engine: SqlEngine): (id: string) => string {
	return (id: string) => quoteSqlIdentifier(id, engine);
}

export function formatTableIdentifier(
	tableName: string,
	schema: string | undefined,
	engine: SqlEngine
): string {
	const q = makeIdentifierQuoter(engine);
	const profile = getSqlEngineProfile(engine);
	const trimmedName = tableName.trim();
	const trimmedSchema = schema?.trim() || '';
	if (!profile.capabilities.supportsSchemaNamespace) {
		const bare = trimmedName.includes('.')
			? trimmedName.split('.').pop() || trimmedName
			: trimmedName;
		return q(bare);
	}
	if (trimmedName.includes('.')) {
		return trimmedName
			.split('.')
			.map((p) => p.trim())
			.filter(Boolean)
			.map(q)
			.join('.');
	}
	return trimmedSchema ? `${q(trimmedSchema)}.${q(trimmedName)}` : q(trimmedName);
}

export function formatSqlLiteral(val: unknown): string {
	if (val === null || val === undefined) return 'NULL';
	if (typeof val === 'boolean') return String(val);
	if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
	if (val instanceof Date) {
		return Number.isNaN(val.getTime()) ? 'NULL' : `'${val.toISOString()}'`;
	}
	if (typeof val === 'object') {
		return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
	}
	return `'${String(val).replace(/'/g, "''")}'`;
}

export function normalizeSqlTypeFamily(dataType: string): string {
	const t = dataType.toLowerCase().trim();
	if (t === 'character varying' || t === 'varchar') return 'varchar';
	if (t === 'character' || t === 'char' || t === 'bpchar') return 'char';
	if (t === 'int8' || t === 'bigint') return 'bigint';
	if (t === 'int4' || t === 'integer' || t === 'int') return 'int';
	if (t === 'int2' || t === 'smallint') return 'smallint';
	if (t === 'bool' || t === 'boolean') return 'boolean';
	if (t === 'numeric' || t === 'decimal') return 'decimal';
	if (t === 'float8' || t === 'double precision' || t === 'double') return 'double';
	if (t === 'float4' || t === 'real' || t === 'float') return 'float';
	if (t === 'jsonb' || t === 'json') return 'json';
	if (t.startsWith('timestamp') || t === 'datetime') return 'timestamp';
	return t;
}

export function formatColumnTypeSpec(col: { type: string; length?: string | null }): string {
	const norm = col.type.toLowerCase().trim();
	if (NO_LENGTH_COLUMN_TYPES.has(norm)) {
		return col.type.toUpperCase();
	}
	const trimmedLen = col.length?.trim();
	return trimmedLen ? `${col.type.toUpperCase()}(${trimmedLen})` : col.type.toUpperCase();
}

export function formatColumnTypeForEngine(
	col: { dataType: string; length?: string | null },
	engine: SqlEngine
): string {
	const family = normalizeSqlTypeFamily(col.dataType);
	const trimmedLen = col.length?.trim() || '';
	const len = trimmedLen && !NO_LENGTH_COLUMN_TYPES.has(family) ? `(${trimmedLen})` : '';

	if (engine === 'mysql') {
		switch (family) {
			case 'varchar':
				return `VARCHAR(${trimmedLen || '255'})`;
			case 'char':
				return `CHAR(${trimmedLen || '1'})`;
			case 'bigint':
				return 'BIGINT';
			case 'int':
				return 'INT';
			case 'smallint':
				return 'SMALLINT';
			case 'boolean':
				return 'TINYINT(1)';
			case 'decimal':
				return `DECIMAL(${trimmedLen || '12,2'})`;
			case 'json':
				return 'JSON';
			case 'timestamp':
				return 'TIMESTAMP';
			case 'tinytext':
				return 'TINYTEXT';
			case 'text':
				return 'TEXT';
			case 'mediumtext':
				return 'MEDIUMTEXT';
			case 'longtext':
				return 'LONGTEXT';
			case 'tinyblob':
				return 'TINYBLOB';
			case 'blob':
				return 'BLOB';
			case 'mediumblob':
				return 'MEDIUMBLOB';
			case 'longblob':
				return 'LONGBLOB';
			default:
				return `${col.dataType.toUpperCase()}${len}`;
		}
	}

	switch (family) {
		case 'varchar':
			return trimmedLen ? `VARCHAR(${trimmedLen})` : 'VARCHAR';
		case 'char':
			return trimmedLen ? `CHAR(${trimmedLen})` : 'CHAR(1)';
		case 'bigint':
			return 'BIGINT';
		case 'int':
			return 'INTEGER';
		case 'smallint':
			return 'SMALLINT';
		case 'boolean':
			return 'BOOLEAN';
		case 'decimal':
			return `NUMERIC(${trimmedLen || '12,2'})`;
		case 'json':
			return 'JSONB';
		case 'timestamp':
			return 'TIMESTAMP';
		case 'tinytext':
		case 'text':
		case 'mediumtext':
		case 'longtext':
			return 'TEXT';
		case 'tinyblob':
		case 'blob':
		case 'mediumblob':
		case 'longblob':
			return 'BYTEA';
		default:
			return `${col.dataType.toUpperCase()}${len}`;
	}
}

export function formatSqlDefaultValue(
	col: { dataType: string; defaultValue?: string | null; autoIncrement?: boolean },
	engine: SqlEngine,
	options?: { skipNextvalAlways?: boolean }
): string | null {
	if (col.defaultValue === null || col.defaultValue === undefined) return null;

	const raw = col.defaultValue;
	const trimmed = raw.trim();

	if (/nextval\(/i.test(trimmed) && (options?.skipNextvalAlways || col.autoIncrement)) {
		return null;
	}

	if (raw === '') return "''";

	// Already a single-quoted SQL literal, optionally with a PostgreSQL ::type cast
	const quotedMatch = trimmed.match(/^('(?:''|\\.|[^'\\])*')(?:::[a-zA-Z0-9_.\s"[\]]+)?$/);
	if (quotedMatch) {
		return engine === 'mysql' ? quotedMatch[1] : trimmed;
	}

	// Bit or hex literal (e.g. b'0', B'1', X'1a')
	if (/^[bBxX]'[0-9a-fA-F]*'$/.test(trimmed)) {
		return trimmed;
	}

	// Parenthesized SQL expression (e.g. MySQL 8 DEFAULT (uuid()))
	if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
		return trimmed;
	}

	const uncast =
		engine === 'mysql'
			? trimmed.replace(/::[a-zA-Z0-9_.\s"[\]]+$/, '').trim()
			: trimmed;

	const upper = uncast.toUpperCase();
	const family = normalizeSqlTypeFamily(col.dataType);

	if (upper === 'NULL') return 'NULL';

	// Function call expression (e.g. CURRENT_TIMESTAMP(), NOW(), UUID(), gen_random_uuid())
	if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*\([^)]*\)$/.test(uncast)) {
		return uncast;
	}

	if (engine === 'postgres' && family === 'boolean') {
		if (uncast === '0') return 'FALSE';
		if (uncast === '1') return 'TRUE';
	}

	if (STRING_LIKE_TYPE_FAMILIES.has(family) || STRING_LIKE_TYPE_FAMILIES.has(col.dataType.toLowerCase().trim())) {
		return quoteSqlStringLiteral(raw, engine);
	}

	if (SQL_DEFAULT_KEYWORDS.has(upper)) {
		return uncast;
	}

	if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(uncast)) {
		return uncast;
	}

	return quoteSqlStringLiteral(raw, engine);
}

export function normalizeDefaultValue(val: string | null): string {
	if (!val) return '';
	return val
		.trim()
		.replace(/::[a-zA-Z0-9_ ]+$/g, '')
		.replace(/\s+/g, ' ')
		.toUpperCase();
}

// ---------- DbExplorer Table / Alter / Database DDL Generators ----------

function getIndexColumnSpecs(
	idx: DbExplorerTable['indexes'][number]
): Array<{ name: string; order: 'NONE' | 'ASC' | 'DESC' }> {
	if (idx.columnSpecs && idx.columnSpecs.length > 0) {
		return idx.columnSpecs.filter((s) => Boolean(s?.name?.trim()));
	}
	return (idx.columns ?? [])
		.filter((c) => Boolean(c?.trim()))
		.map((name) => ({ name, order: 'NONE' as const }));
}

function formatIndexColumnsSql(
	idx: DbExplorerTable['indexes'][number],
	q: (id: string) => string
): string {
	return getIndexColumnSpecs(idx)
		.map((s) => (s.order && s.order !== 'NONE' ? `${q(s.name)} ${s.order}` : q(s.name)))
		.join(', ');
}

function isPrimaryIndex(idx: DbExplorerTable['indexes'][number]): boolean {
	if (idx.isPrimary !== undefined) return Boolean(idx.isPrimary);
	return idx.name === 'PRIMARY' || idx.name.endsWith('_pkey');
}

function getEffectivePrimaryKey(
	table: DbExplorerTable,
	engine: SqlEngine
): { name: string; columns: string[] } {
	const pkIdx = table.indexes.find((i) => isPrimaryIndex(i));
	if (pkIdx) {
		const cols = getIndexColumnSpecs(pkIdx).map((s) => s.name);
		if (cols.length > 0) {
			return {
				name: pkIdx.name || (engine === 'mysql' ? 'PRIMARY' : `${table.name}_pkey`),
				columns: cols
			};
		}
	}
	const pkCols = table.columns.filter((c) => c.primaryKey).map((c) => c.name);
	return {
		name: engine === 'mysql' ? 'PRIMARY' : `${table.name}_pkey`,
		columns: pkCols
	};
}

function resolveFkSpec(
	con: DbExplorerTable['constraints'][number],
	currentDatabase?: string
): {
	columns: string[];
	refDatabase?: string;
	refTable: string;
	refColumns: string[];
} | null {
	const mappings = (con.fkMappings ?? []).filter((m) => m.column && m.refTable && m.refColumn);
	if (mappings.length > 0) {
		const firstDb = mappings[0].refDatabase || con.refDatabase || currentDatabase;
		const firstTable = mappings[0].refTable;
		return {
			columns: mappings.map((m) => m.column),
			refDatabase: firstDb,
			refTable: firstTable,
			refColumns: mappings.map((m) => m.refColumn)
		};
	}
	if (con.refTable && con.columns.length > 0) {
		return {
			columns: con.columns,
			refDatabase: con.refDatabase || currentDatabase,
			refTable: con.refTable,
			refColumns: con.refColumns && con.refColumns.length > 0 ? con.refColumns : ['id']
		};
	}
	return null;
}

function formatMysqlColumnDefinition(c: DbExplorerColumn, q: (id: string) => string): string {
	const parts = [`${q(c.name)} ${formatColumnTypeSpec(c)}`];
	parts.push(c.nullable ? 'NULL' : 'NOT NULL');
	if (c.autoIncrement) parts.push('AUTO_INCREMENT');
	const formattedDef = formatSqlDefaultValue(
		{ dataType: c.type, defaultValue: c.defaultValue, autoIncrement: c.autoIncrement },
		'mysql'
	);
	if (formattedDef !== null) parts.push(`DEFAULT ${formattedDef}`);
	if (c.comment) parts.push(`COMMENT '${escapeSqlString(c.comment, 'mysql')}'`);
	return parts.join(' ');
}

function buildConstraintClause(
	con: DbExplorerTable['constraints'][number],
	q: (id: string) => string,
	currentDatabase?: string
): string | null {
	if (con.kind === 'PRIMARY KEY') return null;
	if (con.kind === 'UNIQUE') {
		const cols = con.columns.filter((c) => Boolean(c?.trim()));
		if (!cols.length) return null;
		return `CONSTRAINT ${q(con.name)} UNIQUE (${cols.map(q).join(', ')})`;
	}
	if (con.kind === 'FOREIGN KEY') {
		const fk = resolveFkSpec(con, currentDatabase);
		if (!fk) return null;
		const refTarget =
			fk.refDatabase && currentDatabase && fk.refDatabase !== currentDatabase
				? `${q(fk.refDatabase)}.${q(fk.refTable)}`
				: q(fk.refTable);
		const del = con.onDelete ? ` ON DELETE ${con.onDelete}` : '';
		const upd = con.onUpdate ? ` ON UPDATE ${con.onUpdate}` : '';
		return `CONSTRAINT ${q(con.name)} FOREIGN KEY (${fk.columns.map(q).join(', ')}) REFERENCES ${refTarget} (${fk.refColumns.map(q).join(', ')})${del}${upd}`;
	}
	if (con.kind === 'CHECK' && con.checkExpression?.trim()) {
		return `CONSTRAINT ${q(con.name)} CHECK (${con.checkExpression.trim()})`;
	}
	return null;
}

function buildCreateIndexSql(
	idx: DbExplorerTable['indexes'][number],
	tableIdent: string,
	engine: SqlEngine,
	q: (id: string) => string,
	concurrent = false
): string | null {
	const colSql = formatIndexColumnsSql(idx, q);
	if (!colSql) return null;
	const uniq = idx.unique ? 'UNIQUE ' : '';
	const conc = concurrent && engine === 'postgres' ? 'CONCURRENTLY ' : '';
	if (engine === 'mysql') {
		const fulltext = idx.type === 'FULLTEXT' ? 'FULLTEXT ' : '';
		const using = idx.type !== 'BTREE' && idx.type !== 'FULLTEXT' ? ` USING ${idx.type}` : '';
		return `CREATE ${fulltext}${uniq}INDEX ${q(idx.name)} ON ${tableIdent} (${colSql})${using};`;
	}
	const using = engine === 'postgres' && idx.type !== 'BTREE' ? ` USING ${idx.type}` : '';
	return `CREATE ${uniq}INDEX ${conc}${q(idx.name)} ON ${tableIdent}${using} (${colSql});`;
}

export function generateTableDdl(
	table: DbExplorerTable,
	engine: SqlEngine = 'postgres',
	currentDatabase?: string
): string {
	const q = makeIdentifierQuoter(engine);
	const lines: string[] = [];

	const pk = getEffectivePrimaryKey(table, engine);
	const sqliteInlinePkCol =
		engine === 'sqlite' && pk.columns.length === 1
			? table.columns.find(
					(c) => c.name.toLowerCase() === pk.columns[0].toLowerCase() && c.autoIncrement
				)?.name ?? null
			: null;

	for (const c of table.columns) {
		const isSqliteInlineAutoPk =
			sqliteInlinePkCol !== null && c.name.toLowerCase() === sqliteInlinePkCol.toLowerCase();
		const typeSpec = isSqliteInlineAutoPk ? 'INTEGER' : formatColumnTypeSpec(c);
		const parts = [`  ${q(c.name)} ${typeSpec}`];
		if (isSqliteInlineAutoPk) {
			parts.push('PRIMARY KEY AUTOINCREMENT');
		} else {
			if (!c.nullable) parts.push('NOT NULL');
			if (c.autoIncrement) {
				parts.push(
					engine === 'mysql'
						? 'AUTO_INCREMENT'
						: engine === 'mssql'
							? 'IDENTITY(1,1)'
							: engine === 'sqlite'
								? 'AUTOINCREMENT'
								: 'GENERATED BY DEFAULT AS IDENTITY'
				);
			}
		}
		const formattedDef = formatSqlDefaultValue(
			{ dataType: c.type, defaultValue: c.defaultValue, autoIncrement: c.autoIncrement },
			engine
		);
		if (formattedDef !== null) {
			parts.push(`DEFAULT ${formattedDef}`);
		}
		if (engine === 'mysql' && c.comment) {
			parts.push(`COMMENT '${escapeSqlString(c.comment, 'mysql')}'`);
		}
		lines.push(parts.join(' '));
	}

	if (pk.columns.length > 0 && !sqliteInlinePkCol) {
		if (engine === 'mysql') {
			lines.push(`  PRIMARY KEY (${pk.columns.map(q).join(', ')})`);
		} else {
			lines.push(`  CONSTRAINT ${q(pk.name)} PRIMARY KEY (${pk.columns.map(q).join(', ')})`);
		}
	}

	for (const con of table.constraints) {
		const clause = buildConstraintClause(con, q, currentDatabase);
		if (clause) lines.push(`  ${clause}`);
	}

	const tableProps = table.properties ?? {};
	const tableIdent = formatTableIdentifier(table.name, table.schema, engine);
	let ddl = `CREATE TABLE ${tableIdent} (\n${lines.join(',\n')}\n)`;
	if (engine === 'mysql') {
		const props: string[] = [];
		if (tableProps.engine) props.push(`ENGINE=${tableProps.engine}`);
		if (tableProps.charset) props.push(`DEFAULT CHARSET=${tableProps.charset}`);
		if (tableProps.collation) props.push(`COLLATE=${tableProps.collation}`);
		if (tableProps.comment) props.push(`COMMENT='${escapeSqlString(tableProps.comment, 'mysql')}'`);
		if (props.length) ddl += ` ${props.join(' ')}`;
	} else if (engine === 'postgres' && tableProps.tablespace && tableProps.tablespace !== 'pg_default') {
		ddl += ` TABLESPACE ${q(tableProps.tablespace)}`;
	}
	ddl += ';';

	const idxSql = table.indexes
		.filter((idx) => !isPrimaryIndex(idx))
		.map((idx) => buildCreateIndexSql(idx, tableIdent, engine, q, false))
		.filter((s): s is string => Boolean(s));

	const commentSql: string[] = [];
	if (engine === 'postgres') {
		if (tableProps.comment) {
			commentSql.push(`COMMENT ON TABLE ${tableIdent} IS '${escapeSqlString(tableProps.comment)}';`);
		}
		for (const c of table.columns) {
			if (c.comment) {
				commentSql.push(`COMMENT ON COLUMN ${tableIdent}.${q(c.name)} IS '${escapeSqlString(c.comment)}';`);
			}
		}
	}

	return [ddl, ...idxSql, ...commentSql].join('\n\n');
}

export function generateAlterTableDdl(
	original: DbExplorerTable,
	draft: DbExplorerTable,
	engine: SqlEngine = 'postgres',
	currentDatabase?: string
): { sql: string; hasDestructive: boolean } {
	const q = makeIdentifierQuoter(engine);
	const origSchema = original.schema?.trim() || '';
	const draftSchema = draft.schema?.trim() || '';
	const origIdent = formatTableIdentifier(original.name, origSchema, engine);
	const renamedInOrigSchema = formatTableIdentifier(draft.name, origSchema, engine);
	const tableIdent = formatTableIdentifier(draft.name, draftSchema, engine);
	const formatIndexIdent = (idxName: string) =>
		draftSchema && engine === 'postgres' ? `${q(draftSchema)}.${q(idxName)}` : q(idxName);
	const stmts: string[] = [];
	let hasDestructive = false;

	// 1. Table rename & schema move
	if (original.name !== draft.name) {
		if (engine === 'mssql') {
			stmts.push(`EXEC sp_rename '${escapeSqlString(original.name)}', '${escapeSqlString(draft.name)}';`);
		} else {
			stmts.push(`ALTER TABLE ${origIdent} RENAME TO ${q(draft.name)};`);
		}
	}
	if (engine !== 'mysql' && origSchema !== draftSchema && draftSchema) {
		if (engine === 'mssql') {
			stmts.push(`ALTER SCHEMA ${q(draftSchema)} TRANSFER ${renamedInOrigSchema};`);
		} else {
			stmts.push(`ALTER TABLE ${renamedInOrigSchema} SET SCHEMA ${q(draftSchema)};`);
		}
	}

	// 2. Column diffs
	const origCols = new Map(original.columns.map((c) => [c.id, c]));
	const draftCols = new Map(draft.columns.map((c) => [c.id, c]));

	for (const c of draft.columns) {
		const prev = origCols.get(c.id);
		const typeSpec = formatColumnTypeSpec(c);
		if (!prev) {
			if (engine === 'mysql') {
				stmts.push(`ALTER TABLE ${tableIdent} ADD COLUMN ${formatMysqlColumnDefinition(c, q)};`);
			} else {
				const nullPart = c.nullable ? '' : ' NOT NULL';
				const autoPart = c.autoIncrement
					? engine === 'mssql'
						? ' IDENTITY(1,1)'
						: ' GENERATED BY DEFAULT AS IDENTITY'
					: '';
				const formattedDef = formatSqlDefaultValue(
					{ dataType: c.type, defaultValue: c.defaultValue, autoIncrement: c.autoIncrement },
					engine
				);
				const defPart = formattedDef !== null ? ` DEFAULT ${formattedDef}` : '';
				stmts.push(`ALTER TABLE ${tableIdent} ADD COLUMN ${q(c.name)} ${typeSpec}${nullPart}${autoPart}${defPart};`);
				if (engine === 'postgres' && c.comment?.trim()) {
					stmts.push(`COMMENT ON COLUMN ${tableIdent}.${q(c.name)} IS '${escapeSqlString(c.comment.trim())}';`);
				}
			}
		} else {
			if (prev.name !== c.name) {
				if (engine === 'mssql') {
					stmts.push(`EXEC sp_rename '${escapeSqlString(`${draft.name}.${prev.name}`)}', '${escapeSqlString(c.name)}', 'COLUMN';`);
				} else {
					stmts.push(`ALTER TABLE ${tableIdent} RENAME COLUMN ${q(prev.name)} TO ${q(c.name)};`);
				}
			}

			const typeChanged = prev.type !== c.type || (prev.length ?? '') !== (c.length ?? '');
			const nullChanged = prev.nullable !== c.nullable;
			const defaultChanged = (prev.defaultValue ?? null) !== (c.defaultValue ?? null);
			const autoChanged = prev.autoIncrement !== c.autoIncrement;
			const commentChanged = (prev.comment ?? '') !== (c.comment ?? '');

			if (typeChanged) hasDestructive = true;

			if (engine === 'mysql') {
				if (typeChanged || nullChanged || defaultChanged || autoChanged || commentChanged) {
					stmts.push(`ALTER TABLE ${tableIdent} MODIFY COLUMN ${formatMysqlColumnDefinition(c, q)};`);
				}
			} else {
				if (typeChanged) {
					stmts.push(
						engine === 'mssql'
							? `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} ${typeSpec} ${c.nullable ? 'NULL' : 'NOT NULL'};`
							: `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} TYPE ${typeSpec};`
					);
				}
				if (nullChanged && !(engine === 'mssql' && typeChanged)) {
					stmts.push(
						engine === 'mssql'
							? `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} ${typeSpec} ${c.nullable ? 'NULL' : 'NOT NULL'};`
							: `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} ${c.nullable ? 'DROP NOT NULL' : 'SET NOT NULL'};`
					);
				}
				if (defaultChanged) {
					const formattedDef = formatSqlDefaultValue(
						{ dataType: c.type, defaultValue: c.defaultValue, autoIncrement: c.autoIncrement },
						engine
					);
					stmts.push(
						formattedDef !== null
							? `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} SET DEFAULT ${formattedDef};`
							: `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} DROP DEFAULT;`
					);
				}
				if (autoChanged) {
					if (engine === 'postgres') {
						stmts.push(
							c.autoIncrement
								? `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} ADD GENERATED BY DEFAULT AS IDENTITY;`
								: `ALTER TABLE ${tableIdent} ALTER COLUMN ${q(c.name)} DROP IDENTITY IF EXISTS;`
						);
					} else {
						stmts.push(
							`-- Note: Toggling IDENTITY on ${q(c.name)} in SQL Server requires rebuilding the column.`
						);
					}
				}
				if (commentChanged) {
					if (engine === 'postgres') {
						stmts.push(
							c.comment?.trim()
								? `COMMENT ON COLUMN ${tableIdent}.${q(c.name)} IS '${escapeSqlString(c.comment.trim())}';`
								: `COMMENT ON COLUMN ${tableIdent}.${q(c.name)} IS NULL;`
						);
					} else {
						stmts.push(
							`-- Column comment updated on ${q(c.name)}: '${escapeSqlString(c.comment?.trim() || '')}'`
						);
					}
				}
			}
		}
	}

	for (const prev of original.columns) {
		if (!draftCols.has(prev.id)) {
			hasDestructive = true;
			stmts.push(`ALTER TABLE ${tableIdent} DROP COLUMN ${q(prev.name)};`);
		}
	}

	// Column reorder detection
	const commonOrigOrder = original.columns.filter((c) => draftCols.has(c.id)).map((c) => c.id);
	const commonDraftOrder = draft.columns.filter((c) => origCols.has(c.id)).map((c) => c.id);
	if (
		commonOrigOrder.length > 1 &&
		commonOrigOrder.some((id, idx) => commonDraftOrder[idx] !== id)
	) {
		if (engine === 'mysql') {
			for (let i = 0; i < draft.columns.length; i++) {
				const cur = draft.columns[i];
				if (!origCols.has(cur.id)) continue;
				const prevPos = commonOrigOrder.indexOf(cur.id);
				const nextPos = commonDraftOrder.indexOf(cur.id);
				if (prevPos !== nextPos) {
					const posClause = i === 0 ? 'FIRST' : `AFTER ${q(draft.columns[i - 1].name)}`;
					stmts.push(
						`ALTER TABLE ${tableIdent} MODIFY COLUMN ${formatMysqlColumnDefinition(cur, q)} ${posClause};`
					);
				}
			}
		} else {
			stmts.push(
				`-- Column display order updated: (${draft.columns.map((c) => q(c.name)).join(', ')}). Note: ${engine === 'postgres' ? 'PostgreSQL' : 'SQL Server'} requires table rebuild to change physical column order.`
			);
		}
	}

	// 3. Primary key & non-PK indexes
	const origPk = getEffectivePrimaryKey(original, engine);
	const draftPk = getEffectivePrimaryKey(draft, engine);
	const pkChanged =
		origPk.name !== draftPk.name ||
		origPk.columns.join('\u0000') !== draftPk.columns.join('\u0000');

	const origNonPkIdx = original.indexes.filter((i) => !isPrimaryIndex(i));
	const draftNonPkIdx = draft.indexes.filter((i) => !isPrimaryIndex(i));
	const origIdxMap = new Map(origNonPkIdx.map((i) => [i.id, i]));
	const draftIdxMap = new Map(draftNonPkIdx.map((i) => [i.id, i]));

	const indexSig = (idx: DbExplorerTable['indexes'][number]) =>
		JSON.stringify({
			type: idx.type,
			unique: idx.unique,
			specs: getIndexColumnSpecs(idx)
		});

	if (pkChanged && origPk.columns.length > 0) {
		hasDestructive = true;
		stmts.push(
			engine === 'mysql'
				? `ALTER TABLE ${tableIdent} DROP PRIMARY KEY;`
				: `ALTER TABLE ${tableIdent} DROP CONSTRAINT ${q(origPk.name)};`
		);
	}

	for (const prev of origNonPkIdx) {
		if (!draftIdxMap.has(prev.id)) {
			stmts.push(
				engine === 'mysql'
					? `ALTER TABLE ${tableIdent} DROP INDEX ${q(prev.name)};`
					: `DROP INDEX IF EXISTS ${formatIndexIdent(prev.name)};`
			);
		}
	}

	if (pkChanged && draftPk.columns.length > 0) {
		stmts.push(
			engine === 'mysql'
				? `ALTER TABLE ${tableIdent} ADD PRIMARY KEY (${draftPk.columns.map(q).join(', ')});`
				: `ALTER TABLE ${tableIdent} ADD CONSTRAINT ${q(draftPk.name)} PRIMARY KEY (${draftPk.columns.map(q).join(', ')});`
		);
	}

	for (const idx of draftNonPkIdx) {
		const prev = origIdxMap.get(idx.id);
		if (!prev) {
			const createSql = buildCreateIndexSql(idx, tableIdent, engine, q, false);
			if (createSql) stmts.push(createSql);
		} else {
			const sigChanged = indexSig(prev) !== indexSig(idx);
			const nameChanged = prev.name !== idx.name;
			if (sigChanged) {
				stmts.push(
					engine === 'mysql'
						? `ALTER TABLE ${tableIdent} DROP INDEX ${q(prev.name)};`
						: `DROP INDEX IF EXISTS ${formatIndexIdent(prev.name)};`
				);
				const createSql = buildCreateIndexSql(idx, tableIdent, engine, q, false);
				if (createSql) stmts.push(createSql);
			} else if (nameChanged) {
				if (engine === 'mysql') {
					stmts.push(`ALTER TABLE ${tableIdent} RENAME INDEX ${q(prev.name)} TO ${q(idx.name)};`);
				} else if (engine === 'mssql') {
					stmts.push(`EXEC sp_rename '${escapeSqlString(`${draft.name}.${prev.name}`)}', '${escapeSqlString(idx.name)}', 'INDEX';`);
				} else {
					stmts.push(`ALTER INDEX ${formatIndexIdent(prev.name)} RENAME TO ${q(idx.name)};`);
				}
			}
		}
	}

	// 4. Non-PK Constraint diffs
	const origNonPkCon = original.constraints.filter((c) => c.kind !== 'PRIMARY KEY');
	const draftNonPkCon = draft.constraints.filter((c) => c.kind !== 'PRIMARY KEY');
	const origConMap = new Map(origNonPkCon.map((c) => [c.id, c]));
	const draftConMap = new Map(draftNonPkCon.map((c) => [c.id, c]));

	const dropConstraintSql = (con: DbExplorerTable['constraints'][number]): string => {
		if (engine === 'mysql') {
			if (con.kind === 'FOREIGN KEY') return `ALTER TABLE ${tableIdent} DROP FOREIGN KEY ${q(con.name)};`;
			if (con.kind === 'UNIQUE') return `ALTER TABLE ${tableIdent} DROP INDEX ${q(con.name)};`;
			if (con.kind === 'CHECK') return `ALTER TABLE ${tableIdent} DROP CHECK ${q(con.name)};`;
		}
		return `ALTER TABLE ${tableIdent} DROP CONSTRAINT ${q(con.name)};`;
	};

	const constraintSig = (con: DbExplorerTable['constraints'][number]) =>
		JSON.stringify({
			name: con.name,
			kind: con.kind,
			columns: con.columns,
			fk: con.kind === 'FOREIGN KEY' ? resolveFkSpec(con, currentDatabase) : null,
			onDelete: con.onDelete ?? '',
			onUpdate: con.onUpdate ?? '',
			checkExpression: con.checkExpression?.trim() ?? ''
		});

	for (const prev of origNonPkCon) {
		if (!draftConMap.has(prev.id)) {
			stmts.push(dropConstraintSql(prev));
		}
	}

	for (const con of draftNonPkCon) {
		const prev = origConMap.get(con.id);
		if (!prev) {
			const clause = buildConstraintClause(con, q, currentDatabase);
			if (clause) stmts.push(`ALTER TABLE ${tableIdent} ADD ${clause};`);
		} else if (constraintSig(prev) !== constraintSig(con)) {
			stmts.push(dropConstraintSql(prev));
			const clause = buildConstraintClause(con, q, currentDatabase);
			if (clause) stmts.push(`ALTER TABLE ${tableIdent} ADD ${clause};`);
		}
	}

	// 5. Table Properties diffs
	const origProps = original.properties ?? {};
	const draftProps = draft.properties ?? {};

	if (engine === 'mysql') {
		const mysqlOpts: string[] = [];
		if ((origProps.engine ?? '') !== (draftProps.engine ?? '') && draftProps.engine?.trim()) {
			mysqlOpts.push(`ENGINE=${draftProps.engine.trim()}`);
		}
		if ((origProps.charset ?? '') !== (draftProps.charset ?? '') && draftProps.charset?.trim()) {
			mysqlOpts.push(`CONVERT TO CHARACTER SET ${draftProps.charset.trim()}`);
		}
		if ((origProps.collation ?? '') !== (draftProps.collation ?? '') && draftProps.collation?.trim()) {
			mysqlOpts.push(`COLLATE ${draftProps.collation.trim()}`);
		}
		if ((origProps.comment ?? '') !== (draftProps.comment ?? '')) {
			mysqlOpts.push(`COMMENT='${escapeSqlString(draftProps.comment?.trim() ?? '', 'mysql')}'`);
		}
		if (mysqlOpts.length > 0) {
			stmts.push(`ALTER TABLE ${tableIdent} ${mysqlOpts.join(', ')};`);
		}
	} else {
		if (
			engine === 'postgres' &&
			(origProps.tablespace ?? '') !== (draftProps.tablespace ?? '') &&
			draftProps.tablespace?.trim()
		) {
			stmts.push(`ALTER TABLE ${tableIdent} SET TABLESPACE ${q(draftProps.tablespace.trim())};`);
		}
		if ((origProps.comment ?? '') !== (draftProps.comment ?? '')) {
			if (engine === 'postgres') {
				stmts.push(
					draftProps.comment?.trim()
						? `COMMENT ON TABLE ${tableIdent} IS '${escapeSqlString(draftProps.comment.trim())}';`
						: `COMMENT ON TABLE ${tableIdent} IS NULL;`
				);
			} else {
				stmts.push(
					`-- Table comment updated: '${escapeSqlString(draftProps.comment?.trim() ?? '')}'`
				);
			}
		}
	}

	if (stmts.length === 0) {
		return {
			sql: '-- No pending schema changes detected.',
			hasDestructive: false
		};
	}

	return { sql: stmts.join('\n'), hasDestructive };
}

export function generateDatabaseDdl(params: {
	mode: 'create' | 'edit';
	engine: SqlEngine;
	original?: { name: string; encoding: string; collation: string; owner?: string };
	draft: { name: string; encoding: string; collation: string; owner?: string };
}): string {
	const { mode, engine, original, draft } = params;
	const q = makeIdentifierQuoter(engine);
	const name = draft.name.trim() || 'new_database';

	if (mode === 'create') {
		if (engine === 'mysql') {
			const parts = [`CREATE DATABASE ${q(name)}`];
			if (draft.encoding.trim()) parts.push(`CHARACTER SET ${draft.encoding.trim()}`);
			if (draft.collation.trim()) parts.push(`COLLATE ${draft.collation.trim()}`);
			return `${parts.join(' ')};`;
		}
		if (engine === 'mssql') {
			const collate = draft.collation.trim() ? ` COLLATE ${draft.collation.trim()}` : '';
			return `CREATE DATABASE ${q(name)}${collate};`;
		}
		const opts: string[] = [];
		if (draft.owner?.trim()) opts.push(`OWNER = ${q(draft.owner.trim())}`);
		if (draft.encoding.trim()) opts.push(`ENCODING = '${escapeSqlString(draft.encoding.trim())}'`);
		if (draft.collation.trim()) {
			opts.push(`LC_COLLATE = '${escapeSqlString(draft.collation.trim())}'`);
			opts.push(`LC_CTYPE = '${escapeSqlString(draft.collation.trim())}'`);
		}
		return opts.length > 0
			? `CREATE DATABASE ${q(name)}\n  WITH ${opts.join('\n       ')};`
			: `CREATE DATABASE ${q(name)};`;
	}

	const orig = original ?? draft;
	const origName = orig.name.trim() || name;
	const targetIdent = q(name);
	const stmts: string[] = [];

	if (origName !== name) {
		if (engine === 'mysql') {
			stmts.push(
				`-- MySQL does not support RENAME DATABASE directly; create ${targetIdent} and move tables from ${q(origName)}.`
			);
		} else if (engine === 'mssql') {
			stmts.push(`ALTER DATABASE ${q(origName)} MODIFY NAME = ${targetIdent};`);
		} else {
			stmts.push(`ALTER DATABASE ${q(origName)} RENAME TO ${targetIdent};`);
		}
	}

	if (engine === 'postgres' && (orig.owner ?? '').trim() !== (draft.owner ?? '').trim() && draft.owner?.trim()) {
		stmts.push(`ALTER DATABASE ${targetIdent} OWNER TO ${q(draft.owner.trim())};`);
	}

	const encChanged = (orig.encoding ?? '').trim() !== (draft.encoding ?? '').trim();
	const colChanged = (orig.collation ?? '').trim() !== (draft.collation ?? '').trim();

	if (encChanged || colChanged) {
		if (engine === 'mysql') {
			const parts = [`ALTER DATABASE ${targetIdent}`];
			if (encChanged && draft.encoding.trim()) parts.push(`CHARACTER SET ${draft.encoding.trim()}`);
			if (colChanged && draft.collation.trim()) parts.push(`COLLATE ${draft.collation.trim()}`);
			stmts.push(`${parts.join(' ')};`);
		} else if (engine === 'mssql') {
			if (colChanged && draft.collation.trim()) {
				stmts.push(`ALTER DATABASE ${targetIdent} COLLATE ${draft.collation.trim()};`);
			}
		} else {
			const notes: string[] = [];
			if (encChanged && draft.encoding.trim()) notes.push(`ENCODING '${draft.encoding.trim()}'`);
			if (colChanged && draft.collation.trim()) notes.push(`LC_COLLATE '${draft.collation.trim()}'`);
			if (notes.length > 0) {
				stmts.push(
					`-- PostgreSQL encoding/collation changes (${notes.join(', ')}) require recreating ${targetIdent} from a dump/template.`
				);
				stmts.push(`ALTER DATABASE ${targetIdent} REFRESH COLLATION VERSION;`);
			}
		}
	}

	return stmts.length > 0 ? stmts.join('\n') : '-- No pending database changes.';
}

// ---------- Schema Migration Diffing & DDL Generation ----------

function formatColumnSummary(col: DbColumnSchema): string {
	const len = col.length ? `(${col.length})` : '';
	const def = col.defaultValue !== null ? ` DEFAULT ${col.defaultValue}` : '';
	const pk = col.isPrimaryKey ? ' PK' : '';
	return `${col.dataType}${len} ${col.nullable ? 'NULL' : 'NOT NULL'}${def}${pk}`;
}

export function compareTableSchemas(
	source: DbTableSchema,
	target: DbTableSchema,
	targetEngine: SqlEngine
): { diffs: DbSchemaDiffItem[]; warnings: string[] } {
	if (targetEngine === 'mssql') {
		throw new Error('SQL Server (mssql) driver is not yet available. Use PostgreSQL or MySQL.');
	}
	const q = makeIdentifierQuoter(targetEngine);
	const tbl = formatTableIdentifier(target.table, undefined, targetEngine);
	const diffs: DbSchemaDiffItem[] = [];
	const warnings: string[] = [];

	const targetColMap = new Map(target.columns.map((c) => [c.name.toLowerCase(), c]));
	const sourceColMap = new Map(source.columns.map((c) => [c.name.toLowerCase(), c]));

	for (const srcCol of source.columns) {
		const tgtCol = targetColMap.get(srcCol.name.toLowerCase());
		const qCol = q(srcCol.name);
		const colTypeSql = formatColumnTypeForEngine(srcCol, targetEngine);
		const nullSql = srcCol.nullable ? 'NULL' : 'NOT NULL';
		const formattedDefault = formatSqlDefaultValue(srcCol, targetEngine, { skipNextvalAlways: true });
		const defClause = formattedDefault !== null ? ` DEFAULT ${formattedDefault}` : '';

		if (!tgtCol) {
			const canUseNotNull = srcCol.nullable || formattedDefault !== null;
			const addNullClause = canUseNotNull ? nullSql : 'NULL';
			if (!canUseNotNull) {
				warnings.push(
					`Added column ${target.table}.${srcCol.name} is NOT NULL without default; generated as NULL so existing rows do not fail.`
				);
			}
			diffs.push({
				id: `col:${srcCol.name}`,
				category: 'column',
				name: srcCol.name,
				kind: 'added',
				sourceValue: formatColumnSummary(srcCol),
				targetValue: null,
				changeSummary: ['Missing in target — will add column'],
				sqlPreview: `ALTER TABLE ${tbl} ADD COLUMN ${qCol} ${colTypeSql} ${addNullClause}${defClause};`,
				selected: true
			});
			continue;
		}

		const changes: string[] = [];
		const statements: string[] = [];

		const srcFam = normalizeSqlTypeFamily(srcCol.dataType);
		const tgtFam = normalizeSqlTypeFamily(tgtCol.dataType);
		const typeChanged = srcFam !== tgtFam || (srcCol.length || '') !== (tgtCol.length || '');

		if (typeChanged) {
			changes.push(
				`Type ${tgtCol.dataType}${tgtCol.length ? `(${tgtCol.length})` : ''} → ${srcCol.dataType}${srcCol.length ? `(${srcCol.length})` : ''}`
			);
		}
		if (srcCol.nullable !== tgtCol.nullable) {
			changes.push(`Nullability ${tgtCol.nullable ? 'NULL' : 'NOT NULL'} → ${srcCol.nullable ? 'NULL' : 'NOT NULL'}`);
			if (!srcCol.nullable && tgtCol.nullable) {
				warnings.push(
					`Setting ${target.table}.${srcCol.name} to NOT NULL requires backfilling any existing NULL values first.`
				);
			}
		}

		const srcDefNorm = normalizeDefaultValue(srcCol.defaultValue);
		const tgtDefNorm = normalizeDefaultValue(tgtCol.defaultValue);
		const defaultChanged =
			srcDefNorm !== tgtDefNorm &&
			!/nextval\(/i.test(srcCol.defaultValue || '') &&
			!/nextval\(/i.test(tgtCol.defaultValue || '');
		if (defaultChanged) {
			changes.push(`Default ${tgtCol.defaultValue ?? 'NONE'} → ${srcCol.defaultValue ?? 'NONE'}`);
		}

		if (changes.length === 0) {
			diffs.push({
				id: `col:${srcCol.name}`,
				category: 'column',
				name: srcCol.name,
				kind: 'matched',
				sourceValue: formatColumnSummary(srcCol),
				targetValue: formatColumnSummary(tgtCol),
				changeSummary: ['Identical column definition'],
				sqlPreview: '',
				selected: false
			});
		} else {
			if (targetEngine === 'mysql') {
				statements.push(
					`ALTER TABLE ${tbl} MODIFY COLUMN ${qCol} ${colTypeSql} ${nullSql}${defClause};`
				);
			} else {
				const clauses: string[] = [];
				if (typeChanged) {
					clauses.push(`ALTER COLUMN ${qCol} TYPE ${colTypeSql}`);
				}
				if (srcCol.nullable !== tgtCol.nullable) {
					clauses.push(
						srcCol.nullable
							? `ALTER COLUMN ${qCol} DROP NOT NULL`
							: `ALTER COLUMN ${qCol} SET NOT NULL`
					);
				}
				if (defaultChanged) {
					clauses.push(
						formattedDefault !== null
							? `ALTER COLUMN ${qCol} SET DEFAULT ${formattedDefault}`
							: `ALTER COLUMN ${qCol} DROP DEFAULT`
					);
				}
				statements.push(`ALTER TABLE ${tbl} ${clauses.join(', ')};`);
			}

			diffs.push({
				id: `col:${srcCol.name}`,
				category: 'column',
				name: srcCol.name,
				kind: 'modified',
				sourceValue: formatColumnSummary(srcCol),
				targetValue: formatColumnSummary(tgtCol),
				changeSummary: changes,
				sqlPreview: statements.join('\n'),
				selected: true
			});
		}
	}

	// Columns only in target
	for (const tgtCol of target.columns) {
		if (!sourceColMap.has(tgtCol.name.toLowerCase())) {
			const qCol = q(tgtCol.name);
			warnings.push(
				`Column ${target.table}.${tgtCol.name} exists only in target and is unchecked by default to prevent data loss.`
			);
			diffs.push({
				id: `col:${tgtCol.name}`,
				category: 'column',
				name: tgtCol.name,
				kind: 'removed',
				sourceValue: null,
				targetValue: formatColumnSummary(tgtCol),
				changeSummary: ['Present only on target — drop if deprecated'],
				sqlPreview: `ALTER TABLE ${tbl} DROP COLUMN ${qCol};`,
				selected: false,
				destructive: true
			});
		}
	}

	// Indexes diff
	const tgtIdxMap = new Map(target.indexes.map((i) => [i.name.toLowerCase(), i]));
	const srcIdxMap = new Map(source.indexes.map((i) => [i.name.toLowerCase(), i]));

	for (const srcIdx of source.indexes) {
		if (srcIdx.columns.length === 0) continue;
		const qIdx = q(srcIdx.name);
		const qCols = srcIdx.columns.map(q).join(', ');
		const uniqueKw = srcIdx.unique ? 'UNIQUE ' : '';
		const srcDesc = `${srcIdx.unique ? 'UNIQUE ' : 'NON-UNIQUE '}${(srcIdx.method || 'btree').toUpperCase()} (${srcIdx.columns.join(', ')})`;
		const tgtIdx = tgtIdxMap.get(srcIdx.name.toLowerCase());

		if (!tgtIdx) {
			diffs.push({
				id: `idx:${srcIdx.name}`,
				category: 'index',
				name: srcIdx.name,
				kind: 'added',
				sourceValue: srcDesc,
				targetValue: null,
				changeSummary: ['Index missing on target'],
				sqlPreview: `CREATE ${uniqueKw}INDEX ${qIdx} ON ${tbl} (${qCols});`,
				selected: true
			});
			continue;
		}

		const tgtDesc = `${tgtIdx.unique ? 'UNIQUE ' : 'NON-UNIQUE '}${(tgtIdx.method || 'btree').toUpperCase()} (${tgtIdx.columns.join(', ')})`;
		const sameCols =
			srcIdx.columns.map((c) => c.toLowerCase()).join(',') ===
			tgtIdx.columns.map((c) => c.toLowerCase()).join(',');
		if (srcIdx.unique === tgtIdx.unique && sameCols) {
			diffs.push({
				id: `idx:${srcIdx.name}`,
				category: 'index',
				name: srcIdx.name,
				kind: 'matched',
				sourceValue: srcDesc,
				targetValue: tgtDesc,
				changeSummary: ['Index matches target'],
				sqlPreview: '',
				selected: false
			});
		} else {
			const dropSql =
				targetEngine === 'mysql' ? `DROP INDEX ${qIdx} ON ${tbl};` : `DROP INDEX IF EXISTS ${qIdx};`;
			diffs.push({
				id: `idx:${srcIdx.name}`,
				category: 'index',
				name: srcIdx.name,
				kind: 'modified',
				sourceValue: srcDesc,
				targetValue: tgtDesc,
				changeSummary: ['Index columns or uniqueness changed'],
				sqlPreview: `${dropSql}\nCREATE ${uniqueKw}INDEX ${qIdx} ON ${tbl} (${qCols});`,
				selected: true
			});
		}
	}

	for (const tgtIdx of target.indexes) {
		if (!srcIdxMap.has(tgtIdx.name.toLowerCase())) {
			const qIdx = q(tgtIdx.name);
			const tgtDesc = `${tgtIdx.unique ? 'UNIQUE ' : 'NON-UNIQUE '}${(tgtIdx.method || 'btree').toUpperCase()} (${tgtIdx.columns.join(', ')})`;
			diffs.push({
				id: `idx:${tgtIdx.name}`,
				category: 'index',
				name: tgtIdx.name,
				kind: 'removed',
				sourceValue: null,
				targetValue: tgtDesc,
				changeSummary: ['Index exists only on target'],
				sqlPreview:
					targetEngine === 'mysql' ? `DROP INDEX ${qIdx} ON ${tbl};` : `DROP INDEX IF EXISTS ${qIdx};`,
				selected: false,
				destructive: true
			});
		}
	}

	// Constraints diff (PK / UNIQUE / CHECK / FK)
	const tgtConMap = new Map(target.constraints.map((c) => [c.name.toLowerCase(), c]));
	for (const srcCon of source.constraints) {
		const category = srcCon.kind === 'PRIMARY KEY' ? 'primary_key' : 'constraint';
		const idPrefix = srcCon.kind === 'PRIMARY KEY' ? 'pk' : 'con';
		const tgtCon =
			tgtConMap.get(srcCon.name.toLowerCase()) ??
			(srcCon.kind === 'PRIMARY KEY'
				? target.constraints.find((c) => c.kind === 'PRIMARY KEY')
				: undefined);

		if (!tgtCon) {
			const qCon = q(srcCon.name);
			diffs.push({
				id: `${idPrefix}:${srcCon.name}`,
				category,
				name: srcCon.name,
				kind: 'added',
				sourceValue: srcCon.definition,
				targetValue: null,
				changeSummary: [`${srcCon.kind} constraint missing on target`],
				sqlPreview: `ALTER TABLE ${tbl} ADD CONSTRAINT ${qCon} ${srcCon.definition};`,
				selected: srcCon.kind !== 'FOREIGN KEY'
			});
		} else {
			diffs.push({
				id: `${idPrefix}:${srcCon.name}`,
				category,
				name: srcCon.name,
				kind: 'matched',
				sourceValue: srcCon.definition,
				targetValue: tgtCon.definition,
				changeSummary: [`${srcCon.kind} present on target`],
				sqlPreview: '',
				selected: false
			});
		}
	}

	return { diffs, warnings };
}

export function buildMigrationSqlScript(
	diffs: DbSchemaDiffItem[],
	selectedIds: string[] | undefined,
	sourceLabel: string,
	targetLabel: string
): string {
	const activeSet = selectedIds ? new Set(selectedIds) : null;
	const chosen = diffs.filter((d) =>
		activeSet ? activeSet.has(d.id) && Boolean(d.sqlPreview) : d.selected && Boolean(d.sqlPreview)
	);
	if (chosen.length === 0) {
		return `-- No schema changes selected for ${targetLabel}\n-- Select one or more differences above to generate DDL statements.`;
	}
	const lines = [
		`-- Generated SQL Migration Script`,
		`-- Source: ${sourceLabel}`,
		`-- Target: ${targetLabel}`,
		`BEGIN;`,
		''
	];
	for (const item of chosen) {
		lines.push(`-- [${item.kind.toUpperCase()}] ${item.category}: ${item.name}`);
		lines.push(item.sqlPreview);
		lines.push('');
	}
	lines.push('COMMIT;');
	return lines.join('\n');
}
