import type { SqlDialectName } from '$lib/codemirror/sql/types';
import type { SqlEngine } from '$lib/types/workspace';

export type SqlDialect = 'pg' | 'mysql' | 'mssql' | 'sqlite';

export interface SqlEngineCapabilities {
	/** Whether the engine connects over TCP/network (false for local file-based engines like SQLite). */
	requiresNetwork: boolean;
	/** Whether a single connection can host multiple databases. */
	supportsMultiDatabase: boolean;
	/** Whether CREATE DATABASE is supported. */
	supportsCreateDatabase: boolean;
	/** Whether DROP DATABASE is supported. */
	supportsDropDatabase: boolean;
	/** Whether TRUNCATE TABLE is supported (SQLite uses DELETE FROM instead). */
	supportsTruncate: boolean;
	/** Whether existing columns can be altered in-place (type/nullability/default). */
	supportsAlterColumnType: boolean;
	/** Whether existing columns can be reordered via ALTER TABLE ... AFTER. */
	supportsReorderExistingColumns: boolean;
	/** Whether tables expose a storage engine selector (e.g. InnoDB). */
	supportsTableEngine: boolean;
	/** Whether in-flight queries can be cancelled server-side (pg_cancel_backend / KILL QUERY). */
	supportsCancelQuery: boolean;
	/** Whether tables live under a schema namespace separate from the database (e.g. public.users). */
	supportsSchemaNamespace: boolean;
	/** Whether explicit BEGIN / COMMIT / ROLLBACK transactions are supported. */
	supportsTransactions: boolean;
	/** Whether UPSERT uses `ON CONFLICT (...) DO UPDATE` (true) vs `ON DUPLICATE KEY UPDATE` (false). */
	supportsOnConflictUpsert: boolean;
	/** Whether a runtime driver is currently registered and usable. */
	driverAvailable: boolean;
}

export interface SqlEngineProfile {
	id: SqlEngine;
	label: string;
	shortLabel: string;
	dialect: SqlDialect;
	codeMirrorDialect: SqlDialectName;
	defaultPort: number | null;
	defaultPortStr: string;
	defaultDatabase: string;
	defaultSchema: string;
	defaultEncoding: string;
	defaultCollation: string;
	defaultOwner: string;
	placeholderStyle: 'dollar' | 'question';
	identifierQuote: readonly [string, string];
	escapeBackslashInStrings: boolean;
	beginTxSql: string;
	dropTableCascade: boolean;
	defaultTimestampType: string;
	defaultTimestampExpr: string;
	defaultTableEngine: string | null;
	defaultPrimaryKeyName: (tableName: string) => string;
	columnTypes: readonly string[];
	capabilities: SqlEngineCapabilities;
}

const PG_COLUMN_TYPES = [
	'bigint',
	'integer',
	'smallint',
	'serial',
	'bigserial',
	'varchar',
	'text',
	'char',
	'boolean',
	'numeric',
	'double precision',
	'real',
	'uuid',
	'jsonb',
	'json',
	'timestamptz',
	'timestamp',
	'date',
	'time',
	'bytea',
	'inet'
] as const;

const MYSQL_COLUMN_TYPES = [
	'bigint',
	'int',
	'smallint',
	'tinyint',
	'varchar',
	'text',
	'mediumtext',
	'longtext',
	'char',
	'decimal',
	'double',
	'float',
	'boolean',
	'json',
	'datetime',
	'timestamp',
	'date',
	'time',
	'blob',
	'enum'
] as const;

const MSSQL_COLUMN_TYPES = [
	'bigint',
	'int',
	'smallint',
	'tinyint',
	'nvarchar',
	'varchar',
	'nchar',
	'char',
	'bit',
	'decimal',
	'float',
	'uniqueidentifier',
	'datetime2',
	'datetime',
	'date',
	'time',
	'varbinary'
] as const;

