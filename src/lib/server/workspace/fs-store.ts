import fs from 'node:fs/promises';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import {
	readAppConfig,
	resolveWorkspaceRoot,
	tryResolveWorkspaceRoot,
	writeAppConfig
} from './config';
import type {
	ApiDefinition,
	CommandScript,
	ConnectionDefinition,
	CredentialDefinition,
	EndpointDefinition,
	ExportPreviewResponse,
	ExportQueryDefinition,
	ExportWorkspace,
	ImporterPreset,
	QueryDefinition,
	ScenarioDefinition,
	SyncWorkspace,
	WorkspaceData,
	WorkspaceSettings
} from '$lib/types/workspace';

export interface CredentialCacheEntry {
	queryId: string;
	params: Record<string, string>;
	values: Record<string, string>;
	cachedAt: string;
	availableTags?: string[];
	selectedTag?: string;
	taggedValues?: Record<string, Record<string, string>>;
}

export interface CredentialCacheFile {
	credentialId: string;
	cachedAt: string | null;
	values: Record<string, string> | null;
	availableTags?: string[];
	selectedTag?: string;
	taggedValues?: Record<string, Record<string, string>>;
	activeParamsKey?: string;
	entries?: Record<string, CredentialCacheEntry>;
}

function getWorkspaceRoot(customDir?: string): string {
	return resolveWorkspaceRoot(customDir);
}

function slugify(name: string): string {
	return (
		name
			.toLowerCase()
			.trim()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/(^-|-$)/g, '') || 'item'
	);
}

function uid(): string {
	return Math.random().toString(36).slice(2, 7);
}

function assertSafeName(name: string): string {
	const cleaned = path.basename(name);
	if (!cleaned || cleaned.includes('..') || cleaned.includes('/') || cleaned.includes('\\')) {
		throw new Error(i18n.srv_fs_invalid_filename({ name }));
	}
	return cleaned;
}

function resolveInside(root: string, ...segments: string[]): string {
	const target = path.resolve(root, ...segments);
	const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
	if (target !== root && !target.startsWith(normalizedRoot)) {
		throw new Error(i18n.srv_fs_path_traversal());
	}
	return target;
}

export function buildCredentialCacheKey(
	queryId: string,
	params: Record<string, string> = {}
): string {
	const normalized: Record<string, string> = {};
	for (const key of Object.keys(params).sort()) {
		normalized[key] = String(params[key] ?? '');
	}
	return `${queryId}::${JSON.stringify(normalized)}`;
}

const writeLocks = new Map<string, Promise<unknown>>();

async function withWriteLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const prev = writeLocks.get(key) ?? Promise.resolve();
	const next = prev.then(fn, fn);
	writeLocks.set(key, next);
	try {
		return await next;
	} finally {
		if (writeLocks.get(key) === next) {
			writeLocks.delete(key);
		}
	}
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
	const seen = new Set<string>();
	const out: T[] = [];
	for (const item of items) {
		if (!item?.id || seen.has(item.id)) continue;
		seen.add(item.id);
		out.push(item);
	}
	return out;
}

async function ensureDir(dir: string): Promise<void> {
	await fs.mkdir(dir, { recursive: true });
}

