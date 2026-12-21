import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import util from 'node:util';
import zlib from 'node:zlib';
import type {
	DbExplorerCachedCatalogEntry,
	DbExplorerCachedSqlCatalog,
	DbExplorerCachedTableItem,
	DbExplorerCachedViewItem,
	DbExplorerTable,
	DbExplorerViewDef
} from '$lib/types/db-explorer';
import type { DbMigrationTableSummary, DbTableSchema } from '$lib/types/workspace';
import { resolveWorkspaceRoot } from '../workspace/config';

const gzipAsync = util.promisify(zlib.gzip);
const gunzipAsync = util.promisify(zlib.gunzip);

interface CacheEnvelope<T> {
	version: number;
	key: string;
	cachedAt: string;
	data: T;
}

const CACHE_VERSION = 1;
const writeLocks = new Map<string, Promise<unknown>>();
const memoryCache = new Map<string, CacheEnvelope<unknown>>();

function withCacheLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const prev = writeLocks.get(key) ?? Promise.resolve();
	const next = prev.catch(() => {}).then(fn);
	const tracked = next.finally(() => {
		if (writeLocks.get(key) === tracked) {
			writeLocks.delete(key);
		}
	});
	writeLocks.set(key, tracked);
	return next;
}

function getCacheDir(dataDir?: string): string {
	const root = resolveWorkspaceRoot(dataDir);
	const cacheDir = path.resolve(root, 'cache', 'db-schema');
	const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
	if (!cacheDir.startsWith(normalizedRoot)) {
		throw new Error(i18n.srv_cache_path_escape());
	}
	return cacheDir;
}

function hashKey(prefix: string, rawKey: string): string {
	const digest = crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 24);
	return `${prefix}-${digest}.json.gz`;
}

function resolveCacheFile(prefix: string, rawKey: string, dataDir?: string): string {
	const dir = getCacheDir(dataDir);
	const filename = hashKey(prefix, rawKey);
	const target = path.resolve(dir, filename);
	const normalizedDir = dir.endsWith(path.sep) ? dir : dir + path.sep;
	if (!target.startsWith(normalizedDir)) {
		throw new Error(i18n.srv_cache_invalid_path());
	}
	return target;
}

async function readCompressedCache<T>(
	prefix: string,
	rawKey: string,
	dataDir?: string
): Promise<T | null> {
	const rootKey = resolveWorkspaceRoot(dataDir);
	const memKey = `${rootKey}::${prefix}::${rawKey}`;
	const inMem = memoryCache.get(memKey) as CacheEnvelope<T> | undefined;
	if (inMem && inMem.version === CACHE_VERSION && inMem.key === rawKey) {
		return inMem.data;
	}

	try {
		const filePath = resolveCacheFile(prefix, rawKey, dataDir);
		const gzBuffer = await fs.readFile(filePath);
		const jsonBuf = await gunzipAsync(gzBuffer);
		const parsed = JSON.parse(jsonBuf.toString('utf-8')) as CacheEnvelope<T>;
		if (parsed?.version !== CACHE_VERSION || parsed.key !== rawKey) {
			return null;
		}
		memoryCache.set(memKey, parsed as CacheEnvelope<unknown>);
		return parsed.data;
	} catch {
		return null;
	}
}

async function writeCompressedCache<T>(
	prefix: string,
	rawKey: string,
	data: T,
	dataDir?: string
): Promise<void> {
	const rootKey = resolveWorkspaceRoot(dataDir);
	const memKey = `${rootKey}::${prefix}::${rawKey}`;
	const envelope: CacheEnvelope<T> = {
		version: CACHE_VERSION,
		key: rawKey,
		cachedAt: new Date().toISOString(),
		data
	};
	memoryCache.set(memKey, envelope as CacheEnvelope<unknown>);

	await withCacheLock(memKey, async () => {
		const dir = getCacheDir(dataDir);
		await fs.mkdir(dir, { recursive: true });
		const filePath = resolveCacheFile(prefix, rawKey, dataDir);
		const gz = await gzipAsync(Buffer.from(JSON.stringify(envelope), 'utf-8'), { level: 6 });
		await fs.writeFile(filePath, gz);
	});
}

