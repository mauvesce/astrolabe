import fs from 'node:fs/promises';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import type {
	DbExplorerCopyScript,
	DbExplorerCustomFrom,
	DbExplorerSavedQuery
} from '$lib/types/db-explorer';
import type { ExportQueryDefinition } from '$lib/types/workspace';
import { formatCopyScriptName } from '$lib/utils/db-explorer-copy';
import { resolveWorkspaceRoot } from '../workspace/config';

export interface ExplorerPreferences {
	visibleDatabases: Record<string, string[]>;
	migratedLegacyExports?: boolean;
}

const writeLocks = new Map<string, Promise<unknown>>();

function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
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

function getExplorerRoot(dataDir?: string): string {
	const root = resolveWorkspaceRoot(dataDir);
	const explorerDir = path.resolve(root, 'explorer');
	const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
	if (!explorerDir.startsWith(normalizedRoot)) {
		throw new Error(i18n.srv_dbe_store_escape());
	}
	return explorerDir;
}

function resolveConfined(baseDir: string, ...segments: string[]): string {
	const target = path.resolve(baseDir, ...segments);
	const normalizedBase = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
	if (target !== baseDir && !target.startsWith(normalizedBase)) {
		throw new Error(i18n.srv_dbe_store_traversal());
	}
	return target;
}

function sanitizeId(raw: string): string {
	const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 64);
	if (!cleaned) throw new Error(i18n.srv_dbe_invalid_ident());
	return cleaned;
}

function slugifyName(name: string): string {
	return (
		name
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 64) || 'custom_from'
	);
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
	try {
		const raw = await fs.readFile(filePath, 'utf-8');
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

async function writeJsonFile(filePath: string, payload: unknown): Promise<void> {
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
}

// ---------- Custom Froms (local virtual joins saved on disk) ----------

export async function listCustomFroms(dataDir?: string): Promise<DbExplorerCustomFrom[]> {
	const base = getExplorerRoot(dataDir);
	const fromsDir = resolveConfined(base, 'froms');
	try {
		const entries = await fs.readdir(fromsDir, { withFileTypes: true });
		const items: DbExplorerCustomFrom[] = [];
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
			const jsonPath = resolveConfined(fromsDir, path.basename(entry.name));
			try {
				const raw = await fs.readFile(jsonPath, 'utf-8');
				const parsed = JSON.parse(raw) as DbExplorerCustomFrom;
				if (parsed?.id && parsed?.name) {
					items.push(parsed);
				}
			} catch {
				// skip malformed file
			}
		}
		items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
		return items;
	} catch {
		return [];
	}
}

export async function saveCustomFrom(
	item: DbExplorerCustomFrom,
	dataDir?: string
): Promise<DbExplorerCustomFrom> {
	const safeId = sanitizeId(item.id);
	const slug = slugifyName(item.name);
	const base = getExplorerRoot(dataDir);
	const fromsDir = resolveConfined(base, 'froms');
	const sqlFilename = `${slug}__${safeId}.sql`;
	const metaFilename = `${safeId}.json`;
	const sqlPath = resolveConfined(fromsDir, sqlFilename);
	const metaPath = resolveConfined(fromsDir, metaFilename);
	const displayFilePath = `explorer/froms/${sqlFilename}`;

	const normalized: DbExplorerCustomFrom = {
		...item,
		id: safeId,
		name: item.name.trim(),
		description: item.description?.trim() || '',
		sql: item.sql.trim(),
		filePath: displayFilePath,
		updatedAt: new Date().toISOString()
	};

	await withLock(`cf:${base}:${safeId}`, async () => {
		await fs.mkdir(fromsDir, { recursive: true });
		// Remove any previous .sql file for the same id if renamed
		const existing = await readJsonFile<DbExplorerCustomFrom | null>(metaPath, null);
		if (existing?.filePath) {
			const prevBase = path.basename(existing.filePath);
			if (prevBase && prevBase !== sqlFilename && prevBase.endsWith('.sql')) {
				const prevSqlPath = resolveConfined(fromsDir, prevBase);
				await fs.rm(prevSqlPath, { force: true }).catch(() => {});
			}
		}
		const sqlHeader = [
			`-- Custom From: ${normalized.name}`,
			normalized.description ? `-- Description: ${normalized.description}` : null,
			`-- Connection: ${normalized.connectionId} / ${normalized.database}`,
			''
		]
			.filter((l) => l !== null)
			.join('\n');
		await fs.writeFile(sqlPath, `${sqlHeader}${normalized.sql}\n`, 'utf-8');
		await writeJsonFile(metaPath, normalized);
	});

	return normalized;
}