const SQLITE_COLUMN_TYPES = [
	'INTEGER',
	'TEXT',
	'REAL',
	'BLOB',
	'NUMERIC',
	'BOOLEAN',
	'DATETIME',
	'DATE',
	'JSON',
	'VARCHAR'
] as const;

export const SQL_ENGINE_PROFILES: Record<SqlEngine, SqlEngineProfile> = {
	postgres: {
		id: 'postgres',
		label: 'PostgreSQL',
		shortLabel: 'PG',
		dialect: 'pg',
		codeMirrorDialect: 'postgresql',
		defaultPort: 5432,
		defaultPortStr: '5432',
		defaultDatabase: 'postgres',
		defaultSchema: 'public',
		defaultEncoding: 'UTF8',
		defaultCollation: 'en_US.UTF-8',
		defaultOwner: 'postgres',
		placeholderStyle: 'dollar',
		identifierQuote: ['"', '"'],
		escapeBackslashInStrings: false,
		beginTxSql: 'BEGIN',
		dropTableCascade: true,
		defaultTimestampType: 'timestamptz',
		defaultTimestampExpr: 'now()',
		defaultTableEngine: null,
		defaultPrimaryKeyName: (tableName) => `${tableName || 'table'}_pkey`,
		columnTypes: PG_COLUMN_TYPES,
		capabilities: {
			requiresNetwork: true,
			supportsMultiDatabase: true,
			supportsCreateDatabase: true,
			supportsDropDatabase: true,
			supportsTruncate: true,
			supportsAlterColumnType: true,
			supportsReorderExistingColumns: false,
			supportsTableEngine: false,
			supportsCancelQuery: true,
			supportsSchemaNamespace: true,
			supportsTransactions: true,
			supportsOnConflictUpsert: true,
			driverAvailable: true
		}
	},
	mysql: {
		id: 'mysql',
		label: 'MySQL',
		shortLabel: 'MySQL',
		dialect: 'mysql',
		codeMirrorDialect: 'mysql',
		defaultPort: 3306,
		defaultPortStr: '3306',
		defaultDatabase: '',
		defaultSchema: '',
		defaultEncoding: 'utf8mb4',
		defaultCollation: 'utf8mb4_0900_ai_ci',
		defaultOwner: '',
		placeholderStyle: 'question',
		identifierQuote: ['`', '`'],
		escapeBackslashInStrings: true,
		beginTxSql: 'START TRANSACTION',
		dropTableCascade: false,
		defaultTimestampType: 'datetime',
		defaultTimestampExpr: 'CURRENT_TIMESTAMP',
		defaultTableEngine: 'InnoDB',
		defaultPrimaryKeyName: () => 'PRIMARY',
		columnTypes: MYSQL_COLUMN_TYPES,
		capabilities: {
			requiresNetwork: true,
			supportsMultiDatabase: true,
			supportsCreateDatabase: true,
			supportsDropDatabase: true,
			supportsTruncate: true,
			supportsAlterColumnType: true,
			supportsReorderExistingColumns: true,
			supportsTableEngine: true,
			supportsCancelQuery: true,
			supportsSchemaNamespace: false,
			supportsTransactions: true,
			supportsOnConflictUpsert: false,
			driverAvailable: true
		}
	},
	mssql: {
		id: 'mssql',
		label: 'SQL Server',
		shortLabel: 'MSSQL',
		dialect: 'mssql',
		codeMirrorDialect: 'tsql',
		defaultPort: 1433,
		defaultPortStr: '1433',
		defaultDatabase: 'master',
		defaultSchema: 'dbo',
		defaultEncoding: 'UTF-8',
		defaultCollation: '',
		defaultOwner: '',
		placeholderStyle: 'question',
		identifierQuote: ['[', ']'],
		escapeBackslashInStrings: false,
		beginTxSql: 'BEGIN TRANSACTION',
		dropTableCascade: false,
		defaultTimestampType: 'datetime2',
		defaultTimestampExpr: 'CURRENT_TIMESTAMP',
		defaultTableEngine: null,
		defaultPrimaryKeyName: (tableName) => `PK_${tableName || 'table'}`,
		columnTypes: MSSQL_COLUMN_TYPES,
		capabilities: {
			requiresNetwork: true,
			supportsMultiDatabase: true,
			supportsCreateDatabase: true,
			supportsDropDatabase: true,
			supportsTruncate: true,
			supportsAlterColumnType: true,
			supportsReorderExistingColumns: false,
			supportsTableEngine: false,
			supportsCancelQuery: false,
			supportsSchemaNamespace: true,
			supportsTransactions: true,
			supportsOnConflictUpsert: false,
			driverAvailable: false
		}
	},
	sqlite: {
		id: 'sqlite',
		label: 'SQLite',
		shortLabel: 'SQLite',
		dialect: 'sqlite',
		codeMirrorDialect: 'sqlite',
		defaultPort: null,
		defaultPortStr: '',
		defaultDatabase: 'main',
		defaultSchema: 'main',
		defaultEncoding: 'UTF-8',
		defaultCollation: 'BINARY',
		defaultOwner: '',
		placeholderStyle: 'question',
		identifierQuote: ['"', '"'],
		escapeBackslashInStrings: false,
		beginTxSql: 'BEGIN',
		dropTableCascade: false,
		defaultTimestampType: 'TEXT',
		defaultTimestampExpr: 'CURRENT_TIMESTAMP',
		defaultTableEngine: null,
		defaultPrimaryKeyName: (tableName) => `pk_${tableName || 'table'}`,
		columnTypes: SQLITE_COLUMN_TYPES,
		capabilities: {
			requiresNetwork: false,
			supportsMultiDatabase: false,
			supportsCreateDatabase: false,
			supportsDropDatabase: false,
			supportsTruncate: false,
			supportsAlterColumnType: false,
			supportsReorderExistingColumns: false,
			supportsTableEngine: false,
			supportsCancelQuery: false,
			supportsSchemaNamespace: false,
			supportsTransactions: true,
			supportsOnConflictUpsert: true,
			driverAvailable: true
		}
	}
};