async function deleteCompressedCache(
	prefix: string,
	rawKey: string,
	dataDir?: string
): Promise<void> {
	const rootKey = resolveWorkspaceRoot(dataDir);
	const memKey = `${rootKey}::${prefix}::${rawKey}`;
	memoryCache.delete(memKey);
	await withCacheLock(memKey, async () => {
		const filePath = resolveCacheFile(prefix, rawKey, dataDir);
		await fs.rm(filePath, { force: true });
	});
}

// ---------- Public Lazy Compressed Schema Cache API ----------

export async function getCachedDatabases(
	connectionId: string,
	dataDir?: string
): Promise<string[] | null> {
	return readCompressedCache<string[]>('db-list', connectionId, dataDir);
}

export async function setCachedDatabases(
	connectionId: string,
	databases: string[],
	dataDir?: string
): Promise<void> {
	await writeCompressedCache('db-list', connectionId, databases, dataDir);
}

export async function getCachedTables(
	connectionId: string,
	database: string,
	dataDir?: string
): Promise<DbMigrationTableSummary[] | null> {
	return readCompressedCache<DbMigrationTableSummary[]>(
		'tbl-list',
		`${connectionId}::${database}`,
		dataDir
	);
}

export async function setCachedTables(
	connectionId: string,
	database: string,
	tables: DbMigrationTableSummary[],
	dataDir?: string
): Promise<void> {
	await writeCompressedCache('tbl-list', `${connectionId}::${database}`, tables, dataDir);
}

export async function getCachedTableSchema(
	connectionId: string,
	database: string,
	table: string,
	dataDir?: string
): Promise<DbTableSchema | null> {
	return readCompressedCache<DbTableSchema>(
		'tbl-schema',
		`${connectionId}::${database}::${table}`,
		dataDir
	);
}

export async function setCachedTableSchema(
	connectionId: string,
	database: string,
	table: string,
	schema: DbTableSchema,
	dataDir?: string
): Promise<void> {
	await writeCompressedCache('tbl-schema', `${connectionId}::${database}::${table}`, schema, dataDir);
}

export async function invalidateTableSchemaCache(
	connectionId: string,
	database: string,
	table: string,
	dataDir?: string
): Promise<void> {
	await deleteCompressedCache('tbl-schema', `${connectionId}::${database}::${table}`, dataDir);
	await deleteCompressedCache('exp-tbl', `${connectionId}::${database}::${table}`, dataDir);
}

export async function getCachedExplorerDatabases<T>(
	connectionId: string,
	dataDir?: string
): Promise<T | null> {
	return readCompressedCache<T>('exp-dbs', connectionId, dataDir);
}

export async function setCachedExplorerDatabases<T>(
	connectionId: string,
	data: T,
	dataDir?: string
): Promise<void> {
	await writeCompressedCache('exp-dbs', connectionId, data, dataDir);
}

export async function getCachedExplorerObjects<T>(
	connectionId: string,
	database: string,
	dataDir?: string
): Promise<T | null> {
	return readCompressedCache<T>('exp-objs', `${connectionId}::${database}`, dataDir);
}

export async function setCachedExplorerObjects<T>(
	connectionId: string,
	database: string,
	data: T,
	dataDir?: string
): Promise<void> {
	await writeCompressedCache('exp-objs', `${connectionId}::${database}`, data, dataDir);
}

export async function getCachedExplorerTableDetail<T>(
	connectionId: string,
	database: string,
	table: string,
	dataDir?: string
): Promise<T | null> {
	return readCompressedCache<T>('exp-tbl', `${connectionId}::${database}::${table}`, dataDir);
}

export async function setCachedExplorerTableDetail<T>(
	connectionId: string,
	database: string,
	table: string,
	data: T,
	dataDir?: string
): Promise<void> {
	await writeCompressedCache('exp-tbl', `${connectionId}::${database}::${table}`, data, dataDir);
}

