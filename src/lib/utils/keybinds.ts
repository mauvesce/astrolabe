export type KeybindScope = 'global' | 'navigation' | 'actions' | 'database';

export type KeybindId =
	| 'global.quickJump'
	| 'global.commandPalette'
	| 'global.openSettings'
	| 'global.openConnections'
	| 'global.openAiPrompts'
	| 'nav.modeApi'
	| 'nav.modeCommand'
	| 'nav.modeSync'
	| 'nav.modeDatabase'
	| 'nav.toggleSidebar'
	| 'nav.focusSearch'
	| 'nav.prevSubTab'
	| 'nav.nextSubTab'
	| 'action.runPrimary'
	| 'db.newConsole'
	| 'db.closeTab'
	| 'db.prevTab'
	| 'db.nextTab'
	| 'db.toggleHistory';

export interface KeybindDefinition {
	id: KeybindId;
	label: string;
	description: string;
	scope: KeybindScope;
	defaultChord: string;
	/** Whether this binding can fire when focus is inside an input, textarea, or code editor. */
	allowInInput?: boolean;
	/** Marks keybinds that already existed prior to the keymap expansion. */
	existing?: boolean;
}

export interface BuiltInKeybindHint {
	id: string;
	label: string;
	description: string;
	chord: string;
}

export const KEYBIND_SCOPE_LABELS: Record<KeybindScope, string> = {
	global: 'Global & Modals',
	navigation: 'Workspace Navigation',
	actions: 'Execution & Actions',
	database: 'Database Explorer'
};

export const KEYBIND_SCOPES: KeybindScope[] = ['global', 'navigation', 'actions', 'database'];

export const KEYBIND_DEFINITIONS: KeybindDefinition[] = [
	// Global & Modals
	{
		id: 'global.quickJump',
		label: 'Quick Jump (Tables)',
		description: 'Search and open tables, views, and custom FROMs in the current workspace',
		scope: 'global',
		defaultChord: 'Mod+K',
		allowInInput: true,
		existing: true
	},
	{
		id: 'global.commandPalette',
		label: 'Command Palette (Actions)',
		description: 'Search actions, toolbar commands, modes, and workspaces',
		scope: 'global',
		defaultChord: 'Mod+Shift+P',
		allowInInput: true
	},
	{
		id: 'global.openSettings',
		label: 'Open Settings',
		description: 'Toggle the Settings dialog from anywhere',
		scope: 'global',
		defaultChord: 'Mod+,',
		allowInInput: true
	},
	{
		id: 'global.openConnections',
		label: 'Active Connections',
		description: 'Toggle the Active Connections manager modal',
		scope: 'global',
		defaultChord: 'Mod+Shift+C',
		allowInInput: true
	},
	{
		id: 'global.openAiPrompts',
		label: 'AI Workspace Prompts',
		description: 'Toggle the AI workspace prompts modal',
		scope: 'global',
		defaultChord: 'Mod+Shift+A',
		allowInInput: true
	},

	// Workspace Navigation
	{
		id: 'nav.modeApi',
		label: 'API Mode',
		description: 'Switch workspace to API Explorer, Scenarios & Credentials',
		scope: 'navigation',
		defaultChord: 'Mod+1',
		allowInInput: true
	},
	{
		id: 'nav.modeCommand',
		label: 'Command Mode',
		description: 'Switch workspace to Command Scripts',
		scope: 'navigation',
		defaultChord: 'Mod+2',
		allowInInput: true
	},
	{
		id: 'nav.modeSync',
		label: 'Sync Mode',
		description: 'Switch workspace to Directory Sync & Diff',
		scope: 'navigation',
		defaultChord: 'Mod+3',
		allowInInput: true
	},
	{
		id: 'nav.modeDatabase',
		label: 'Database Mode',
		description: 'Switch workspace to Database Explorer, Migration & Importer',
		scope: 'navigation',
		defaultChord: 'Mod+4',
		allowInInput: true
	},
	{
		id: 'nav.toggleSidebar',
		label: 'Toggle Sidebar',
		description: 'Collapse or expand the active view sidebar',
		scope: 'navigation',
		defaultChord: 'Mod+B',
		allowInInput: true
	},
	{
		id: 'nav.focusSearch',
		label: 'Focus Search / Filter',
		description: 'Focus the primary search or filter input in the active view',
		scope: 'navigation',
		defaultChord: 'Mod+F',
		allowInInput: true
	},
	{
		id: 'nav.prevSubTab',
		label: 'Previous Mode Tab',
		description: 'Cycle backward through API or Database sub-tabs',
		scope: 'navigation',
		defaultChord: 'Mod+Shift+[',
		allowInInput: true
	},
	{
		id: 'nav.nextSubTab',
		label: 'Next Mode Tab',
		description: 'Cycle forward through API or Database sub-tabs',
		scope: 'navigation',
		defaultChord: 'Mod+Shift+]',
		allowInInput: true
	},

	// Execution & Actions
	{
		id: 'action.runPrimary',
		label: 'Send / Run Primary Action',
		description: 'Send API request, run Command script, or execute active SQL console',
		scope: 'actions',
		defaultChord: 'Mod+Enter',
		allowInInput: true,
		existing: true
	},

	// Database Explorer
	{
		id: 'db.newConsole',
		label: 'New SQL Console Tab',
		description: 'Open a new SQL console tab in Database Explorer',
		scope: 'database',
		defaultChord: 'Mod+T',
		allowInInput: true
	},
	{
		id: 'db.closeTab',
		label: 'Close Active DB Tab',
		description: 'Close the active tab in Database Explorer',
		scope: 'database',
		defaultChord: 'Mod+W',
		allowInInput: true,
		existing: true
	},
	{
		id: 'db.prevTab',
		label: 'Previous DB Tab',
		description: 'Switch to the previous open tab in Database Explorer',
		scope: 'database',
		defaultChord: 'Alt+[',
		allowInInput: true
	},
	{
		id: 'db.nextTab',
		label: 'Next DB Tab',
		description: 'Switch to the next open tab in Database Explorer',
		scope: 'database',
		defaultChord: 'Alt+]',
		allowInInput: true
	},
	{
		id: 'db.toggleHistory',
		label: 'Toggle SQL Query History',
		description: 'Open or collapse the SQL query history drawer',
		scope: 'database',
		defaultChord: 'Mod+Shift+H',
		allowInInput: true
	}
];

