import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
import type { DbExplorerColumn, DbExplorerTable } from '$lib/types/db-explorer';
import type { DbConnection, SqlEngine } from '$lib/types/workspace';
import { getSqlEngineProfile } from '$lib/utils/sql-engines';
import type {
	SqlColumnMeta,
	SqlDialectName,
	SqlForeignKeyMeta,
	SqlSchemaCatalog,
	SqlTableMeta
} from './types';

export function engineToSqlDialect(engine?: SqlEngine | string): SqlDialectName {
	if (!engine) return 'sql';
	if (engine === 'postgresql') return 'postgresql';
	if (engine === 'postgres' || engine === 'mysql' || engine === 'mssql' || engine === 'sqlite') {
		return getSqlEngineProfile(engine).codeMirrorDialect;
	}
	return 'sql';
}

function resolveColumnFk(
	col: DbExplorerColumn,
	table?: DbExplorerTable
): SqlForeignKeyMeta | undefined {
	if (!col.isForeignKey) return undefined;
	if (table?.constraints) {
		for (const con of table.constraints) {
			if (con.kind !== 'FOREIGN KEY') continue;
			const mapping = con.fkMappings?.find(
				(m) => m.column.toLowerCase() === col.name.toLowerCase()
			);
			if (mapping?.refTable && mapping.refColumn) {
				return {
					database: mapping.refDatabase || con.refDatabase,
					table: mapping.refTable,
					column: mapping.refColumn
				};
			}
			const idx = con.columns.findIndex((c) => c.toLowerCase() === col.name.toLowerCase());
			if (idx >= 0 && con.refTable) {
				const refCol = con.refColumns?.[idx] || con.refColumns?.[0];
				if (refCol) {
					return {
						database: con.refDatabase,
						table: con.refTable,
						column: refCol
					};
				}
			}
		}
	}
	if (col.foreignKeyRef) {
		const lastDot = col.foreignKeyRef.lastIndexOf('.');
		if (lastDot > 0 && lastDot < col.foreignKeyRef.length - 1) {
			return {
				table: col.foreignKeyRef.slice(0, lastDot),
				column: col.foreignKeyRef.slice(lastDot + 1)
			};
		}
	}
	return undefined;
}

function mapColumn(col: DbExplorerColumn, table?: DbExplorerTable): SqlColumnMeta {
	return {
		name: col.name,
		type: col.type || '',
		nullable: col.nullable,
		hasDefault: Boolean(
			col.autoIncrement ||
				(col.defaultValue !== null && col.defaultValue !== undefined && col.defaultValue.trim() !== '')
		),
		isPrimaryKey: col.primaryKey,
		foreignKey: resolveColumnFk(col, table)
	};
}

export interface BuildSqlCatalogOptions {
	explorer?: DbExplorerStore;
	connectionId?: string;
	defaultDatabase?: string;
	fallbackConnection?: DbConnection;
	extraTables?: Record<string, SqlTableMeta>;
}

/**
 * Builds a SqlSchemaCatalog from DbExplorerStore's live introspected schemas and cached catalog.
 */
export function buildSqlSchemaCatalog(opts: BuildSqlCatalogOptions): SqlSchemaCatalog {
	const { explorer, connectionId, fallbackConnection, extraTables } = opts;
	const conn = connectionId && explorer ? explorer.getConnection(connectionId) : undefined;
	const dialect = engineToSqlDialect(conn?.engine ?? fallbackConnection?.engine);
	const defaultDatabase =
		opts.defaultDatabase?.trim() ||
		conn?.defaultDatabase?.trim() ||
		fallbackConnection?.database?.trim() ||
		conn?.databases[0]?.name ||
		undefined;

	const databases: Record<string, Record<string, SqlTableMeta>> = {};

	const ensureDb = (dbName: string): Record<string, SqlTableMeta> => {
		if (!databases[dbName]) databases[dbName] = {};
		return databases[dbName];
	};

	// 1. Seed from full-DB introspected SQL catalogs (persisted in cache/db-schema/sql-cat-*.json.gz)
	if (explorer && connectionId) {
		for (const entry of explorer.sqlCatalogs) {
			if (entry.connectionId !== connectionId) continue;
			const dbMap = ensureDb(entry.database);
			for (const [tblName, meta] of Object.entries(entry.tables)) {
				dbMap[tblName] = {
					columns: meta.columns.map((c) => ({ ...c }))
				};
			}
		}
	}

	// 2. Supplement with cached catalog entries (gives table names for DBs not yet fully introspected)
	if (explorer && connectionId) {
		for (const entry of explorer.cachedCatalog) {
			if (entry.connectionId !== connectionId) continue;
			const dbMap = ensureDb(entry.database);
			for (const tbl of entry.tables) {
				if (!dbMap[tbl.name]) {
					dbMap[tbl.name] = {
						columns: (tbl.columnNames ?? []).map((name) => ({ name, type: '' }))
					};
				}
			}
			for (const vw of entry.views) {
				if (!dbMap[vw.name]) {
					dbMap[vw.name] = { columns: [] };
				}
			}
		}
	}

	// 3. Overlay live introspected tables & views (rich column types, PKs, FKs, defaults)
	if (conn) {
		for (const db of conn.databases) {
			const dbMap = ensureDb(db.name);
			for (const tbl of db.tables) {
				if (tbl.columns.length > 0 || !dbMap[tbl.name]) {
					dbMap[tbl.name] = {
						columns: tbl.columns.map((c) => mapColumn(c, tbl))
					};
				}
			}
			for (const vw of db.views) {
				if (vw.columns.length > 0 || !dbMap[vw.name]) {
					dbMap[vw.name] = {
						columns: vw.columns.map((c) => mapColumn(c))
					};
				}
			}
		}
	}

	// 3. Merge any extra context-specific tables (e.g. migration comparison source table)
	if (extraTables && Object.keys(extraTables).length > 0) {
		const targetDb = defaultDatabase || 'default';
		const dbMap = ensureDb(targetDb);
		for (const [tblName, meta] of Object.entries(extraTables)) {
			dbMap[tblName] = meta;
		}
	}

	return {
		dialect,
		defaultDatabase,
		databases
	};
}