export async function deleteCustomFrom(id: string, dataDir?: string): Promise<void> {
	const safeId = sanitizeId(id);
	const base = getExplorerRoot(dataDir);
	const fromsDir = resolveConfined(base, 'froms');
	const metaPath = resolveConfined(fromsDir, `${safeId}.json`);

	await withLock(`cf:${base}:${safeId}`, async () => {
		const existing = await readJsonFile<DbExplorerCustomFrom | null>(metaPath, null);
		if (existing?.filePath) {
			const prevBase = path.basename(existing.filePath);
			if (prevBase && prevBase.endsWith('.sql')) {
				const prevSqlPath = resolveConfined(fromsDir, prevBase);
				await fs.rm(prevSqlPath, { force: true }).catch(() => {});
			}
		}
		await fs.rm(metaPath, { force: true }).catch(() => {});
	});
}

// ---------- Saved SQL Queries ----------

async function readLegacyExportQueries(dataDir?: string): Promise<ExportQueryDefinition[]> {
	const root = resolveWorkspaceRoot(dataDir);
	const exportsDir = resolveConfined(root, 'exports');
	try {
		const entries = await fs.readdir(exportsDir, { withFileTypes: true });
		const out: ExportQueryDefinition[] = [];
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
			const fp = resolveConfined(exportsDir, path.basename(entry.name));
			try {
				const raw = await fs.readFile(fp, 'utf-8');
				const parsed = JSON.parse(raw) as ExportQueryDefinition;
				if (parsed?.id && parsed?.name) {
					out.push(parsed);
				}
			} catch {
				// skip malformed legacy file
			}
		}
		return out;
	} catch {
		return [];
	}
}

export function savedQueryToExportDefinition(sq: DbExplorerSavedQuery): ExportQueryDefinition {
	return {
		id: sq.id,
		workspaceId: sq.workspaceId,
		name: sq.name,
		connectionId: sq.connectionId,
		database: sq.database || undefined,
		sql: sq.sql,
		params: Array.isArray(sq.params) ? sq.params : [],
		columnWidths: Array.isArray(sq.columnWidths) ? sq.columnWidths : [],
		sheetField: sq.sheetField ?? 'sheet',
		sheetName: sq.sheetName || sq.name || 'Sheet1',
		format: sq.format ?? 'xlsx',
		timeoutMs: sq.timeoutMs && sq.timeoutMs > 0 ? sq.timeoutMs : 30000,
		limit: sq.limit !== undefined && sq.limit >= 0 ? sq.limit : 10000,
		defaultFilename:
			sq.defaultFilename?.trim() ||
			sq.name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
				.replace(/^_+|_+$/g, '') ||
			'query_export',
		...(sq.zipConfig ? { zipConfig: sq.zipConfig } : {})
	};
}

