export type ThemeBase = 'dark' | 'light';

export interface ThemePalette {
	/** App canvas backdrop (--canvas-bg) */
	canvas?: string;
	/** Floating sidebar and main panel surface (--surface-float, --sidebar-bg) */
	surface?: string;
	/** Panel headers and secondary surface (--surface-panel) */
	panel?: string;
	/** Inputs, search bars, and table backgrounds (--recessed-bg, --surface-table) */
	recessed?: string;
	/** Popovers, dropdowns, modals, and tooltips (--surface-elevated, --surface-overlay) */
	elevated?: string;
	/** Primary body text (--ink-primary) */
	ink?: string;
	/** Headings and high-emphasis text (--ink-strong) */
	inkStrong?: string;
	/** Secondary labels and icons (--ink-secondary) */
	inkMuted?: string;
	/** Placeholders and muted hints (--ink-muted) */
	inkSubtle?: string;
	/** Signature accent color (--accent) */
	accent?: string;
	/** Text color rendered on top of solid accent fills (--accent-ink) */
	accentInk?: string;
	/** Success / GET badge / positive diff tone (--get) */
	success?: string;
	/** Warning / PUT badge tone (--warn) */
	warn?: string;
	/** Info / POST badge tone (--info) */
	info?: string;
	/** Danger / DELETE badge / destructive tone (--danger) */
	danger?: string;
}

export interface ThemeSyntax {
	keyword?: string;
	string?: string;
	number?: string;
	property?: string;
	function?: string;
	type?: string;
	comment?: string;
	operator?: string;
}

export interface UserTheme {
	/** URL/filename-safe slug identifier (e.g. "nord", "my-theme") */
	id: string;
	/** Human-readable display name */
	name: string;
	/** Optional author name */
	author?: string;
	/** Optional short description */
	description?: string;
	/** Base polarity inherited for any omitted tokens, logos, and color-scheme */
	base: ThemeBase;
	/** Core color palette (all keys optional; omitted keys inherit from base) */
	colors: ThemePalette;
	/** Optional editor & viewer syntax colors */
	syntax?: ThemeSyntax;
	/** Optional raw CSS custom property overrides (keys must start with "--") */
	overrides?: Record<string, string>;
	/** Runtime-only flag indicating a bundled preset (not written to JSON files) */
	builtIn?: boolean;
}