/** Non-rebindable universal conventions shown as reference in Settings. */
export const BUILTIN_KEYBIND_HINTS: BuiltInKeybindHint[] = [
	{
		id: 'builtin.escape',
		label: 'Close / Dismiss',
		description: 'Close active modal, popover, menu, or clear grid selection',
		chord: 'Escape'
	},
	{
		id: 'builtin.gridArrows',
		label: 'Grid Cell Navigation',
		description: 'Move active cell focus in the Database Data Grid',
		chord: '↑ ↓ ← →'
	},
	{
		id: 'builtin.gridEdit',
		label: 'Edit Selected Cell',
		description: 'Start inline editing on the focused Data Grid cell',
		chord: 'Enter / F2'
	},
	{
		id: 'builtin.gridClipboard',
		label: 'Copy / Paste Cell',
		description: 'Copy selected cells or paste clipboard into focused cell',
		chord: 'Mod+C / Mod+V'
	}
];

export const KEYBIND_BY_ID: Record<KeybindId, KeybindDefinition> = Object.fromEntries(
	KEYBIND_DEFINITIONS.map((def) => [def.id, def])
) as Record<KeybindId, KeybindDefinition>;

export function isMacPlatform(): boolean {
	if (typeof navigator === 'undefined') return false;
	const p = (navigator.platform || navigator.userAgent || '').toLowerCase();
	return p.includes('mac');
}

export function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
	if (target.isContentEditable) return true;
	if (target.closest('.cm-content')) return true;
	return false;
}

const CODE_TO_KEY: Record<string, string> = {
	BracketLeft: '[',
	BracketRight: ']',
	Comma: ',',
	Period: '.',
	Slash: '/',
	Backslash: '\\',
	Semicolon: ';',
	Quote: "'",
	Minus: '-',
	Equal: '=',
	Backquote: '`',
	Space: 'Space',
	Enter: 'Enter',
	Escape: 'Escape',
	Backspace: 'Backspace',
	Delete: 'Delete',
	Tab: 'Tab',
	ArrowUp: 'ArrowUp',
	ArrowDown: 'ArrowDown',
	ArrowLeft: 'ArrowLeft',
	ArrowRight: 'ArrowRight'
};

function canonicalKeyFromEvent(e: KeyboardEvent): string | null {
	const code = e.code || '';
	if (code.startsWith('Key') && code.length === 4) {
		return code.slice(3).toUpperCase();
	}
	if (code.startsWith('Digit') && code.length === 6) {
		return code.slice(5);
	}
	if (/^F([1-9]|1[0-2])$/.test(code)) {
		return code;
	}
	if (CODE_TO_KEY[code]) {
		return CODE_TO_KEY[code];
	}

	const raw = e.key;
	if (!raw) return null;
	if (raw === 'Meta' || raw === 'Control' || raw === 'Alt' || raw === 'Shift') {
		return null;
	}
	if (raw === ' ') return 'Space';
	if (raw.length === 1) return raw.toUpperCase();
	return raw;
}