export async function listSavedQueries(dataDir?: string): Promise<DbExplorerSavedQuery[]> {
	const base = getExplorerRoot(dataDir);
	const filePath = resolveConfined(base, 'saved-queries.json');
	const items = await readJsonFile<DbExplorerSavedQuery[]>(filePath, []);
	const list = Array.isArray(items) ? items : [];

	const prefs = await loadExplorerPreferences(dataDir);
	if (!prefs.migratedLegacyExports) {
		const legacy = await readLegacyExportQueries(dataDir);
		let merged = list;
		if (legacy.length > 0) {
			const existingIds = new Set(list.map((q) => q.id));
			const migrated: DbExplorerSavedQuery[] = [];
			for (const eq of legacy) {
				if (existingIds.has(eq.id)) continue;
				migrated.push({
					id: eq.id,
					workspaceId: eq.workspaceId,
					name: eq.name,
					connectionId: eq.connectionId,
					database: eq.database || '',
					sql: eq.sql || '',
					params: Array.isArray(eq.params) ? eq.params : [],
					columnWidths: Array.isArray(eq.columnWidths) ? eq.columnWidths : [],
					sheetField: eq.sheetField,
					sheetName: eq.sheetName,
					format: eq.format,
					timeoutMs: eq.timeoutMs,
					limit: eq.limit,
					defaultFilename: eq.defaultFilename,
					...(eq.zipConfig ? { zipConfig: eq.zipConfig } : {}),
					updatedAt: new Date().toISOString()
				});
			}
			if (migrated.length > 0) {
				merged = [...list, ...migrated];
				await withLock(`sq:${base}`, async () => {
					await writeJsonFile(filePath, merged);
				});
			}
		}
		await withLock(`prefs:${base}`, async () => {
			const prefsPath = resolveConfined(base, 'preferences.json');
			const current = await loadExplorerPreferences(dataDir);
			current.migratedLegacyExports = true;
			await writeJsonFile(prefsPath, current);
		});
		return merged;
	}

	return list;
}

export async function upsertSavedQuery(
	item: DbExplorerSavedQuery,
	dataDir?: string
): Promise<DbExplorerSavedQuery> {
	const safeId = sanitizeId(item.id);
	const base = getExplorerRoot(dataDir);
	const filePath = resolveConfined(base, 'saved-queries.json');
	const normalized: DbExplorerSavedQuery = {
		...item,
		id: safeId,
		name: item.name.trim(),
		updatedAt: new Date().toISOString()
	};

	await withLock(`sq:${base}`, async () => {
		const list = await listSavedQueries(dataDir);
		const idx = list.findIndex((q) => q.id === safeId);
		if (idx >= 0) {
			list[idx] = normalized;
		} else {
			list.unshift(normalized);
		}
		await writeJsonFile(filePath, list);
	});

	return normalized;
}