export async function getCachedSqlCatalog(
	connectionId: string,
	database: string,
	dataDir?: string
): Promise<DbExplorerCachedSqlCatalog | null> {
	return readCompressedCache<DbExplorerCachedSqlCatalog>(
		'sql-cat',
		`${connectionId}::${database}`,
		dataDir
	);
}

export async function setCachedSqlCatalog(
	catalog: DbExplorerCachedSqlCatalog,
	dataDir?: string
): Promise<void> {
	await writeCompressedCache(
		'sql-cat',
		`${catalog.connectionId}::${catalog.database}`,
		catalog,
		dataDir
	);
}

/**
 * Lists all full-DB SQL autocomplete catalogs cached on disk / in memory
 * without opening any live database connections.
 */
export async function listCachedSqlCatalogs(
	connectionIds?: string[],
	dataDir?: string
): Promise<DbExplorerCachedSqlCatalog[]> {
	const allowed = connectionIds ? new Set(connectionIds) : null;
	const byKey = new Map<string, DbExplorerCachedSqlCatalog>();

	const accept = (entry: DbExplorerCachedSqlCatalog | null | undefined) => {
		if (!entry?.connectionId || !entry?.database || !entry.tables) return;
		if (allowed && !allowed.has(entry.connectionId)) return;
		byKey.set(`${entry.connectionId}::${entry.database}`, entry);
	};

	try {
		const dir = getCacheDir(dataDir);
		const files = await fs.readdir(dir).catch(() => [] as string[]);
		const catFiles = files.filter((f) => f.startsWith('sql-cat-') && f.endsWith('.json.gz'));
		for (const file of catFiles) {
			try {
				const fullPath = path.resolve(dir, path.basename(file));
				const gz = await fs.readFile(fullPath);
				const buf = await gunzipAsync(gz);
				const parsed = JSON.parse(buf.toString('utf-8')) as CacheEnvelope<DbExplorerCachedSqlCatalog>;
				if (parsed?.version === CACHE_VERSION && parsed.data) {
					accept(parsed.data);
				}
			} catch {
				// skip unreadable/corrupt file
			}
		}
	} catch {
		// ignore missing cache dir
	}

	const memPrefix = `${resolveWorkspaceRoot(dataDir)}::sql-cat::`;
	for (const [memKey, env] of memoryCache.entries()) {
		if (!memKey.startsWith(memPrefix) || env?.version !== CACHE_VERSION) continue;
		accept(env.data as DbExplorerCachedSqlCatalog);
	}

	return Array.from(byKey.values());
}

/**
 * Lists all cached tables and views across databases (from `exp-objs` and `tbl-list` caches)
 * without opening any live database connections.
 */