export function getSqlEngineProfile(engine?: SqlEngine | string | null): SqlEngineProfile {
	if (engine === 'mysql') return SQL_ENGINE_PROFILES.mysql;
	if (engine === 'mssql') return SQL_ENGINE_PROFILES.mssql;
	if (engine === 'sqlite') return SQL_ENGINE_PROFILES.sqlite;
	return SQL_ENGINE_PROFILES.postgres;
}

export function listSqlEngineProfiles(): SqlEngineProfile[] {
	return Object.values(SQL_ENGINE_PROFILES);
}

/**
 * Quotes a single SQL identifier according to the engine's quoting rules (`"`, `` ` ``, `[...]`).
 */
export function quoteEngineIdentifier(id: string, engine: SqlEngine = 'postgres'): string {
	const trimmed = id.trim();
	const [open, close] = getSqlEngineProfile(engine).identifierQuote;
	const escaped = trimmed.split(close).join(close + close);
	return `${open}${escaped}${close}`;
}

/**
 * Quotes a potentially dot-qualified SQL object name (`schema.table` or `table`).
 */
export function quoteEngineObjectName(name: string, engine: SqlEngine = 'postgres'): string {
	const parts = name
		.split('.')
		.map((p) => p.trim())
		.filter(Boolean);
	return parts.map((p) => quoteEngineIdentifier(p, engine)).join('.');
}

/**
 * Escapes a SQL string literal value according to the engine's escaping rules.
 */
export function escapeEngineString(val: string, engine: SqlEngine = 'postgres'): string {
	const profile = getSqlEngineProfile(engine);
	return profile.escapeBackslashInStrings
		? val.replace(/\\/g, '\\\\').replace(/'/g, "''")
		: val.replace(/'/g, "''");
}