async function readJson<T>(filePath: string, fallback: T): Promise<T> {
	try {
		const raw = await fs.readFile(filePath, 'utf-8');
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
	await ensureDir(path.dirname(filePath));
	await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

async function listJsonFiles<T>(dirPath: string): Promise<Array<{ file: string; data: T }>> {
	try {
		const entries = await fs.readdir(dirPath, { withFileTypes: true });
		const out: Array<{ file: string; data: T }> = [];
		for (const entry of entries) {
			if (entry.isFile() && entry.name.endsWith('.json')) {
				const raw = await fs.readFile(path.join(dirPath, entry.name), 'utf-8');
				out.push({ file: entry.name, data: JSON.parse(raw) as T });
			}
		}
		return out;
	} catch {
		return [];
	}
}

async function listScripts(dirPath: string, kind: 'command' | 'shared'): Promise<CommandScript[]> {
	try {
		const entries = await fs.readdir(dirPath, { withFileTypes: true });
		const out: CommandScript[] = [];
		for (const entry of entries) {
			if (entry.isFile() && entry.name.endsWith('.mjs')) {
				const code = await fs.readFile(path.join(dirPath, entry.name), 'utf-8');
				out.push({
					name: entry.name.replace(/\.mjs$/, ''),
					filename: entry.name,
					kind,
					code
				});
			}
		}
		return out.sort((a, b) => a.name.localeCompare(b.name));
	} catch {
		return [];
	}
}

export async function loadWorkspace(dataDir?: string): Promise<WorkspaceData> {
	const appSettings = await readAppConfig();
	const effectiveDataDir = dataDir?.trim() || appSettings.dataDir?.trim() || '';
	const settings: WorkspaceSettings = {
		...appSettings,
		dataDir: effectiveDataDir
	};

	const root = tryResolveWorkspaceRoot(effectiveDataDir);
	if (!root) {
		return {
			settings,
			apis: [],
			credentials: [],
			queries: [],
			exportWorkspaces: [{ id: 'ew_default', name: 'Operations Reports' }],
			exportQueries: [],
			importerPresets: [],
			connections: [],
			scenarios: [],
			commands: [],
			sharedHelpers: [],
			syncWorkspaces: [],
			aiGuide: ''
		};
	}

	let aiGuide = '';
	try {
		aiGuide = await fs.readFile(resolveInside(root, 'AI_GUIDE.md'), 'utf-8');
	} catch {
		aiGuide = '';
	}

	const connFiles = await listJsonFiles<ConnectionDefinition>(resolveInside(root, 'connections'));
	const connections = connFiles.map((x) => x.data);

	const queryFiles = await listJsonFiles<QueryDefinition>(resolveInside(root, 'queries'));
	const queries = queryFiles.map((x) => x.data);

	const exportWorkspaceFiles = await listJsonFiles<ExportWorkspace>(
		resolveInside(root, 'export-workspaces')
	);
	let exportWorkspaces = dedupeById(exportWorkspaceFiles.map((x) => x.data)).sort((a, b) =>
		a.name.localeCompare(b.name)
	);
	if (exportWorkspaces.length === 0) {
		exportWorkspaces = [{ id: 'ew_default', name: 'Operations Reports' }];
	}
	const defaultExportWorkspaceId = exportWorkspaces[0].id;

	const exportQueryFiles = await listJsonFiles<ExportQueryDefinition>(
		resolveInside(root, 'exports')
	);
	const exportQueries = await Promise.all(
		exportQueryFiles.map(async (x) => {
			const cachedPreview = await readExportPreviewCache(x.data.id, dataDir);
			return {
				...x.data,
				workspaceId: x.data.workspaceId || defaultExportWorkspaceId,
				...(cachedPreview ? { cachedPreview } : {})
			};
		})
	);
	exportQueries.sort((a, b) => a.name.localeCompare(b.name));

	const apis: ApiDefinition[] = [];
	const credentials: CredentialDefinition[] = [];
	const scenarios: ScenarioDefinition[] = [];

	const apisDir = resolveInside(root, 'apis');
	try {
		const apiDirs = await fs.readdir(apisDir, { withFileTypes: true });
		for (const dir of apiDirs) {
			if (!dir.isDirectory()) continue;
			const apiFolder = resolveInside(apisDir, dir.name);
			const apiJson = await readJson<ApiDefinition | null>(path.join(apiFolder, 'api.json'), null);
			if (!apiJson) continue;
			apis.push({ ...apiJson, slug: apiJson.slug || dir.name });

			const creds = await readJson<CredentialDefinition[]>(
				path.join(apiFolder, 'credentials.json'),
				[]
			);
			for (const c of creds) {
				if (c.source === 'query') {
					const cacheData = await readCredentialCache(c.id, dataDir);
					const paramKey = buildCredentialCacheKey(c.queryConfig.queryId, c.queryConfig.params);
					const matchedEntry = cacheData?.entries?.[paramKey];
					if (matchedEntry) {
						credentials.push({
							...c,
							queryConfig: {
								...c.queryConfig,
								cachedValues: matchedEntry.values,
								cachedAt: matchedEntry.cachedAt,
								...(matchedEntry.availableTags ? { availableTags: matchedEntry.availableTags } : {}),
								...(matchedEntry.selectedTag && !c.queryConfig.tag
									? { tag: matchedEntry.selectedTag }
									: {}),
								...(matchedEntry.taggedValues ? { taggedValues: matchedEntry.taggedValues } : {})
							}
						});
						continue;
					}
					if (
						cacheData?.values &&
						(!cacheData.activeParamsKey || cacheData.activeParamsKey === paramKey)
					) {
						credentials.push({
							...c,
							queryConfig: {
								...c.queryConfig,
								cachedValues: cacheData.values,
								cachedAt: cacheData.cachedAt ?? c.queryConfig.cachedAt,
								...(cacheData.availableTags ? { availableTags: cacheData.availableTags } : {}),
								...(cacheData.selectedTag && !c.queryConfig.tag
									? { tag: cacheData.selectedTag }
									: {}),
								...(cacheData.taggedValues ? { taggedValues: cacheData.taggedValues } : {})
							}
						});
						continue;
					}
				}
				credentials.push(c);
			}

			const scenFiles = await listJsonFiles<ScenarioDefinition>(path.join(apiFolder, 'scenarios'));
			for (const sf of scenFiles) {
				scenarios.push(sf.data);
			}
		}
	} catch {
		// apis directory may not exist yet
	}

	const commands = await listScripts(resolveInside(root, 'commands'), 'command');
	const sharedHelpers = await listScripts(resolveInside(root, 'shared'), 'shared');
	const syncFiles = await listJsonFiles<SyncWorkspace>(resolveInside(root, 'sync'));
	const syncWorkspaces = syncFiles.map((x) => x.data);
	const importerPresetFiles = await listJsonFiles<ImporterPreset>(
		resolveInside(root, 'importer-presets')
	);
	const importerPresets = dedupeById(importerPresetFiles.map((x) => x.data)).sort((a, b) =>
		a.name.localeCompare(b.name)
	);

	return {
		settings,
		apis: dedupeById(apis),
		credentials: dedupeById(credentials),
		queries: dedupeById(queries),
		exportWorkspaces,
		exportQueries: dedupeById(exportQueries),
		importerPresets,
		connections: dedupeById(connections),
		scenarios: dedupeById(scenarios),
		commands,
		sharedHelpers,
		syncWorkspaces: dedupeById(syncWorkspaces),
		aiGuide
	};
}

export async function saveSettings(settings: WorkspaceSettings): Promise<WorkspaceSettings> {
	const saved = await writeAppConfig(settings);
	if (saved.dataDir) {
		const root = resolveWorkspaceRoot(saved.dataDir);
		await ensureDir(root);
	}
	return saved;
}

// ---------- APIs ----------

export async function saveApi(api: ApiDefinition, dataDir?: string): Promise<void> {
	const slug = assertSafeName(api.slug || slugify(api.name));
	return withWriteLock(`api:${slug}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		await writeJson(resolveInside(root, 'apis', slug, 'api.json'), { ...api, slug });
	});
}

export async function duplicateApi(
	sourceApiId: string,
	newName?: string,
	dataDir?: string
): Promise<ApiDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const source = workspace.apis.find((a) => a.id === sourceApiId);
	if (!source) {
		throw new Error(i18n.srv_fs_api_not_found({ id: sourceApiId }));
	}
	const targetName = newName?.trim() || `${source.name} Copy`;
	const baseSlug = slugify(targetName);
	let slug = baseSlug;
	let suffix = 2;
	while (workspace.apis.some((a) => a.slug === slug)) {
		slug = `${baseSlug}-${suffix++}`;
	}
	const copy: ApiDefinition = {
		...structuredClone(source),
		id: `api_${uid()}`,
		slug,
		name: targetName,
		endpoints: source.endpoints.map((ep) => ({
			...structuredClone(ep),
			id: `ep_${uid()}`
		}))
	};
	await saveApi(copy, dataDir);

	const sourceCreds = workspace.credentials.filter((c) => c.api === source.id);
	const copiedCreds: CredentialDefinition[] = sourceCreds.map((c) => ({
		...structuredClone(c),
		id: `c_${uid()}`,
		api: copy.id,
		queryConfig: {
			...structuredClone(c.queryConfig),
			cachedValues: null,
			cachedAt: null
		}
	}));
	await saveApiCredentials(copy.slug, copiedCreds, dataDir);
	return copy;
}

export async function deleteApi(apiId: string, dataDir?: string): Promise<void> {
	const workspace = await loadWorkspace(dataDir);
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) return;
	const root = getWorkspaceRoot(dataDir);
	const folder = resolveInside(root, 'apis', assertSafeName(api.slug));
	await fs.rm(folder, { recursive: true, force: true });
	for (const cred of workspace.credentials.filter((c) => c.api === api.id)) {
		await clearCredentialCache(cred.id, dataDir);
	}
}

// ---------- Endpoints ----------

export async function saveEndpoint(
	apiId: string,
	endpoint: EndpointDefinition,
	dataDir?: string
): Promise<ApiDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) {
		throw new Error(i18n.srv_fs_api_not_found({ id: apiId }));
	}
	const idx = api.endpoints.findIndex((e) => e.id === endpoint.id);
	if (idx >= 0) {
		api.endpoints[idx] = endpoint;
	} else {
		api.endpoints.push(endpoint);
	}
	await saveApi(api, dataDir);
	return api;
}

export async function duplicateEndpoint(
	apiId: string,
	endpointId: string,
	dataDir?: string
): Promise<{ api: ApiDefinition; endpoint: EndpointDefinition }> {
	const workspace = await loadWorkspace(dataDir);
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) {
		throw new Error(i18n.srv_fs_api_not_found({ id: apiId }));
	}
	const source = api.endpoints.find((e) => e.id === endpointId);
	if (!source) {
		throw new Error(i18n.srv_fs_endpoint_not_found({ id: endpointId }));
	}
	const copy: EndpointDefinition = {
		...structuredClone(source),
		id: `ep_${uid()}`,
		name: `${source.name} copy`
	};
	api.endpoints.push(copy);
	await saveApi(api, dataDir);
	return { api, endpoint: copy };
}

export async function deleteEndpoint(
	apiId: string,
	endpointId: string,
	dataDir?: string
): Promise<ApiDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) {
		throw new Error(i18n.srv_fs_api_not_found({ id: apiId }));
	}
	api.endpoints = api.endpoints.filter((e) => e.id !== endpointId);
	await saveApi(api, dataDir);
	return api;
}

// ---------- Credentials & Parameter-Keyed Cache ----------

export async function saveApiCredentials(
	apiSlug: string,
	credentials: CredentialDefinition[],
	dataDir?: string
): Promise<void> {
	const slug = assertSafeName(apiSlug);
	return withWriteLock(`creds:${slug}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		await writeJson(resolveInside(root, 'apis', slug, 'credentials.json'), credentials);
	});
}

export async function duplicateCredential(
	apiId: string,
	credentialId: string,
	dataDir?: string
): Promise<CredentialDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) throw new Error(i18n.srv_fs_api_not_found({ id: apiId }));
	const apiCreds = workspace.credentials.filter((c) => c.api === api.id);
	const source = apiCreds.find((c) => c.id === credentialId);
	if (!source) throw new Error(i18n.srv_fs_cred_not_found({ id: credentialId }));
	const copy: CredentialDefinition = {
		...structuredClone(source),
		id: `c_${uid()}`,
		name: `${source.name} copy`
	};
	apiCreds.push(copy);
	await saveApiCredentials(api.slug, apiCreds, dataDir);
	return copy;
}

