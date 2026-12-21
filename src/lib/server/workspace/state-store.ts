import fs from 'node:fs/promises';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import type {
	PersistedDbExplorerTabsState,
	PersistedDbExplorerTabsStorage
} from '$lib/types/db-explorer';
import type { WorkspaceUiState } from '$lib/types/workspace';
import { tryResolveWorkspaceRoot } from './config';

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

function getStateDir(dataDir?: string): string | null {
	const root = tryResolveWorkspaceRoot(dataDir);
	if (!root) return null;
	const stateDir = path.resolve(root, '.state');
	const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
	if (!stateDir.startsWith(normalizedRoot)) {
		throw new Error(i18n.srv_state_path_escape());
	}
	return stateDir;
}

function resolveStateFile(dataDir: string | undefined, filename: string): string | null {
	const stateDir = getStateDir(dataDir);
	if (!stateDir) return null;
	const target = path.resolve(stateDir, filename);
	const normalizedDir = stateDir.endsWith(path.sep) ? stateDir : stateDir + path.sep;
	if (!target.startsWith(normalizedDir)) {
		throw new Error(i18n.srv_state_file_escape());
	}
	return target;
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

// ---------- UI State (.state/ui-state.json) ----------

export async function readUiState(dataDir?: string): Promise<WorkspaceUiState> {
	const filePath = resolveStateFile(dataDir, 'ui-state.json');
	if (!filePath) return {};
	const raw = await readJsonFile<Partial<WorkspaceUiState> | null>(filePath, null);
	if (!raw || typeof raw !== 'object') return {};
	return {
		lastWorkspaces:
			raw.lastWorkspaces && typeof raw.lastWorkspaces === 'object'
				? {
						api: typeof raw.lastWorkspaces.api === 'string' ? raw.lastWorkspaces.api : null,
						sync: typeof raw.lastWorkspaces.sync === 'string' ? raw.lastWorkspaces.sync : null,
						export: typeof raw.lastWorkspaces.export === 'string' ? raw.lastWorkspaces.export : null
					}
				: undefined,
		exportSheetTipDismissed:
			typeof raw.exportSheetTipDismissed === 'boolean' ? raw.exportSheetTipDismissed : undefined,
		dbExplorerCopyFormat:
			typeof raw.dbExplorerCopyFormat === 'string' && raw.dbExplorerCopyFormat.trim()
				? raw.dbExplorerCopyFormat.trim()
				: undefined,
		sqlConsoleHeight:
			typeof raw.sqlConsoleHeight === 'number' &&
			Number.isFinite(raw.sqlConsoleHeight) &&
			raw.sqlConsoleHeight > 0
				? Math.round(raw.sqlConsoleHeight)
				: undefined,
		schemaSqlPreviewHeight:
			typeof raw.schemaSqlPreviewHeight === 'number' &&
			Number.isFinite(raw.schemaSqlPreviewHeight) &&
			raw.schemaSqlPreviewHeight > 0
				? Math.round(raw.schemaSqlPreviewHeight)
				: undefined,
		schemaSqlPreviewCollapsed:
			typeof raw.schemaSqlPreviewCollapsed === 'boolean'
				? raw.schemaSqlPreviewCollapsed
				: undefined
	};
}

export async function updateUiState(
	patch: Partial<WorkspaceUiState>,
	dataDir?: string
): Promise<WorkspaceUiState> {
	const filePath = resolveStateFile(dataDir, 'ui-state.json');
	if (!filePath) return {};
	return withLock(filePath, async () => {
		const current = await readUiState(dataDir);
		const next: WorkspaceUiState = {
			...current,
			...(patch.exportSheetTipDismissed !== undefined
				? { exportSheetTipDismissed: Boolean(patch.exportSheetTipDismissed) }
				: {}),
			...(typeof patch.dbExplorerCopyFormat === 'string' && patch.dbExplorerCopyFormat.trim()
				? { dbExplorerCopyFormat: patch.dbExplorerCopyFormat.trim() }
				: {}),
			...(patch.sqlConsoleHeight !== undefined
				? {
						sqlConsoleHeight:
							typeof patch.sqlConsoleHeight === 'number' &&
							Number.isFinite(patch.sqlConsoleHeight) &&
							patch.sqlConsoleHeight > 0
								? Math.round(patch.sqlConsoleHeight)
								: undefined
					}
				: {}),
			...(patch.schemaSqlPreviewHeight !== undefined
				? {
						schemaSqlPreviewHeight:
							typeof patch.schemaSqlPreviewHeight === 'number' &&
							Number.isFinite(patch.schemaSqlPreviewHeight) &&
							patch.schemaSqlPreviewHeight > 0
								? Math.round(patch.schemaSqlPreviewHeight)
								: undefined
					}
				: {}),
			...(patch.schemaSqlPreviewCollapsed !== undefined
				? { schemaSqlPreviewCollapsed: Boolean(patch.schemaSqlPreviewCollapsed) }
				: {}),
			...(patch.lastWorkspaces
				? {
						lastWorkspaces: {
							...(current.lastWorkspaces ?? {}),
							...patch.lastWorkspaces
						}
					}
				: {})
		};
		await writeJsonFile(filePath, next);
		return next;
	});
}

// ---------- DB Explorer Tabs (.state/db-explorer-tabs.json) ----------

export async function readDbExplorerTabsState(
	dataDir?: string
): Promise<PersistedDbExplorerTabsStorage> {
	const filePath = resolveStateFile(dataDir, 'db-explorer-tabs.json');
	if (!filePath) return { version: 2, byWorkspace: {} };
	const raw = await readJsonFile<Partial<PersistedDbExplorerTabsStorage> | null>(filePath, null);
	if (!raw || typeof raw !== 'object' || !raw.byWorkspace || typeof raw.byWorkspace !== 'object') {
		return { version: 2, byWorkspace: {} };
	}
	return {
		version: 2,
		byWorkspace: { ...raw.byWorkspace }
	};
}

export async function updateDbExplorerWorkspaceTabs(
	workspaceKey: string,
	state: PersistedDbExplorerTabsState,
	dataDir?: string
): Promise<void> {
	const filePath = resolveStateFile(dataDir, 'db-explorer-tabs.json');
	if (!filePath) return;
	const key = workspaceKey.trim() || '__default__';
	await withLock(filePath, async () => {
		const current = await readDbExplorerTabsState(dataDir);
		current.byWorkspace[key] = {
			tabs: Array.isArray(state.tabs) ? state.tabs : [],
			activeTabId: typeof state.activeTabId === 'string' ? state.activeTabId : ''
		};
		await writeJsonFile(filePath, current);
	});
}
