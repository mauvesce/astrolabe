import * as i18n from '$lib/paraglide/messages';
import type { ThemeBase, ThemePalette, ThemeSyntax, UserTheme } from '$lib/types/theme';

const PALETTE_KEYS: (keyof ThemePalette)[] = [
	'canvas',
	'surface',
	'panel',
	'recessed',
	'elevated',
	'ink',
	'inkStrong',
	'inkMuted',
	'inkSubtle',
	'accent',
	'accentInk',
	'success',
	'warn',
	'info',
	'danger'
];

const SYNTAX_KEYS: (keyof ThemeSyntax)[] = [
	'keyword',
	'string',
	'number',
	'property',
	'function',
	'type',
	'comment',
	'operator'
];

const RESERVED_IDS = new Set(['system', 'dark', 'light', 'default']);

/** Built-in default themes whose CSS tokens live directly in src/app.css. */
export const DEFAULT_CSS_THEME_IDS = new Set(['obsidian', 'obsidian-light']);

export const BUILT_IN_THEMES: UserTheme[] = [
	{
		id: 'obsidian',
		name: 'Matte Obsidian',
		author: 'Astrolabe',
		get description() {
			return i18n.theme_desc_obsidian();
		},
		base: 'dark',
		builtIn: true,
		colors: {
			canvas: '#0b0b0c',
			surface: '#131315',
			panel: '#161618',
			recessed: '#111113',
			elevated: '#1d1d1f',
			ink: '#ececee',
			inkStrong: '#f4f4f6',
			inkMuted: '#9c9ca3',
			inkSubtle: '#73737a',
			accent: '#cba6f7',
			accentInk: '#160d24',
			success: '#86f4ad',
			warn: '#f0cf52',
			info: '#68aefd',
			danger: '#f38282'
		},
		syntax: {
			keyword: '#cba6f7',
			string: '#a6e3a1',
			number: '#fab387',
			property: '#89b4fa',
			function: '#89b4fa',
			type: '#f9e2af',
			comment: '#6c7086',
			operator: '#89dceb'
		}
	},
	{
		id: 'obsidian-light',
		name: 'Obsidian Light',
		author: 'Astrolabe',
		get description() {
			return i18n.theme_desc_obsidian_light();
		},
		base: 'light',
		builtIn: true,
		colors: {
			canvas: '#ededf0',
			surface: '#ffffff',
			panel: '#f7f7f9',
			recessed: '#f1f1f4',
			elevated: '#ffffff',
			ink: '#1a1a1c',
			inkStrong: '#111112',
			inkMuted: '#5c5c63',
			inkSubtle: '#76767e',
			accent: '#8839ef',
			accentInk: '#ffffff',
			success: '#168049',
			warn: '#a16207',
			info: '#1d64c8',
			danger: '#c63636'
		},
		syntax: {
			keyword: '#8839ef',
			string: '#40a02b',
			number: '#fe640b',
			property: '#1e66f5',
			function: '#1e66f5',
			type: '#df8e1d',
			comment: '#8c8fa1',
			operator: '#04a5e5'
		}
	},
	{
		id: 'catppuccin-mocha',
		name: 'Catppuccin Mocha',
		author: 'Catppuccin',
		get description() {
			return i18n.theme_desc_catppuccin_mocha();
		},
		base: 'dark',
		builtIn: true,
		colors: {
			canvas: '#11111b',
			surface: '#1e1e2e',
			panel: '#181825',
			recessed: '#141420',
			elevated: '#262637',
			ink: '#cdd6f4',
			inkStrong: '#e6ecff',
			inkMuted: '#a6adc8',
			inkSubtle: '#7f849c',
			accent: '#cba6f7',
			accentInk: '#11111b',
			success: '#a6e3a1',
			warn: '#f9e2af',
			info: '#89b4fa',
			danger: '#f38ba8'
		},
		syntax: {
			keyword: '#cba6f7',
			string: '#a6e3a1',
			number: '#fab387',
			property: '#89b4fa',
			function: '#89b4fa',
			type: '#f9e2af',
			comment: '#6c7086',
			operator: '#89dceb'
		}
	},
	{
		id: 'nord',
		name: 'Nord',
		author: 'Arctic Ice Studio',
		get description() {
			return i18n.theme_desc_nord();
		},
		base: 'dark',
		builtIn: true,
		colors: {
			canvas: '#242933',
			surface: '#2e3440',
			panel: '#323946',
			recessed: '#272c36',
			elevated: '#3b4252',
			ink: '#e5e9f0',
			inkStrong: '#eceff4',
			inkMuted: '#aeb8c9',
			inkSubtle: '#7b88a1',
			accent: '#88c0d0',
			accentInk: '#1d222b',
			success: '#a3be8c',
			warn: '#ebcb8b',
			info: '#81a1c1',
			danger: '#bf616a'
		},
		syntax: {
			keyword: '#81a1c1',
			string: '#a3be8c',
			number: '#b48ead',
			property: '#88c0d0',
			function: '#88c0d0',
			type: '#8fbcbb',
			comment: '#616e88',
			operator: '#81a1c1'
		}
	},
	{
		id: 'tokyo-night',
		name: 'Tokyo Night',
		author: 'enkia',
		get description() {
			return i18n.theme_desc_tokyo_night();
		},
		base: 'dark',
		builtIn: true,
		colors: {
			canvas: '#13141c',
			surface: '#1a1b26',
			panel: '#1f2335',
			recessed: '#161722',
			elevated: '#24283b',
			ink: '#c0caf5',
			inkStrong: '#e0e7ff',
			inkMuted: '#9aa5ce',
			inkSubtle: '#687196',
			accent: '#7aa2f7',
			accentInk: '#111420',
			success: '#9ece6a',
			warn: '#e0af68',
			info: '#7dcfff',
			danger: '#f7768e'
		},
		syntax: {
			keyword: '#bb9af7',
			string: '#9ece6a',
			number: '#ff9e64',
			property: '#73daca',
			function: '#7aa2f7',
			type: '#2ac3de',
			comment: '#565f89',
			operator: '#89ddff'
		}
	},
	{
		id: 'catppuccin-latte',
		name: 'Catppuccin Latte',
		author: 'Catppuccin',
		get description() {
			return i18n.theme_desc_catppuccin_latte();
		},
		base: 'light',
		builtIn: true,
		colors: {
			canvas: '#e6e9ef',
			surface: '#eff1f5',
			panel: '#e9ecf2',
			recessed: '#dce0e8',
			elevated: '#f7f8fb',
			ink: '#4c4f69',
			inkStrong: '#2c2e40',
			inkMuted: '#6c6f85',
			inkSubtle: '#8c8fa1',
			accent: '#8839ef',
			accentInk: '#ffffff',
			success: '#40a02b',
			warn: '#df8e1d',
			info: '#1e66f5',
			danger: '#d20f39'
		},
		syntax: {
			keyword: '#8839ef',
			string: '#40a02b',
			number: '#fe640b',
			property: '#1e66f5',
			function: '#1e66f5',
			type: '#df8e1d',
			comment: '#8c8fa1',
			operator: '#04a5e5'
		}
	}
];