export async function deleteCredential(
	apiId: string,
	credentialId: string,
	dataDir?: string
): Promise<void> {
	const workspace = await loadWorkspace(dataDir);
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) throw new Error(i18n.srv_fs_api_not_found({ id: apiId }));
	const remaining = workspace.credentials.filter(
		(c) => c.api === api.id && c.id !== credentialId
	);
	await saveApiCredentials(api.slug, remaining, dataDir);
	await clearCredentialCache(credentialId, dataDir);
}

export async function readCredentialCache(
	credentialId: string,
	dataDir?: string
): Promise<CredentialCacheFile | null> {
	const root = getWorkspaceRoot(dataDir);
	const cachePath = resolveInside(root, 'cache', `${assertSafeName(credentialId)}.json`);
	return readJson<CredentialCacheFile | null>(cachePath, null);
}

export async function readCredentialCacheForParams(
	credentialId: string,
	queryId: string,
	params: Record<string, string>,
	dataDir?: string
): Promise<CredentialCacheEntry | null> {
	const cache = await readCredentialCache(credentialId, dataDir);
	if (!cache) return null;
	const key = buildCredentialCacheKey(queryId, params);
	if (cache.entries?.[key]) {
		return cache.entries[key];
	}
	if (cache.values && cache.cachedAt && (!cache.activeParamsKey || cache.activeParamsKey === key)) {
		return {
			queryId,
			params,
			values: cache.values,
			cachedAt: cache.cachedAt
		};
	}
	return null;
}