export function normalizeChord(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return '';
	const parts = trimmed
		.split('+')
		.map((p) => p.trim())
		.filter(Boolean);
	let mod = false;
	let alt = false;
	let shift = false;
	let key = '';

	for (const part of parts) {
		const lower = part.toLowerCase();
		if (lower === 'mod' || lower === 'cmd' || lower === 'meta' || lower === 'ctrl' || lower === 'control') {
			mod = true;
		} else if (lower === 'alt' || lower === 'option' || lower === 'opt') {
			alt = true;
		} else if (lower === 'shift') {
			shift = true;
		} else {
			key = part.length === 1 ? part.toUpperCase() : part;
		}
	}

	if (!key) return '';
	const out: string[] = [];
	if (mod) out.push('Mod');
	if (alt) out.push('Alt');
	if (shift) out.push('Shift');
	out.push(key);
	return out.join('+');
}

export function recordKeyboardEvent(e: KeyboardEvent): string | null {
	const key = canonicalKeyFromEvent(e);
	if (!key) return null;
	const parts: string[] = [];
	if (e.metaKey || e.ctrlKey) parts.push('Mod');
	if (e.altKey) parts.push('Alt');
	if (e.shiftKey) parts.push('Shift');
	parts.push(key);
	return normalizeChord(parts.join('+'));
}

export function resolveKeybindChord(
	id: KeybindId,
	overrides?: Record<string, string>
): string {
	if (overrides && Object.prototype.hasOwnProperty.call(overrides, id)) {
		return normalizeChord(overrides[id] ?? '');
	}
	return KEYBIND_BY_ID[id]?.defaultChord ?? '';
}

export function matchesChord(e: KeyboardEvent, chord: string): boolean {
	const normalized = normalizeChord(chord);
	if (!normalized) return false;
	const parts = normalized.split('+');
	const targetKey = parts[parts.length - 1];
	const wantMod = parts.includes('Mod');
	const wantAlt = parts.includes('Alt');
	const wantShift = parts.includes('Shift');

	const hasMod = e.metaKey || e.ctrlKey;
	if (hasMod !== wantMod) return false;
	if (e.altKey !== wantAlt) return false;
	if (e.shiftKey !== wantShift) return false;

	const eventKey = canonicalKeyFromEvent(e);
	if (!eventKey) return false;
	return eventKey.toLowerCase() === targetKey.toLowerCase();
}

export function matchesKeybind(
	e: KeyboardEvent,
	id: KeybindId,
	overrides?: Record<string, string>
): boolean {
	const def = KEYBIND_BY_ID[id];
	if (!def) return false;
	const chord = resolveKeybindChord(id, overrides);
	if (!chord) return false;

	// If binding has no modifier keys (bare letter/punctuation), never hijack editable inputs.
	const hasModifier = chord.includes('Mod+') || chord.includes('Alt+');
	if ((!def.allowInInput || !hasModifier) && isEditableTarget(e.target)) {
		return false;
	}
	return matchesChord(e, chord);
}

const KEY_SYMBOLS_MAC: Record<string, string> = {
	Mod: '⌘',
	Alt: '⌥',
	Shift: '⇧',
	Enter: '↵',
	Escape: 'Esc',
	Backspace: '⌫',
	Delete: '⌦',
	Tab: '⇥',
	Space: 'Space',
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→'
};

const KEY_SYMBOLS_WIN: Record<string, string> = {
	Mod: 'Ctrl',
	Alt: 'Alt',
	Shift: 'Shift',
	Enter: 'Enter',
	Escape: 'Esc',
	Backspace: 'Bksp',
	Delete: 'Del',
	Tab: 'Tab',
	Space: 'Space',
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→'
};

export function formatChord(chord: string, mac = isMacPlatform()): string {
	const normalized = normalizeChord(chord);
	if (!normalized) return '';
	const parts = normalized.split('+');
	const map = mac ? KEY_SYMBOLS_MAC : KEY_SYMBOLS_WIN;
	const mapped = parts.map((p) => map[p] ?? p);
	return mac ? mapped.join('') : mapped.join('+');
}

export function findKeybindConflicts(
	overrides?: Record<string, string>
): Map<KeybindId, KeybindId[]> {
	const byChord = new Map<string, KeybindId[]>();
	for (const def of KEYBIND_DEFINITIONS) {
		const chord = resolveKeybindChord(def.id, overrides);
		if (!chord) continue;
		const list = byChord.get(chord) ?? [];
		list.push(def.id);
		byChord.set(chord, list);
	}
	const conflicts = new Map<KeybindId, KeybindId[]>();
	for (const ids of byChord.values()) {
		if (ids.length > 1) {
			for (const id of ids) {
				conflicts.set(
					id,
					ids.filter((other) => other !== id)
				);
			}
		}
	}
	return conflicts;
}
