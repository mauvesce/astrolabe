import fs from 'node:fs/promises';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import type { UserTheme } from '$lib/types/theme';
import {
	BUILT_IN_THEMES,
	exportThemeJson,
	isReservedThemeId,
	sanitizeThemeId,
	validateAndNormalizeTheme
} from '$lib/utils/themes';
import { getAppConfigDir } from './config';

export function getThemesDir(): string {
	return path.join(getAppConfigDir(), 'themes');
}

function getThemeFilePath(id: string): string {
	const safeId = sanitizeThemeId(id);
	if (!safeId) {
		throw new Error(i18n.srv_theme_invalid_id());
	}
	const dir = getThemesDir();
	const resolved = path.resolve(dir, `${safeId}.json`);
	if (!resolved.startsWith(path.resolve(dir) + path.sep)) {
		throw new Error(i18n.srv_theme_invalid_path());
	}
	return resolved;
}

export async function listCustomThemes(): Promise<UserTheme[]> {
	const dir = getThemesDir();
	let entries: string[];
	try {
		entries = await fs.readdir(dir);
	} catch {
		return [];
	}

	const themes: UserTheme[] = [];
	const seenIds = new Set<string>();

	for (const filename of entries.sort((a, b) => a.localeCompare(b))) {
		if (!filename.toLowerCase().endsWith('.json')) continue;
		const filePath = path.join(dir, filename);
		try {
			const stat = await fs.stat(filePath);
			if (!stat.isFile() || stat.size > 256 * 1024) continue;
			const rawText = await fs.readFile(filePath, 'utf-8');
			const parsedJson = JSON.parse(rawText) as unknown;
			const validated = validateAndNormalizeTheme(parsedJson);
			if (!validated.ok) continue;

			const theme = validated.theme;
			if (isReservedThemeId(theme.id) || seenIds.has(theme.id)) continue;
			seenIds.add(theme.id);
			themes.push({ ...theme, builtIn: false });
		} catch {
			// Skip unreadable or malformed JSON theme files gracefully
		}
	}

	return themes;
}

export async function listAllThemes(): Promise<UserTheme[]> {
	const custom = await listCustomThemes();
	return [...BUILT_IN_THEMES, ...custom];
}

export async function findThemeById(id: string): Promise<UserTheme | null> {
	const safeId = sanitizeThemeId(id);
	if (!safeId) return null;
	const builtIn = BUILT_IN_THEMES.find((t) => t.id === safeId);
	if (builtIn) return builtIn;

	try {
		const rawText = await fs.readFile(getThemeFilePath(safeId), 'utf-8');
		const validated = validateAndNormalizeTheme(JSON.parse(rawText));
		if (validated.ok && validated.theme.id === safeId) {
			return { ...validated.theme, builtIn: false };
		}
	} catch {
		// Fall back to scanning custom themes in case filename differs from theme.id
	}

	const custom = await listCustomThemes();
	return custom.find((t) => t.id === safeId) ?? null;
}

export async function saveCustomTheme(
	raw: unknown
): Promise<{ ok: true; theme: UserTheme } | { ok: false; error: string }> {
	const validated = validateAndNormalizeTheme(raw);
	if (!validated.ok) return validated;

	const theme = validated.theme;
	if (isReservedThemeId(theme.id)) {
		return {
			ok: false,
			error: i18n.srv_theme_reserved_id({ id: theme.id })
		};
	}

	const dir = getThemesDir();
	await fs.mkdir(dir, { recursive: true });
	const filePath = getThemeFilePath(theme.id);
	await fs.writeFile(filePath, exportThemeJson(theme), 'utf-8');
	return { ok: true, theme: { ...theme, builtIn: false } };
}

export async function deleteCustomTheme(
	id: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	const safeId = sanitizeThemeId(id);
	if (!safeId) {
		return { ok: false, error: i18n.srv_theme_invalid_id() };
	}
	if (isReservedThemeId(safeId)) {
		return { ok: false, error: i18n.srv_theme_builtin_delete() };
	}

	const dir = getThemesDir();
	// Try direct `<id>.json` first, then scan in case filename differed from theme.id
	try {
		await fs.unlink(getThemeFilePath(safeId));
		return { ok: true };
	} catch {
		try {
			const entries = await fs.readdir(dir);
			for (const filename of entries) {
				if (!filename.toLowerCase().endsWith('.json')) continue;
				const full = path.join(dir, filename);
				try {
					const rawText = await fs.readFile(full, 'utf-8');
					const validated = validateAndNormalizeTheme(JSON.parse(rawText));
					if (validated.ok && validated.theme.id === safeId) {
						await fs.unlink(full);
						return { ok: true };
					}
				} catch {
					// ignore
				}
			}
		} catch {
			// dir doesn't exist
		}
		return { ok: false, error: i18n.srv_theme_not_found({ id: safeId }) };
	}
}