export async function writeCredentialCache(
	credentialId: string,
	values: Record<string, string> | null,
	cachedAt: string | null,
	dataDir?: string,
	meta?: {
		queryId?: string;
		params?: Record<string, string>;
		availableTags?: string[];
		selectedTag?: string;
		taggedValues?: Record<string, Record<string, string>>;
	}
): Promise<void> {
	const safeId = assertSafeName(credentialId);
	return withWriteLock(`cache:${safeId}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const cachePath = resolveInside(root, 'cache', `${safeId}.json`);
		if (!values) {
			await fs.rm(cachePath, { force: true });
			return;
		}
		const existing = await readJson<CredentialCacheFile | null>(cachePath, null);
		const entries: Record<string, CredentialCacheEntry> = { ...(existing?.entries ?? {}) };
		let activeParamsKey = existing?.activeParamsKey;

		if (meta?.queryId) {
			activeParamsKey = buildCredentialCacheKey(meta.queryId, meta.params ?? {});
			entries[activeParamsKey] = {
				queryId: meta.queryId,
				params: { ...(meta.params ?? {}) },
				values,
				cachedAt: cachedAt ?? new Date().toISOString(),
				...(meta.availableTags ? { availableTags: meta.availableTags } : {}),
				...(meta.selectedTag ? { selectedTag: meta.selectedTag } : {}),
				...(meta.taggedValues ? { taggedValues: meta.taggedValues } : {})
			};
		}

		const next: CredentialCacheFile = {
			credentialId: safeId,
			cachedAt,
			values,
			...(meta?.availableTags ? { availableTags: meta.availableTags } : {}),
			...(meta?.selectedTag ? { selectedTag: meta.selectedTag } : {}),
			...(meta?.taggedValues ? { taggedValues: meta.taggedValues } : {}),
			...(activeParamsKey ? { activeParamsKey } : {}),
			...(Object.keys(entries).length > 0 ? { entries } : {})
		};
		await writeJson(cachePath, next);
	});
}

export async function clearCredentialCache(
	credentialId: string,
	dataDir?: string,
	onlyParamsKey?: string
): Promise<void> {
	const safeId = assertSafeName(credentialId);
	return withWriteLock(`cache:${safeId}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const cachePath = resolveInside(root, 'cache', `${safeId}.json`);
		if (!onlyParamsKey) {
			await fs.rm(cachePath, { force: true });
			return;
		}
		const existing = await readJson<CredentialCacheFile | null>(cachePath, null);
		if (!existing) return;
		if (existing.entries) {
			delete existing.entries[onlyParamsKey];
		}
		if (existing.activeParamsKey === onlyParamsKey) {
			existing.values = null;
			existing.cachedAt = null;
			delete existing.activeParamsKey;
		}
		if (!existing.entries || Object.keys(existing.entries).length === 0) {
			await fs.rm(cachePath, { force: true });
			return;
		}
		await writeJson(cachePath, existing);
	});
}

