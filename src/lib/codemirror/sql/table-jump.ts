import { StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin } from '@codemirror/view';
import { resolveStatementScope } from './scope-resolver';
import { sliceActiveStatement } from './statement-slicer';
import { tokenizeSql } from './tokenizer';
import type { SqlSchemaCatalog } from './types';

export interface SqlTableJumpTarget {
	database: string;
	table: string;
	from: number;
	to: number;
}

export type SqlTableJumpHandler = (target: SqlTableJumpTarget) => void;

const setTableJumpRangeEffect = StateEffect.define<{ from: number; to: number } | null>();

const tableJumpMark = Decoration.mark({ class: 'cm-sql-table-link' });

const tableJumpDecorationField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(deco, tr) {
		if (tr.docChanged) return Decoration.none;
		for (const effect of tr.effects) {
			if (effect.is(setTableJumpRangeEffect)) {
				const range = effect.value;
				if (!range || range.from >= range.to) return Decoration.none;
				return Decoration.set([tableJumpMark.range(range.from, range.to)]);
			}
		}
		return deco;
	},
	provide: (f) => EditorView.decorations.from(f)
});

const tableJumpTheme = EditorView.baseTheme({
	'.cm-sql-table-link': {
		textDecoration: 'underline',
		textUnderlineOffset: '2px',
		cursor: 'pointer',
		color: 'var(--accent, #cba6f7)'
	},
	'.cm-sql-table-link *': {
		cursor: 'pointer'
	}
});

function isMac(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /mac/i.test(navigator.platform || navigator.userAgent || '');
}

function hasPrimaryModifier(ev: MouseEvent | KeyboardEvent): boolean {
	return isMac() ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
}

function findDatabaseKey(catalog: SqlSchemaCatalog, name: string): string | null {
	const lower = name.toLowerCase();
	for (const dbName of Object.keys(catalog.databases)) {
		if (dbName.toLowerCase() === lower) return dbName;
	}
	return null;
}

function findTableKey(
	tables: Record<string, unknown> | undefined,
	name: string
): string | null {
	if (!tables) return null;
	const lower = name.toLowerCase();
	for (const tblName of Object.keys(tables)) {
		if (tblName.toLowerCase() === lower) return tblName;
	}
	return null;
}

/**
 * Resolves a table/view reference at character offset `pos` in `doc` against `catalog`.
 * Supports both unqualified (`users`) and qualified (`mydb.users`) references,
 * while ignoring comments, string literals, CTEs, and column names (`u.id`).
 */
export function resolveTableAtPos(
	doc: string,
	pos: number,
	catalog: SqlSchemaCatalog
): SqlTableJumpTarget | null {
	if (pos < 0 || pos > doc.length) return null;
	const dbNames = Object.keys(catalog.databases);
	if (dbNames.length === 0) return null;

	const { tokens, ignoredRanges } = tokenizeSql(doc);
	for (const range of ignoredRanges) {
		if (pos >= range.from && pos <= range.to) return null;
	}

	const idx = tokens.findIndex(
		(t) => (t.type === 'word' || t.type === 'quoted') && pos >= t.from && pos <= t.to
	);
	if (idx === -1) return null;

	const tok = tokens[idx];
	const prev = tokens[idx - 1];
	const prev2 = tokens[idx - 2];
	const next = tokens[idx + 1];

	// Case 1: Qualified `qualifier.identifier`
	if (prev?.type === 'dot' && prev2 && (prev2.type === 'word' || prev2.type === 'quoted')) {
		const matchedDb = findDatabaseKey(catalog, prev2.value);
		if (!matchedDb) return null; // Likely `alias.column`, not `db.table`
		const matchedTable = findTableKey(catalog.databases[matchedDb], tok.value);
		if (!matchedTable) return null;
		return {
			database: matchedDb,
			table: matchedTable,
			from: tok.from,
			to: tok.to
		};
	}

	// If followed by a dot and matches a database name (e.g. hovering `mydb` in `mydb.users`), skip
	if (next?.type === 'dot' && findDatabaseKey(catalog, tok.value)) {
		return null;
	}

	// Skip CTE names defined in the active statement
	const activeStmt = sliceActiveStatement(doc, pos);
	const scope = resolveStatementScope(activeStmt.tokens, catalog, activeStmt.cursorOffset);
	if (scope.ctes.has(tok.value.toLowerCase())) {
		return null;
	}

	// Case 2: Unqualified table in defaultDatabase (or unique match across loaded databases)
	if (catalog.defaultDatabase) {
		const defDb = findDatabaseKey(catalog, catalog.defaultDatabase);
		if (defDb) {
			const matchedTable = findTableKey(catalog.databases[defDb], tok.value);
			if (matchedTable) {
				return {
					database: defDb,
					table: matchedTable,
					from: tok.from,
					to: tok.to
				};
			}
		}
	}

	// Fallback if defaultDatabase isn't set or only one database has this table
	const matches: Array<{ db: string; table: string }> = [];
	for (const dbName of dbNames) {
		const matchedTable = findTableKey(catalog.databases[dbName], tok.value);
		if (matchedTable) {
			matches.push({ db: dbName, table: matchedTable });
		}
	}
	if (matches.length === 1) {
		return {
			database: matches[0].db,
			table: matches[0].table,
			from: tok.from,
			to: tok.to
		};
	}

	return null;
}