export async function listCachedCatalogObjects(
	connectionIds?: string[],
	dataDir?: string
): Promise<DbExplorerCachedCatalogEntry[]> {
	const allowed = connectionIds ? new Set(connectionIds) : null;
	const entriesMap = new Map<
		string,
		{
			connectionId: string;
			database: string;
			tables: Map<string, DbExplorerCachedTableItem>;
			views: Map<string, DbExplorerCachedViewItem>;
		}
	>();

	const ensureEntry = (connectionId: string, database: string) => {
		const mapKey = `${connectionId}::${database}`;
		let entry = entriesMap.get(mapKey);
		if (!entry) {
			entry = {
				connectionId,
				database,
				tables: new Map(),
				views: new Map()
			};
			entriesMap.set(mapKey, entry);
		}
		return entry;
	};

	const parseConnDbKey = (rawKey: string): { connectionId: string; database: string } | null => {
		const sepIdx = rawKey.indexOf('::');
		if (sepIdx <= 0) return null;
		const connectionId = rawKey.slice(0, sepIdx);
		const database = rawKey.slice(sepIdx + 2);
		if (!connectionId || !database) return null;
		if (allowed && !allowed.has(connectionId)) return null;
		return { connectionId, database };
	};

	const mergeExplorerObjects = (
		rawKey: string,
		data: { tables?: DbExplorerTable[]; views?: DbExplorerViewDef[] } | null | undefined
	) => {
		const parsed = parseConnDbKey(rawKey);
		if (!parsed || !data) return;
		const entry = ensureEntry(parsed.connectionId, parsed.database);
		if (Array.isArray(data.tables)) {
			for (const t of data.tables) {
				if (!t?.name) continue;
				const colNames = Array.isArray(t.columns) ? t.columns.map((c) => c.name).filter(Boolean) : [];
				entry.tables.set(t.name, {
					name: t.name,
					sizeLabel: t.sizeLabel || undefined,
					columnCount: colNames.length > 0 ? colNames.length : undefined,
					columnNames: colNames.length > 0 ? colNames : undefined
				});
			}
		}
		if (Array.isArray(data.views)) {
			for (const v of data.views) {
				if (!v?.name) continue;
				const colCount = Array.isArray(v.columns) ? v.columns.length : 0;
				entry.views.set(v.name, {
					name: v.name,
					columnCount: colCount > 0 ? colCount : undefined
				});
			}
		}
	};

	const mergeTableSummaries = (
		rawKey: string,
		data: DbMigrationTableSummary[] | null | undefined
	) => {
		const parsed = parseConnDbKey(rawKey);
		if (!parsed || !Array.isArray(data)) return;
		const entry = ensureEntry(parsed.connectionId, parsed.database);
		for (const t of data) {
			if (!t?.name || entry.tables.has(t.name)) continue;
			entry.tables.set(t.name, {
				name: t.name,
				columnCount: typeof t.columnCount === 'number' && t.columnCount > 0 ? t.columnCount : undefined
			});
		}
	};

	const mergeSqlCatalog = (data: DbExplorerCachedSqlCatalog | null | undefined) => {
		if (!data?.connectionId || !data?.database || !data.tables) return;
		if (allowed && !allowed.has(data.connectionId)) return;
		const entry = ensureEntry(data.connectionId, data.database);
		for (const [tableName, meta] of Object.entries(data.tables)) {
			if (!tableName) continue;
			const colNames = Array.isArray(meta?.columns)
				? meta.columns.map((c) => c.name).filter(Boolean)
				: [];
			const existing = entry.tables.get(tableName);
			if (existing) {
				if (!existing.columnNames?.length && colNames.length > 0) {
					existing.columnNames = colNames;
					existing.columnCount = colNames.length;
				}
			} else {
				entry.tables.set(tableName, {
					name: tableName,
					columnCount: colNames.length > 0 ? colNames.length : undefined,
					columnNames: colNames.length > 0 ? colNames : undefined
				});
			}
		}
	};

	// 1. Scan disk cache files (exp-objs first so richer metadata takes priority over tbl-list and sql-cat)
	try {
		const dir = getCacheDir(dataDir);
		const files = await fs.readdir(dir).catch(() => [] as string[]);
		const expObjFiles = files.filter((f) => f.startsWith('exp-objs-') && f.endsWith('.json.gz'));
		const tblListFiles = files.filter((f) => f.startsWith('tbl-list-') && f.endsWith('.json.gz'));
		const sqlCatFiles = files.filter((f) => f.startsWith('sql-cat-') && f.endsWith('.json.gz'));

		for (const file of expObjFiles) {
			try {
				const fullPath = path.resolve(dir, path.basename(file));
				const gz = await fs.readFile(fullPath);
				const buf = await gunzipAsync(gz);
				const parsed = JSON.parse(buf.toString('utf-8')) as CacheEnvelope<{
					tables?: DbExplorerTable[];
					views?: DbExplorerViewDef[];
				}>;
				if (parsed?.version === CACHE_VERSION && typeof parsed.key === 'string') {
					mergeExplorerObjects(parsed.key, parsed.data);
				}
			} catch {
				// skip unreadable/corrupt file
			}
		}

		for (const file of tblListFiles) {
			try {
				const fullPath = path.resolve(dir, path.basename(file));
				const gz = await fs.readFile(fullPath);
				const buf = await gunzipAsync(gz);
				const parsed = JSON.parse(buf.toString('utf-8')) as CacheEnvelope<DbMigrationTableSummary[]>;
				if (parsed?.version === CACHE_VERSION && typeof parsed.key === 'string') {
					mergeTableSummaries(parsed.key, parsed.data);
				}
			} catch {
				// skip unreadable/corrupt file
			}
		}

		for (const file of sqlCatFiles) {
			try {
				const fullPath = path.resolve(dir, path.basename(file));
				const gz = await fs.readFile(fullPath);
				const buf = await gunzipAsync(gz);
				const parsed = JSON.parse(buf.toString('utf-8')) as CacheEnvelope<DbExplorerCachedSqlCatalog>;
				if (parsed?.version === CACHE_VERSION && parsed.data) {
					mergeSqlCatalog(parsed.data);
				}
			} catch {
				// skip unreadable/corrupt file
			}
		}
	} catch {
		// ignore missing cache dir
	}

	// 2. Overlay any in-memory entries (in case a write is still in flight)
	const rootPrefix = `${resolveWorkspaceRoot(dataDir)}::`;
	const expObjsMemPrefix = `${rootPrefix}exp-objs::`;
	const tblListMemPrefix = `${rootPrefix}tbl-list::`;
	const sqlCatMemPrefix = `${rootPrefix}sql-cat::`;
	for (const [memKey, env] of memoryCache.entries()) {
		if (!env || env.version !== CACHE_VERSION) continue;
		if (memKey.startsWith(expObjsMemPrefix)) {
			mergeExplorerObjects(
				env.key,
				env.data as { tables?: DbExplorerTable[]; views?: DbExplorerViewDef[] }
			);
		} else if (memKey.startsWith(tblListMemPrefix)) {
			mergeTableSummaries(env.key, env.data as DbMigrationTableSummary[]);
		} else if (memKey.startsWith(sqlCatMemPrefix)) {
			mergeSqlCatalog(env.data as DbExplorerCachedSqlCatalog);
		}
	}

	return Array.from(entriesMap.values())
		.filter((e) => e.tables.size > 0 || e.views.size > 0)
		.map((e) => ({
			connectionId: e.connectionId,
			database: e.database,
			tables: Array.from(e.tables.values()),
			views: Array.from(e.views.values())
		}));
}