// ---------- Connections ----------

export async function saveConnection(
	conn: ConnectionDefinition,
	dataDir?: string,
	previousId?: string
): Promise<void> {
	const lockKey = previousId && previousId !== conn.id ? `conn:${previousId}:${conn.id}` : `conn:${conn.id}`;
	return withWriteLock(lockKey, async () => {
		const cleanId = conn.id.trim();
		if (!cleanId || !/^[A-Za-z0-9_.-]+$/.test(cleanId)) {
			throw new Error(i18n.srv_fs_conn_id_chars());
		}
		conn.id = cleanId;

		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'connections');
		await ensureDir(dir);
		const existing = await listJsonFiles<ConnectionDefinition>(dir);

		const oldId = previousId?.trim();
		if (oldId && oldId !== cleanId) {
			const collision = existing.find((item) => item.data.id === cleanId);
			if (collision) {
				throw new Error(i18n.srv_fs_conn_id_duplicate({ id: cleanId }));
			}
		}

		if (conn.type === 'ssh') {
			const viaId = conn.via?.trim() || '';
			conn.via = viaId || undefined;
			if (viaId) {
				if (viaId === cleanId || (oldId && viaId === oldId)) {
					throw new Error(i18n.srv_fs_ssh_self_jump());
				}
				const sshById = new Map<string, ConnectionDefinition>();
				for (const item of existing) {
					if (item.data.type === 'ssh' && item.data.id !== cleanId && item.data.id !== oldId) {
						sshById.set(item.data.id, item.data);
					}
				}
				sshById.set(cleanId, conn);
				const seen = new Set<string>([cleanId]);
				let cursor: string | undefined = viaId;
				while (cursor) {
					if (seen.has(cursor)) {
						throw new Error(i18n.srv_fs_ssh_jump_cycle());
					}
					seen.add(cursor);
					const next = sshById.get(cursor);
					cursor = next?.type === 'ssh' ? next.via?.trim() : undefined;
				}
			}
		}

		for (const item of existing) {
			if (item.data.id === cleanId || (oldId && item.data.id === oldId)) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}

		const filename = `${conn.type}-${slugify(conn.name || cleanId)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), conn);

		// Cascade renamed connection ID across DB/SSH tunnels, queries, credentials, and scenarios
		if (oldId && oldId !== cleanId) {
			for (const item of existing) {
				if (item.data.id === oldId || item.data.id === cleanId) continue;
				if ((item.data.type === 'db' || item.data.type === 'ssh') && item.data.via === oldId) {
					item.data.via = cleanId;
					await writeJson(resolveInside(dir, item.file), item.data);
				}
			}

			const queriesDir = resolveInside(root, 'queries');
			const queries = await listJsonFiles<QueryDefinition>(queriesDir);
			for (const q of queries) {
				if (q.data.connectionId === oldId) {
					q.data.connectionId = cleanId;
					await writeJson(resolveInside(queriesDir, q.file), q.data);
				}
			}

			const exportsDir = resolveInside(root, 'exports');
			const exportsList = await listJsonFiles<ExportQueryDefinition>(exportsDir);
			for (const ex of exportsList) {
				if (ex.data.connectionId === oldId) {
					ex.data.connectionId = cleanId;
					await writeJson(resolveInside(exportsDir, ex.file), ex.data);
				}
			}

			const apisDir = resolveInside(root, 'apis');
			const apiDirs = await fs.readdir(apisDir, { withFileTypes: true }).catch(() => []);
			for (const entry of apiDirs) {
				if (!entry.isDirectory()) continue;
				const credsPath = resolveInside(apisDir, entry.name, 'credentials.json');
				const creds = await readJson<CredentialDefinition[]>(credsPath, []);
				let credsChanged = false;
				for (const c of creds) {
					if (c.via === oldId) {
						c.via = cleanId;
						credsChanged = true;
					}
				}
				if (credsChanged) {
					await writeJson(credsPath, creds);
				}

				const scenDir = resolveInside(apisDir, entry.name, 'scenarios');
				const scens = await listJsonFiles<ScenarioDefinition>(scenDir);
				for (const s of scens) {
					let scenChanged = false;
					for (const st of s.data.steps) {
						for (const act of st.then) {
							if (act.type === 'db' && act.connectionId === oldId) {
								act.connectionId = cleanId;
								scenChanged = true;
							}
						}
					}
					if (scenChanged) {
						await writeJson(resolveInside(scenDir, s.file), s.data);
					}
				}
			}
		}
	});
}

export async function duplicateConnectionFile(
	id: string,
	dataDir?: string
): Promise<ConnectionDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const source = workspace.connections.find((c) => c.id === id);
	if (!source) throw new Error(i18n.srv_fs_conn_not_found({ id }));
	const copy: ConnectionDefinition = {
		...structuredClone(source),
		id: `${source.type}_${uid()}`,
		name: `${source.name} copy`
	};
	await saveConnection(copy, dataDir);
	return copy;
}

export async function deleteConnectionFile(id: string, dataDir?: string): Promise<void> {
	return withWriteLock(`conn:${id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'connections');
		const existing = await listJsonFiles<ConnectionDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			} else if ((item.data.type === 'db' || item.data.type === 'ssh') && item.data.via === id) {
				if (item.data.type === 'db') {
					item.data.via = '';
				} else {
					delete item.data.via;
				}
				await writeJson(resolveInside(dir, item.file), item.data);
			}
		}
	});
}