export const BUILT_IN_THEME_IDS = new Set(BUILT_IN_THEMES.map((t) => t.id));

export function sanitizeThemeId(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64);
}

export function isReservedThemeId(id: string): boolean {
	return RESERVED_IDS.has(id) || BUILT_IN_THEME_IDS.has(id);
}

export function isSafeCssTokenName(name: string): boolean {
	return /^--[a-zA-Z0-9-]+$/.test(name) && name.length <= 64;
}

export function isSafeCssValue(val: string): boolean {
	const trimmed = val.trim();
	if (!trimmed || trimmed.length > 160) return false;
	// Disallow characters/constructs that could break out of a CSS declaration or fetch external resources
	if (/[;{}<>\\]|\/\*|\*\/|@import|url\s*\(|expression\s*\(/i.test(trimmed)) {
		return false;
	}
	return true;
}

export function validateAndNormalizeTheme(
	raw: unknown
): { ok: true; theme: UserTheme } | { ok: false; error: string } {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { ok: false, error: 'Theme must be a JSON object.' };
	}

	const obj = raw as Record<string, unknown>;
	const name = typeof obj.name === 'string' ? obj.name.trim() : '';
	if (!name) {
		return { ok: false, error: 'Theme is missing a required "name" string.' };
	}

	const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id : name;
	const id = sanitizeThemeId(rawId);
	if (!id) {
		return { ok: false, error: 'Theme "id" must contain at least one letter or digit.' };
	}

	const base: ThemeBase | null =
		obj.base === 'dark' || obj.base === 'light' ? obj.base : null;
	if (!base) {
		return { ok: false, error: 'Theme "base" must be either "dark" or "light".' };
	}

	const colors: ThemePalette = {};
	if (obj.colors !== undefined) {
		if (!obj.colors || typeof obj.colors !== 'object' || Array.isArray(obj.colors)) {
			return { ok: false, error: 'Theme "colors" must be an object.' };
		}
		const rawColors = obj.colors as Record<string, unknown>;
		for (const key of PALETTE_KEYS) {
			const val = rawColors[key];
			if (val === undefined || val === null || val === '') continue;
			if (typeof val !== 'string' || !isSafeCssValue(val)) {
				return { ok: false, error: `Invalid color value for "colors.${key}".` };
			}
			colors[key] = val.trim();
		}
	}

	let syntax: ThemeSyntax | undefined;
	if (obj.syntax !== undefined) {
		if (!obj.syntax || typeof obj.syntax !== 'object' || Array.isArray(obj.syntax)) {
			return { ok: false, error: 'Theme "syntax" must be an object.' };
		}
		const rawSyntax = obj.syntax as Record<string, unknown>;
		const parsedSyntax: ThemeSyntax = {};
		for (const key of SYNTAX_KEYS) {
			const val = rawSyntax[key];
			if (val === undefined || val === null || val === '') continue;
			if (typeof val !== 'string' || !isSafeCssValue(val)) {
				return { ok: false, error: `Invalid color value for "syntax.${key}".` };
			}
			parsedSyntax[key] = val.trim();
		}
		if (Object.keys(parsedSyntax).length > 0) {
			syntax = parsedSyntax;
		}
	}

	let overrides: Record<string, string> | undefined;
	if (obj.overrides !== undefined) {
		if (!obj.overrides || typeof obj.overrides !== 'object' || Array.isArray(obj.overrides)) {
			return { ok: false, error: 'Theme "overrides" must be an object.' };
		}
		const parsedOverrides: Record<string, string> = {};
		for (const [k, v] of Object.entries(obj.overrides as Record<string, unknown>)) {
			if (v === undefined || v === null || v === '') continue;
			if (!isSafeCssTokenName(k)) {
				return {
					ok: false,
					error: `Invalid CSS variable name "${k}" in overrides (must start with "--").`
				};
			}
			if (typeof v !== 'string' || !isSafeCssValue(v)) {
				return { ok: false, error: `Invalid CSS value for override "${k}".` };
			}
			parsedOverrides[k] = v.trim();
		}
		if (Object.keys(parsedOverrides).length > 0) {
			overrides = parsedOverrides;
		}
	}

	const author = typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim() : undefined;
	const description =
		typeof obj.description === 'string' && obj.description.trim()
			? obj.description.trim()
			: undefined;

	return {
		ok: true,
		theme: {
			id,
			name: name.slice(0, 80),
			...(author ? { author: author.slice(0, 80) } : {}),
			...(description ? { description: description.slice(0, 240) } : {}),
			base,
			colors,
			...(syntax ? { syntax } : {}),
			...(overrides ? { overrides } : {})
		}
	};
}

/**
 * Compiles a UserTheme into a flat map of CSS custom properties.
 * Automatically derives intermediate surfaces, controls, borders, and syntax aliases
 * from the core palette via `color-mix()` so minimal themes remain cohesive.
 */
export function compileThemeCssVars(theme: UserTheme): Record<string, string> {
	const vars: Record<string, string> = {};
	const c = theme.colors ?? {};
	const s = theme.syntax ?? {};
	const isDark = theme.base === 'dark';
	const contrastTarget = isDark ? '#ffffff' : '#000000';

	// Core surfaces
	if (c.canvas) {
		vars['--canvas-bg'] = c.canvas;
	}
	if (c.surface) {
		vars['--surface-float'] = c.surface;
		vars['--sidebar-bg'] = c.surface;
		if (!c.panel) {
			vars['--surface-panel'] = `color-mix(in srgb, ${c.surface} 94%, ${contrastTarget})`;
		}
		if (!c.recessed) {
			vars['--recessed-bg'] = isDark
				? `color-mix(in srgb, ${c.surface} 85%, #000000)`
				: `color-mix(in srgb, ${c.surface} 94%, #000000)`;
			vars['--surface-table'] = vars['--recessed-bg'];
		}
		if (!c.elevated) {
			vars['--surface-elevated'] = isDark
				? `color-mix(in srgb, ${c.surface} 88%, #ffffff)`
				: c.surface;
			vars['--surface-overlay'] = vars['--surface-elevated'];
		}
		vars['--surface-table-header'] = isDark
			? `color-mix(in srgb, ${c.surface} 92%, #ffffff)`
			: `color-mix(in srgb, ${c.surface} 96%, #000000)`;
		vars['--surface-tab-active'] = isDark
			? `color-mix(in srgb, ${c.surface} 82%, #ffffff)`
			: `color-mix(in srgb, ${c.surface} 90%, #000000)`;
		vars['--surface-seg-active'] = isDark
			? `color-mix(in srgb, ${c.surface} 80%, #ffffff)`
			: '#ffffff';
		vars['--surface-control'] = isDark
			? `color-mix(in srgb, ${c.surface} 89%, #ffffff)`
			: `color-mix(in srgb, ${c.surface} 94%, #000000)`;
		vars['--surface-control-hover'] = isDark
			? `color-mix(in srgb, ${c.surface} 82%, #ffffff)`
			: `color-mix(in srgb, ${c.surface} 88%, #000000)`;
	}
	if (c.panel) {
		vars['--surface-panel'] = c.panel;
		vars['--surface-table-header'] = isDark
			? `color-mix(in srgb, ${c.panel} 94%, #ffffff)`
			: `color-mix(in srgb, ${c.panel} 96%, #000000)`;
	}
	if (c.recessed) {
		vars['--recessed-bg'] = c.recessed;
		vars['--surface-table'] = c.recessed;
		vars['--field-h'] = `color-mix(in srgb, ${c.recessed} 92%, ${contrastTarget})`;
	}
	if (c.elevated) {
		vars['--surface-elevated'] = c.elevated;
		vars['--surface-overlay'] = c.elevated;
		if (isDark) {
			vars['--tip-bg'] = c.elevated;
		}
	}

	// Typography ink ramp
	if (c.ink) {
		vars['--ink-primary'] = c.ink;
		vars['--cm-variable'] = c.ink;
		if (!c.inkStrong) {
			vars['--ink-strong'] = `color-mix(in srgb, ${c.ink} 82%, ${contrastTarget})`;
		}
		if (!c.inkMuted) {
			vars['--ink-secondary'] = `color-mix(in srgb, ${c.ink} 68%, transparent)`;
		}
		if (!c.inkSubtle) {
			vars['--ink-muted'] = `color-mix(in srgb, ${c.ink} 48%, transparent)`;
			vars['--ink-faint'] = `color-mix(in srgb, ${c.ink} 32%, transparent)`;
		}
	}
	if (c.inkStrong) {
		vars['--ink-strong'] = c.inkStrong;
		if (isDark) {
			vars['--tip-ink'] = c.inkStrong;
		}
	}
	if (c.inkMuted) {
		vars['--ink-secondary'] = c.inkMuted;
	}
	if (c.inkSubtle) {
		vars['--ink-muted'] = c.inkSubtle;
		vars['--ink-faint'] = `color-mix(in srgb, ${c.inkSubtle} 70%, transparent)`;
	}

	// Semantic & accent tones
	if (c.accent) {
		vars['--accent'] = c.accent;
		vars['--soap'] = c.accent;
	}
	if (c.accentInk) {
		vars['--accent-ink'] = c.accentInk;
	}
	if (c.success) {
		vars['--get'] = c.success;
		if (!s.string) vars['--js'] = c.success;
	}
	if (c.warn) {
		vars['--warn'] = c.warn;
		vars['--put'] = c.warn;
		if (!s.number) vars['--jn'] = c.warn;
	}
	if (c.info) {
		vars['--info'] = c.info;
		vars['--post'] = c.info;
	}
	if (c.danger) {
		vars['--danger'] = c.danger;
		vars['--delete'] = c.danger;
		vars['--cm-invalid'] = c.danger;
	}

	// Syntax tokens (CodeMirror + highlight.js + JSON tree)
	if (s.keyword) {
		vars['--cm-keyword'] = s.keyword;
		vars['--jb'] = s.keyword;
	}
	if (s.string) {
		vars['--cm-string'] = s.string;
		vars['--js'] = s.string;
	}
	if (s.number) {
		vars['--cm-number'] = s.number;
		vars['--jn'] = s.number;
	}
	if (s.property) {
		vars['--cm-property'] = s.property;
		vars['--jk'] = s.property;
	}
	if (s.function) {
		vars['--cm-function'] = s.function;
	}
	if (s.type) {
		vars['--cm-type'] = s.type;
	}
	if (s.comment) {
		vars['--cm-comment'] = s.comment;
	}
	if (s.operator) {
		vars['--cm-operator'] = s.operator;
	}

	// Explicit raw overrides take highest precedence
	if (theme.overrides) {
		for (const [key, val] of Object.entries(theme.overrides)) {
			if (isSafeCssTokenName(key) && isSafeCssValue(val)) {
				vars[key] = val.trim();
			}
		}
	}

	return vars;
}

/**
 * Generates a scoped CSS stylesheet string for the given theme.
 * Selector `:root[data-theme][data-custom-theme="<id>"]` beats `:root[data-theme='dark'|'light']`.
 * Built-in default themes (`obsidian` / `obsidian-light`) return empty CSS since `app.css` defines them natively.
 */
export function buildThemeStyleSheet(theme: UserTheme, forceCompile = false): string {
	const safeId = sanitizeThemeId(theme.id);
	if (!safeId) return '';
	if (!forceCompile && DEFAULT_CSS_THEME_IDS.has(safeId)) return '';
	const vars = compileThemeCssVars(theme);
	const declarations = Object.entries(vars)
		.map(([k, v]) => `\t${k}: ${v};`)
		.join('\n');
	return `:root[data-theme][data-custom-theme="${safeId}"] {\n${declarations}\n}`;
}

/**
 * Serializes a theme for export/sharing (strips runtime-only flags).
 */
export function exportThemeJson(theme: UserTheme): string {
	const { builtIn: _builtIn, ...serializable } = theme;
	return JSON.stringify(serializable, null, 2) + '\n';
}

/**
 * Extracts 4 preview swatch colors for UI display.
 */
export function getThemeSwatches(theme: UserTheme): [string, string, string, string] {
	const fallback =
		theme.base === 'light'
			? ['#ededf0', '#ffffff', '#8839ef', '#168049']
			: ['#0b0b0c', '#131315', '#cba6f7', '#86f4ad'];
	return [
		theme.colors.canvas || fallback[0],
		theme.colors.surface || fallback[1],
		theme.colors.accent || fallback[2],
		theme.colors.success || theme.colors.info || fallback[3]
	];
}

const DEFAULT_FONT_SANS_STACK =
	"'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
const DEFAULT_FONT_MONO_STACK =
	"'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, Consolas, monospace";

/**
 * Sanitizes a user-supplied font family name and prepends it to the bundled fallback stack.
 * Returns null when empty so the default CSS token applies untouched.
 */
export function buildFontFamilyValue(
	rawFont: string | undefined,
	kind: 'sans' | 'mono'
): string | null {
	const cleaned = (rawFont ?? '')
		.trim()
		.replace(/['";{}<>\\]/g, '')
		.slice(0, 80)
		.trim();
	if (!cleaned) return null;
	const fallback = kind === 'sans' ? DEFAULT_FONT_SANS_STACK : DEFAULT_FONT_MONO_STACK;
	return `'${cleaned}', ${fallback}`;
}
