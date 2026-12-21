import * as i18n from '$lib/paraglide/messages';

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
	get global() {
		return i18n.kb_scope_global();
	},
	get navigation() {
		return i18n.kb_scope_navigation();
	},
	get actions() {
		return i18n.kb_scope_actions();
	},
	get database() {
		return i18n.kb_scope_database();
	}
};

export const KEYBIND_SCOPES: KeybindScope[] = ['global', 'navigation', 'actions', 'database'];

export const KEYBIND_DEFINITIONS: KeybindDefinition[] = [
	// Global & Modals
	{
		id: 'global.quickJump',
		get label() {
			return i18n.kb_quick_jump_label();
		},
		get description() {
			return i18n.kb_quick_jump_desc();
		},
		scope: 'global',
		defaultChord: 'Mod+K',
		allowInInput: true,
		existing: true
	},
	{
		id: 'global.commandPalette',
		get label() {
			return i18n.kb_cmd_palette_label();
		},
		get description() {
			return i18n.kb_cmd_palette_desc();
		},
		scope: 'global',
		defaultChord: 'Mod+Shift+P',
		allowInInput: true
	},
	{
		id: 'global.openSettings',
		get label() {
			return i18n.kb_open_settings_label();
		},
		get description() {
			return i18n.kb_open_settings_desc();
		},
		scope: 'global',
		defaultChord: 'Mod+,',
		allowInInput: true
	},
	{
		id: 'global.openConnections',
		get label() {
			return i18n.kb_open_conns_label();
		},
		get description() {
			return i18n.kb_open_conns_desc();
		},
		scope: 'global',
		defaultChord: 'Mod+Shift+C',
		allowInInput: true
	},
	{
		id: 'global.openAiPrompts',
		get label() {
			return i18n.kb_open_ai_label();
		},
		get description() {
			return i18n.kb_open_ai_desc();
		},
		scope: 'global',
		defaultChord: 'Mod+Shift+A',
		allowInInput: true
	},

	// Workspace Navigation
	{
		id: 'nav.modeApi',
		get label() {
			return i18n.kb_mode_api_label();
		},
		get description() {
			return i18n.kb_mode_api_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+1',
		allowInInput: true
	},
	{
		id: 'nav.modeCommand',
		get label() {
			return i18n.kb_mode_cmd_label();
		},
		get description() {
			return i18n.kb_mode_cmd_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+2',
		allowInInput: true
	},
	{
		id: 'nav.modeSync',
		get label() {
			return i18n.kb_mode_sync_label();
		},
		get description() {
			return i18n.kb_mode_sync_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+3',
		allowInInput: true
	},
	{
		id: 'nav.modeDatabase',
		get label() {
			return i18n.kb_mode_db_label();
		},
		get description() {
			return i18n.kb_mode_db_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+4',
		allowInInput: true
	},
	{
		id: 'nav.toggleSidebar',
		get label() {
			return i18n.kb_toggle_sidebar_label();
		},
		get description() {
			return i18n.kb_toggle_sidebar_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+B',
		allowInInput: true
	},
	{
		id: 'nav.focusSearch',
		get label() {
			return i18n.kb_focus_search_label();
		},
		get description() {
			return i18n.kb_focus_search_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+F',
		allowInInput: true
	},
	{
		id: 'nav.prevSubTab',
		get label() {
			return i18n.kb_prev_subtab_label();
		},
		get description() {
			return i18n.kb_prev_subtab_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+Shift+[',
		allowInInput: true
	},
	{
		id: 'nav.nextSubTab',
		get label() {
			return i18n.kb_next_subtab_label();
		},
		get description() {
			return i18n.kb_next_subtab_desc();
		},
		scope: 'navigation',
		defaultChord: 'Mod+Shift+]',
		allowInInput: true
	},

	// Execution & Actions
	{
		id: 'action.runPrimary',
		get label() {
			return i18n.kb_run_primary_label();
		},
		get description() {
			return i18n.kb_run_primary_desc();
		},
		scope: 'actions',
		defaultChord: 'Mod+Enter',
		allowInInput: true,
		existing: true
	},

	// Database Explorer
	{
		id: 'db.newConsole',
		get label() {
			return i18n.kb_new_console_label();
		},
		get description() {
			return i18n.kb_new_console_desc();
		},
		scope: 'database',
		defaultChord: 'Mod+T',
		allowInInput: true
	},
	{
		id: 'db.closeTab',
		get label() {
			return i18n.kb_close_tab_label();
		},
		get description() {
			return i18n.kb_close_tab_desc();
		},
		scope: 'database',
		defaultChord: 'Mod+W',
		allowInInput: true,
		existing: true
	},
	{
		id: 'db.prevTab',
		get label() {
			return i18n.kb_prev_tab_label();
		},
		get description() {
			return i18n.kb_prev_tab_desc();
		},
		scope: 'database',
		defaultChord: 'Alt+[',
		allowInInput: true
	},
	{
		id: 'db.nextTab',
		get label() {
			return i18n.kb_next_tab_label();
		},
		get description() {
			return i18n.kb_next_tab_desc();
		},
		scope: 'database',
		defaultChord: 'Alt+]',
		allowInInput: true
	},
	{
		id: 'db.toggleHistory',
		get label() {
			return i18n.kb_toggle_history_label();
		},
		get description() {
			return i18n.kb_toggle_history_desc();
		},
		scope: 'database',
		defaultChord: 'Mod+Shift+H',
		allowInInput: true
	}
];

/** Non-rebindable universal conventions shown as reference in Settings. */
export const BUILTIN_KEYBIND_HINTS: BuiltInKeybindHint[] = [
	{
		id: 'builtin.escape',
		get label() {
			return i18n.kb_builtin_escape_label();
		},
		get description() {
			return i18n.kb_builtin_escape_desc();
		},
		chord: 'Escape'
	},
	{
		id: 'builtin.gridArrows',
		get label() {
			return i18n.kb_builtin_arrows_label();
		},
		get description() {
			return i18n.kb_builtin_arrows_desc();
		},
		chord: '↑ ↓ ← →'
	},
	{
		id: 'builtin.gridEdit',
		get label() {
			return i18n.kb_builtin_edit_label();
		},
		get description() {
			return i18n.kb_builtin_edit_desc();
		},
		chord: 'Enter / F2'
	},
	{
		id: 'builtin.gridClipboard',
		get label() {
			return i18n.kb_builtin_clipboard_label();
		},
		get description() {
			return i18n.kb_builtin_clipboard_desc();
		},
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