// ---------- Queries ----------

export async function saveQuery(query: QueryDefinition, dataDir?: string): Promise<void> {
	return withWriteLock(`query:${query.id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'queries');
		await ensureDir(dir);
		const existing = await listJsonFiles<QueryDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === query.id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const filename = `${slugify(query.name || query.id)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), query);
	});
}

export async function duplicateQueryFile(id: string, dataDir?: string): Promise<QueryDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const source = workspace.queries.find((q) => q.id === id);
	if (!source) throw new Error(i18n.srv_fs_query_not_found({ id }));
	const copy: QueryDefinition = {
		...structuredClone(source),
		id: `q_${uid()}`,
		name: `${source.name} copy`
	};
	await saveQuery(copy, dataDir);
	return copy;
}

export async function deleteQueryFile(id: string, dataDir?: string): Promise<void> {
	return withWriteLock(`query:${id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'queries');
		const existing = await listJsonFiles<QueryDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
	});
}

// ---------- Scenarios ----------

export async function saveScenario(
	apiSlug: string,
	scenario: ScenarioDefinition,
	dataDir?: string
): Promise<void> {
	return withWriteLock(`scenario:${apiSlug}:${scenario.id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'apis', assertSafeName(apiSlug), 'scenarios');
		await ensureDir(dir);
		const existing = await listJsonFiles<ScenarioDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === scenario.id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const filename = `${slugify(scenario.name || scenario.id)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), scenario);
	});
}

export async function duplicateScenarioFile(
	apiSlug: string,
	scenarioId: string,
	dataDir?: string
): Promise<ScenarioDefinition> {
	const root = getWorkspaceRoot(dataDir);
	const dir = resolveInside(root, 'apis', assertSafeName(apiSlug), 'scenarios');
	const existing = await listJsonFiles<ScenarioDefinition>(dir);
	const source = existing.find((x) => x.data.id === scenarioId)?.data;
	if (!source) throw new Error(i18n.srv_fs_scenario_not_found({ id: scenarioId }));
	const copy: ScenarioDefinition = {
		...structuredClone(source),
		id: `s_${uid()}`,
		name: `${source.name} copy`
	};
	await saveScenario(apiSlug, copy, dataDir);
	return copy;
}

export async function deleteScenarioFile(
	apiSlug: string,
	scenarioId: string,
	dataDir?: string
): Promise<void> {
	return withWriteLock(`scenario:${apiSlug}:${scenarioId}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'apis', assertSafeName(apiSlug), 'scenarios');
		const existing = await listJsonFiles<ScenarioDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === scenarioId) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
	});
}

