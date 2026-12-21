import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import * as i18n from '$lib/paraglide/messages';
import path from 'node:path';
import type { WorkspaceSettings } from '$lib/types/workspace';

const APP_IDENTIFIER = 'com.mauvesce.astrolabebench';

export const DEFAULT_APP_SETTINGS: WorkspaceSettings = {
	theme: 'system',
	dataDir: '',
	defaultApi: ''
};

let cachedSettings: WorkspaceSettings | null = null;

function expandHome(p: string): string {
	const trimmed = p.trim();
	if (trimmed === '~') return os.homedir();
	if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
		return path.join(os.homedir(), trimmed.slice(2));
	}
	return trimmed;
}

/**
 * Returns the native OS configuration directory for Astrolabe:
 * - If running under Tauri, uses `ASTROLABE_CONFIG_DIR` passed from `app.path().app_config_dir()`.
 * - Otherwise follows OS native conventions matching Tauri's `app_config_dir`:
 *   - macOS: `~/Library/Application Support/<identifier>`
 *   - Windows: `%APPDATA%\<identifier>`
 *   - Linux/Unix: `$XDG_CONFIG_HOME/<identifier>` or `~/.config/<identifier>`
 */
export function getAppConfigDir(): string {
	const envDir = process.env.ASTROLABE_CONFIG_DIR?.trim();
	if (envDir) {
		return path.resolve(expandHome(envDir));
	}

	const home = os.homedir();
	if (process.platform === 'darwin') {
		return path.join(home, 'Library', 'Application Support', APP_IDENTIFIER);
	}
	if (process.platform === 'win32') {
		const appData = process.env.APPDATA?.trim() || path.join(home, 'AppData', 'Roaming');
		return path.join(appData, APP_IDENTIFIER);
	}
	const xdgConfig = process.env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config');
	return path.join(xdgConfig, APP_IDENTIFIER);
}

export function getAppConfigFilePath(): string {
	return path.join(getAppConfigDir(), 'config.json');
}

function normalizeSidebarWidths(raw: unknown): Record<string, number> | undefined {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
	const out: Record<string, number> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof k === 'string' && k.trim() && typeof v === 'number' && Number.isFinite(v) && v > 0) {
			out[k] = Math.round(v);
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeKeybinds(raw: unknown): Record<string, string> | undefined {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof k === 'string' && k.trim() && typeof v === 'string') {
			out[k.trim()] = v.trim();
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeSettings(raw: Partial<WorkspaceSettings> | null | undefined): WorkspaceSettings {
	const sidebarWidths = normalizeSidebarWidths(raw?.sidebarWidths);
	const keybinds = normalizeKeybinds(raw?.keybinds);
	const dbExplorerCopyFormat =
		typeof raw?.dbExplorerCopyFormat === 'string' && raw.dbExplorerCopyFormat.trim()
			? raw.dbExplorerCopyFormat.trim()
			: undefined;
	const customTheme =
		typeof raw?.customTheme === 'string' && raw.customTheme.trim()
			? raw.customTheme.trim()
			: undefined;
	const locale = raw?.locale === 'en' || raw?.locale === 'es' ? raw.locale : undefined;
	const fontSans =
		typeof raw?.fontSans === 'string' && raw.fontSans.trim()
			? raw.fontSans.trim().slice(0, 80)
			: undefined;
	const fontMono =
		typeof raw?.fontMono === 'string' && raw.fontMono.trim()
			? raw.fontMono.trim().slice(0, 80)
			: undefined;
	return {
		theme: raw?.theme === 'light' || raw?.theme === 'dark' || raw?.theme === 'system' ? raw.theme : 'system',
		...(customTheme ? { customTheme } : {}),
		...(locale ? { locale } : {}),
		...(fontSans ? { fontSans } : {}),
		...(fontMono ? { fontMono } : {}),
		dataDir: typeof raw?.dataDir === 'string' ? raw.dataDir.trim() : '',
		defaultApi: typeof raw?.defaultApi === 'string' ? raw.defaultApi : '',
		...(sidebarWidths ? { sidebarWidths } : {}),
		...(dbExplorerCopyFormat ? { dbExplorerCopyFormat } : {}),
		...(keybinds ? { keybinds } : {})
	};
}

export function readAppConfigSync(): WorkspaceSettings {
	if (cachedSettings) return { ...cachedSettings };
	try {
		const raw = fsSync.readFileSync(getAppConfigFilePath(), 'utf-8');
		const parsed = normalizeSettings(JSON.parse(raw) as Partial<WorkspaceSettings>);
		cachedSettings = parsed;
		return { ...parsed };
	} catch {
		return { ...DEFAULT_APP_SETTINGS };
	}
}

export async function readAppConfig(): Promise<WorkspaceSettings> {
	try {
		const raw = await fs.readFile(getAppConfigFilePath(), 'utf-8');
		const parsed = normalizeSettings(JSON.parse(raw) as Partial<WorkspaceSettings>);
		cachedSettings = parsed;
		return { ...parsed };
	} catch {
		return { ...DEFAULT_APP_SETTINGS };
	}
}

export async function writeAppConfig(settings: WorkspaceSettings): Promise<WorkspaceSettings> {
	const normalized = normalizeSettings(settings);
	const configPath = getAppConfigFilePath();
	await fs.mkdir(path.dirname(configPath), { recursive: true });
	await fs.writeFile(configPath, JSON.stringify(normalized, null, 2) + '\n', 'utf-8');
	cachedSettings = normalized;
	return { ...normalized };
}

/**
 * Resolves the workspace root directory without falling back to `./workspace`.
 * Returns `null` if no workspace directory has been configured yet (first launch).
 */
export function tryResolveWorkspaceRoot(customDir?: string): string | null {
	const raw = customDir?.trim() || readAppConfigSync().dataDir?.trim();
	if (!raw) return null;
	return path.resolve(expandHome(raw));
}

/**
 * Resolves the workspace root directory, throwing if the user hasn't picked one yet.
 */
export function resolveWorkspaceRoot(customDir?: string): string {
	const resolved = tryResolveWorkspaceRoot(customDir);
	if (!resolved) {
		throw new Error(i18n.srv_ws_dir_not_configured());
	}
	return resolved;
}
