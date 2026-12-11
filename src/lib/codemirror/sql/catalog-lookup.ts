import type { SqlSchemaCatalog, SqlTableMeta } from './types';

export function findCaseInsensitiveKey<T>(
	record: Record<string, T>,
	target: string
): [string, T] | null {
	if (Object.prototype.hasOwnProperty.call(record, target)) {
		return [target, record[target]];
	}
	const lower = target.toLowerCase();
	for (const key of Object.keys(record)) {
		if (key.toLowerCase() === lower) {
			return [key, record[key]];
		}
	}
	return null;
}

export function lookupTableMeta(
	catalog: SqlSchemaCatalog,
	tableName: string,
	databaseName?: string
): { database: string; table: string; meta: SqlTableMeta } | null {
	if (databaseName) {
		const dbMatch = findCaseInsensitiveKey(catalog.databases, databaseName);
		if (!dbMatch) return null;
		const tblMatch = findCaseInsensitiveKey(dbMatch[1], tableName);
		if (!tblMatch) return null;
		return { database: dbMatch[0], table: tblMatch[0], meta: tblMatch[1] };
	}

	if (catalog.defaultDatabase) {
		const dbMatch = findCaseInsensitiveKey(catalog.databases, catalog.defaultDatabase);
		if (dbMatch) {
			const tblMatch = findCaseInsensitiveKey(dbMatch[1], tableName);
			if (tblMatch) {
				return { database: dbMatch[0], table: tblMatch[0], meta: tblMatch[1] };
			}
		}
	}

	for (const dbName of Object.keys(catalog.databases)) {
		const tblMatch = findCaseInsensitiveKey(catalog.databases[dbName], tableName);
		if (tblMatch) {
			return { database: dbName, table: tblMatch[0], meta: tblMatch[1] };
		}
	}
	return null;
}