// ---------- Commands & Shared Helpers ----------

export async function saveScript(
	script: CommandScript,
	dataDir?: string,
	previousFilename?: string
): Promise<void> {
	const root = getWorkspaceRoot(dataDir);
	const folder = script.kind === 'shared' ? 'shared' : 'commands';
	const safeName = assertSafeName(
		script.filename.endsWith('.mjs') ? script.filename : `${slugify(script.name)}.mjs`
	);
	const target = resolveInside(root, folder, safeName);
	await ensureDir(path.dirname(target));
	if (previousFilename && previousFilename !== safeName) {
		await fs.rm(resolveInside(root, folder, assertSafeName(previousFilename)), { force: true });
	}
	await fs.writeFile(target, script.code, 'utf-8');
}

export async function duplicateScriptFile(
	filename: string,
	kind: 'command' | 'shared',
	dataDir?: string
): Promise<CommandScript> {
	const root = getWorkspaceRoot(dataDir);
	const folder = kind === 'shared' ? 'shared' : 'commands';
	const safeSource = assertSafeName(filename);
	const code = await fs.readFile(resolveInside(root, folder, safeSource), 'utf-8');
	const base = safeSource.replace(/\.mjs$/, '');
	const copyName = `${base}-copy-${uid()}`;
	const copyFilename = `${copyName}.mjs`;
	const copy: CommandScript = {
		name: copyName,
		filename: copyFilename,
		kind,
		code
	};
	await saveScript(copy, dataDir);
	return copy;
}

export async function deleteScriptFile(
	filename: string,
	kind: 'command' | 'shared',
	dataDir?: string
): Promise<void> {
	const root = getWorkspaceRoot(dataDir);
	const folder = kind === 'shared' ? 'shared' : 'commands';
	const target = resolveInside(root, folder, assertSafeName(filename));
	await fs.rm(target, { force: true });
}

// ---------- Sync Workspaces ----------

export async function saveSyncWorkspace(
	syncWorkspace: SyncWorkspace,
	dataDir?: string
): Promise<void> {
	return withWriteLock(`sync:${syncWorkspace.id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'sync');
		await ensureDir(dir);
		const existing = await listJsonFiles<SyncWorkspace>(dir);
		for (const item of existing) {
			if (item.data.id === syncWorkspace.id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const filename = `${slugify(syncWorkspace.name || syncWorkspace.id)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), syncWorkspace);
	});
}

export async function deleteSyncWorkspaceFile(id: string, dataDir?: string): Promise<void> {
	return withWriteLock(`sync:${id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'sync');
		const existing = await listJsonFiles<SyncWorkspace>(dir);
		for (const item of existing) {
			if (item.data.id === id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
	});
}

// ---------- SQL Export Queries & Preview Cache ----------

const EXPORT_CACHE_MAX_ROWS = 3;
const EXPORT_CACHE_MAX_CHARS = 64;

function truncateCacheCell(value: unknown): unknown {
	if (typeof value === 'string') {
		return value.length > EXPORT_CACHE_MAX_CHARS
			? value.slice(0, EXPORT_CACHE_MAX_CHARS)
			: value;
	}
	return value;
}

export function compactExportPreviewForCache(preview: ExportPreviewResponse): ExportPreviewResponse {
	let remainingRows = EXPORT_CACHE_MAX_ROWS;
	const sheets = preview.sheets
		.map((sheet) => {
			if (remainingRows <= 0) {
				return {
					...sheet,
					rows: []
				};
			}
			const take = sheet.rows.slice(0, remainingRows).map((row) => {
				const trimmed: Record<string, unknown> = {};
				for (const [k, v] of Object.entries(row)) {
					trimmed[k] = truncateCacheCell(v);
				}
				return trimmed;
			});
			remainingRows -= take.length;
			return {
				...sheet,
				rows: take
			};
		})
		.filter((s, idx) => idx === 0 || s.rows.length > 0);

	return {
		...preview,
		isCached: true,
		cachedAt: new Date().toISOString(),
		sheets
	};
}

export async function readExportPreviewCache(
	queryId: string,
	dataDir?: string
): Promise<ExportPreviewResponse | null> {
	try {
		const root = getWorkspaceRoot(dataDir);
		const safeId = assertSafeName(`export-${queryId}`);
		const cachePath = resolveInside(root, 'cache', `${safeId}.json`);
		const cached = await readJson<ExportPreviewResponse | null>(cachePath, null);
		if (!cached || !cached.ok) return null;
		return { ...cached, isCached: true };
	} catch {
		return null;
	}
}

export async function writeExportPreviewCache(
	queryId: string,
	preview: ExportPreviewResponse,
	dataDir?: string
): Promise<ExportPreviewResponse> {
	const compacted = compactExportPreviewForCache(preview);
	const safeId = assertSafeName(`export-${queryId}`);
	await withWriteLock(`cache:${safeId}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const cachePath = resolveInside(root, 'cache', `${safeId}.json`);
		await writeJson(cachePath, compacted);
	});
	return compacted;
}