export async function duplicateSavedQuery(
	id: string,
	dataDir?: string
): Promise<DbExplorerSavedQuery> {
	const safeId = sanitizeId(id);
	const list = await listSavedQueries(dataDir);
	const source = list.find((q) => q.id === safeId);
	if (!source) {
		throw new Error(i18n.srv_dbe_saved_query_not_found({ id }));
	}
	const copy: DbExplorerSavedQuery = {
		...structuredClone(source),
		id: `sq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
		name: `${source.name} copy`,
		updatedAt: new Date().toISOString()
	};
	return upsertSavedQuery(copy, dataDir);
}

export async function deleteSavedQuery(id: string, dataDir?: string): Promise<void> {
	const safeId = sanitizeId(id);
	const base = getExplorerRoot(dataDir);
	const filePath = resolveConfined(base, 'saved-queries.json');

	await withLock(`sq:${base}`, async () => {
		const list = await listSavedQueries(dataDir);
		const next = list.filter((q) => q.id !== safeId);
		await writeJsonFile(filePath, next);
	});
}

// ---------- Explorer Preferences (per-connection visible databases) ----------

export async function loadExplorerPreferences(dataDir?: string): Promise<ExplorerPreferences> {
	const base = getExplorerRoot(dataDir);
	const filePath = resolveConfined(base, 'preferences.json');
	const raw = await readJsonFile<Partial<ExplorerPreferences>>(filePath, {});
	return {
		visibleDatabases:
			raw.visibleDatabases && typeof raw.visibleDatabases === 'object' ? raw.visibleDatabases : {},
		migratedLegacyExports: Boolean(raw.migratedLegacyExports)
	};
}

export async function saveVisibleDatabases(
	connectionId: string,
	visibleDatabases: string[],
	dataDir?: string
): Promise<void> {
	const safeConnId = sanitizeId(connectionId);
	if (safeConnId === '__proto__' || safeConnId === 'constructor' || safeConnId === 'prototype') {
		throw new Error(i18n.srv_dbe_invalid_conn_ident());
	}
	const base = getExplorerRoot(dataDir);
	const filePath = resolveConfined(base, 'preferences.json');
	await withLock(`prefs:${base}`, async () => {
		const prefs = await loadExplorerPreferences(dataDir);
		prefs.visibleDatabases[safeConnId] = Array.from(new Set(visibleDatabases.filter(Boolean)));
		await writeJsonFile(filePath, prefs);
	});
}

// ---------- Globally Available Copy Scripts (.mjs) ----------

function sanitizeCopyScriptFilename(raw: string): string {
	const baseName = path.basename(raw.trim());
	if (!baseName) {
		throw new Error(i18n.srv_dbe_copy_script_name_req());
	}
	const withExt = baseName.toLowerCase().endsWith('.mjs') ? baseName : `${baseName}.mjs`;
	const stem = withExt.slice(0, -4).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
	if (!stem) {
		throw new Error(i18n.srv_dbe_copy_script_name_invalid());
	}
	return `${stem.slice(0, 96)}.mjs`;
}

export async function listCopyScripts(dataDir?: string): Promise<DbExplorerCopyScript[]> {
	const base = getExplorerRoot(dataDir);
	const scriptsDir = resolveConfined(base, 'copy-scripts');
	try {
		const entries = await fs.readdir(scriptsDir, { withFileTypes: true });
		const items: DbExplorerCopyScript[] = [];
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.mjs')) continue;
			const filePath = resolveConfined(scriptsDir, path.basename(entry.name));
			try {
				const [content, stat] = await Promise.all([
					fs.readFile(filePath, 'utf-8'),
					fs.stat(filePath)
				]);
				items.push({
					id: entry.name,
					filename: entry.name,
					name: formatCopyScriptName(entry.name),
					content,
					updatedAt: stat.mtime.toISOString()
				});
			} catch {
				// skip unreadable script
			}
		}
		items.sort((a, b) => a.name.localeCompare(b.name));
		return items;
	} catch {
		return [];
	}
}

export async function saveCopyScript(
	filename: string,
	content: string,
	dataDir?: string
): Promise<DbExplorerCopyScript> {
	const safeFilename = sanitizeCopyScriptFilename(filename);
	const base = getExplorerRoot(dataDir);
	const scriptsDir = resolveConfined(base, 'copy-scripts');
	const filePath = resolveConfined(scriptsDir, safeFilename);

	await withLock(`copy-script:${base}:${safeFilename}`, async () => {
		await fs.mkdir(scriptsDir, { recursive: true });
		await fs.writeFile(filePath, content, 'utf-8');
	});

	return {
		id: safeFilename,
		filename: safeFilename,
		name: formatCopyScriptName(safeFilename),
		content,
		updatedAt: new Date().toISOString()
	};
}

export async function deleteCopyScript(filename: string, dataDir?: string): Promise<void> {
	const safeFilename = sanitizeCopyScriptFilename(filename);
	const base = getExplorerRoot(dataDir);
	const scriptsDir = resolveConfined(base, 'copy-scripts');
	const filePath = resolveConfined(scriptsDir, safeFilename);

	await withLock(`copy-script:${base}:${safeFilename}`, async () => {
		await fs.rm(filePath, { force: true }).catch(() => {});
	});
}