/**
 * CodeMirror extension enabling Cmd+Click (macOS) / Ctrl+Click (Windows/Linux)
 * on SQL table/view names to jump directly to that object.
 */
export function createTableJumpExtension(
	getCatalog: (state: EditorState) => SqlSchemaCatalog,
	onOpenTable: SqlTableJumpHandler
): Extension {
	const hoverPlugin = ViewPlugin.fromClass(
		class {
			lastX = -1;
			lastY = -1;
			currentRange: { from: number; to: number } | null = null;
			private onKeyDown: (ev: KeyboardEvent) => void;
			private onKeyUp: () => void;
			private onBlur: () => void;

			constructor(private view: EditorView) {
				this.onKeyDown = (ev: KeyboardEvent) => {
					if (hasPrimaryModifier(ev) && this.lastX >= 0 && this.lastY >= 0) {
						this.updateAtCoords(this.lastX, this.lastY);
					}
				};
				this.onKeyUp = () => {
					this.clear();
				};
				this.onBlur = () => {
					this.clear();
				};
				window.addEventListener('keydown', this.onKeyDown);
				window.addEventListener('keyup', this.onKeyUp);
				window.addEventListener('blur', this.onBlur);
			}

			setRange(next: { from: number; to: number } | null) {
				if (
					this.currentRange?.from === next?.from &&
					this.currentRange?.to === next?.to
				) {
					return;
				}
				this.currentRange = next;
				this.view.dispatch({ effects: setTableJumpRangeEffect.of(next) });
			}

			clear() {
				this.setRange(null);
			}

			updateAtCoords(x: number, y: number) {
				const pos = this.view.posAtCoords({ x, y });
				if (pos === null) {
					this.clear();
					return;
				}
				const target = resolveTableAtPos(
					this.view.state.doc.toString(),
					pos,
					getCatalog(this.view.state)
				);
				this.setRange(target ? { from: target.from, to: target.to } : null);
			}

			destroy() {
				window.removeEventListener('keydown', this.onKeyDown);
				window.removeEventListener('keyup', this.onKeyUp);
				window.removeEventListener('blur', this.onBlur);
			}
		},
		{
			eventHandlers: {
				mousemove(ev) {
					this.lastX = ev.clientX;
					this.lastY = ev.clientY;
					if (hasPrimaryModifier(ev) && !ev.shiftKey && !ev.altKey) {
						this.updateAtCoords(ev.clientX, ev.clientY);
					} else if (this.currentRange) {
						this.clear();
					}
				},
				mouseleave() {
					this.lastX = -1;
					this.lastY = -1;
					this.clear();
				},
				mousedown(ev, view) {
					if (ev.button !== 0 || ev.shiftKey || ev.altKey || !hasPrimaryModifier(ev)) {
						return false;
					}
					const pos = view.posAtCoords({ x: ev.clientX, y: ev.clientY });
					if (pos === null) return false;
					const target = resolveTableAtPos(
						view.state.doc.toString(),
						pos,
						getCatalog(view.state)
					);
					if (!target) return false;

					ev.preventDefault();
					ev.stopPropagation();
					this.clear();
					onOpenTable(target);
					return true;
				}
			}
		}
	);

	return [tableJumpDecorationField, tableJumpTheme, hoverPlugin];
}