export async function clearExportPreviewCache(queryId: string, dataDir?: string): Promise<void> {
	const safeId = assertSafeName(`export-${queryId}`);
	await withWriteLock(`cache:${safeId}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const cachePath = resolveInside(root, 'cache', `${safeId}.json`);
		await fs.rm(cachePath, { force: true });
	});
}

export async function saveExportQuery(
	exportQuery: ExportQueryDefinition,
	dataDir?: string
): Promise<void> {
	return withWriteLock(`export:${exportQuery.id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'exports');
		await ensureDir(dir);
		const existing = await listJsonFiles<ExportQueryDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === exportQuery.id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const { cachedPreview: _omit, ...toSave } = exportQuery;
		const filename = `${slugify(exportQuery.name || exportQuery.id)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), toSave);
	});
}

export async function duplicateExportQueryFile(
	id: string,
	dataDir?: string
): Promise<ExportQueryDefinition> {
	const workspace = await loadWorkspace(dataDir);
	const source = workspace.exportQueries.find((q) => q.id === id);
	if (!source) throw new Error(i18n.srv_fs_export_query_not_found({ id }));
	const { cachedPreview: _omit, ...cleanSource } = source;
	const copy: ExportQueryDefinition = {
		...structuredClone(cleanSource),
		id: `exp_${uid()}`,
		name: `${source.name} copy`
	};
	await saveExportQuery(copy, dataDir);
	return copy;
}

export async function deleteExportQueryFile(id: string, dataDir?: string): Promise<void> {
	await withWriteLock(`export:${id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'exports');
		const existing = await listJsonFiles<ExportQueryDefinition>(dir);
		for (const item of existing) {
			if (item.data.id === id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
	});
	await clearExportPreviewCache(id, dataDir);
}

// ---------- SQL Export Workspaces ----------

export async function saveExportWorkspace(
	exportWorkspace: ExportWorkspace,
	dataDir?: string
): Promise<void> {
	return withWriteLock(`export-ws:${exportWorkspace.id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'export-workspaces');
		await ensureDir(dir);
		const existing = await listJsonFiles<ExportWorkspace>(dir);
		for (const item of existing) {
			if (item.data.id === exportWorkspace.id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const filename = `${slugify(exportWorkspace.name || exportWorkspace.id)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), exportWorkspace);
	});
}

export async function deleteExportWorkspaceFile(id: string, dataDir?: string): Promise<void> {
	const deletedQueryIds: string[] = [];
	await withWriteLock(`export-ws:${id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'export-workspaces');
		const existing = await listJsonFiles<ExportWorkspace>(dir);
		for (const item of existing) {
			if (item.data.id === id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const exportsDir = resolveInside(root, 'exports');
		const queries = await listJsonFiles<ExportQueryDefinition>(exportsDir);
		for (const item of queries) {
			if (item.data.workspaceId === id) {
				deletedQueryIds.push(item.data.id);
				await fs.rm(path.join(exportsDir, item.file), { force: true });
			}
		}
	});
	for (const qId of deletedQueryIds) {
		await clearExportPreviewCache(qId, dataDir);
	}
}

// ---------- Data Importer Presets ----------

export async function saveImporterPreset(
	preset: ImporterPreset,
	dataDir?: string
): Promise<void> {
	return withWriteLock(`imp-preset:${preset.id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'importer-presets');
		await ensureDir(dir);
		const existing = await listJsonFiles<ImporterPreset>(dir);
		for (const item of existing) {
			if (item.data.id === preset.id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
		const filename = `${slugify(preset.name || preset.id)}.json`;
		await writeJson(resolveInside(dir, assertSafeName(filename)), preset);
	});
}

export async function deleteImporterPresetFile(id: string, dataDir?: string): Promise<void> {
	await withWriteLock(`imp-preset:${id}`, async () => {
		const root = getWorkspaceRoot(dataDir);
		const dir = resolveInside(root, 'importer-presets');
		const existing = await listJsonFiles<ImporterPreset>(dir);
		for (const item of existing) {
			if (item.data.id === id) {
				await fs.rm(path.join(dir, item.file), { force: true });
			}
		}
	});
}