/**
 * Clears cached catalog/table schemas when the user clicks Refresh.
 * If database & table are omitted, clears every cached entry for the connectionId.
 */
export async function invalidateConnectionSchemaCache(
	connectionId: string,
	database?: string,
	dataDir?: string
): Promise<void> {
	const prefixKey = `${resolveWorkspaceRoot(dataDir)}::`;
	for (const memKey of Array.from(memoryCache.keys())) {
		if (!memKey.startsWith(prefixKey)) continue;
		const env = memoryCache.get(memKey);
		if (!env) continue;
		const matchesConn =
			env.key === connectionId || env.key.startsWith(`${connectionId}::`);
		const matchesDb = !database || env.key === connectionId || env.key.startsWith(`${connectionId}::${database}`);
		if (matchesConn && matchesDb) {
			memoryCache.delete(memKey);
		}
	}

	try {
		const dir = getCacheDir(dataDir);
		const files = await fs.readdir(dir).catch(() => [] as string[]);
		for (const file of files) {
			if (!file.endsWith('.json.gz')) continue;
			const fullPath = path.resolve(dir, path.basename(file));
			try {
				const gz = await fs.readFile(fullPath);
				const buf = await gunzipAsync(gz);
				const parsed = JSON.parse(buf.toString('utf-8')) as CacheEnvelope<unknown>;
				const key = parsed?.key || '';
				const matchesConn = key === connectionId || key.startsWith(`${connectionId}::`);
				const matchesDb =
					!database || key === connectionId || key.startsWith(`${connectionId}::${database}`);
				if (matchesConn && matchesDb) {
					await fs.rm(fullPath, { force: true });
				}
			} catch {
				// skip unreadable/corrupt file
			}
		}
	} catch {
		// ignore missing dir
	}
}
