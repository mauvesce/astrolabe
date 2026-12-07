import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import util from 'node:util';
import zlib from 'node:zlib';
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
		throw new Error('Cache path escapes workspace root.');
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
		throw new Error('Invalid cache file path.');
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
