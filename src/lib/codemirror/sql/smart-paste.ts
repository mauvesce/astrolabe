import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tokenizeSql } from './tokenizer';

const SAFE_NUMERIC_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function unwrapItem(raw: string): string {
	let s = raw.trim();
	// Strip a single trailing comma if someone copied lines from an existing list
	if (s.endsWith(',') && s.length > 1) {
		s = s.slice(0, -1).trim();
	}
	// Unwrap matching outer single or double quotes so we don't double-quote
	if (s.length >= 2) {
		if (s.startsWith("'") && s.endsWith("'")) {
			return s.slice(1, -1).replace(/''/g, "'");
		}
		if (s.startsWith('"') && s.endsWith('"')) {
			return s.slice(1, -1).replace(/""/g, '"');
		}
	}
	return s;
}

/**
 * Formats a newline- or tab-separated list of values for a SQL IN (...) clause.
 * Returns null if the clipboard text does not look like a multi-item list.
 */
export function formatSmartInList(clipboardText: string): string | null {
	if (!/[\r\n\t]/.test(clipboardText)) return null;
	const items = clipboardText
		.split(/\r?\n|\t/)
		.map(unwrapItem)
		.filter((s) => s.length > 0);
	if (items.length < 2) return null;

	const allNumeric = items.every((item) => SAFE_NUMERIC_RE.test(item));
	if (allNumeric) {
		return items.join(', ');
	}
	return items.map((item) => `'${item.replace(/'/g, "''")}'`).join(', ');
}

/**
 * Checks whether `from`..`to` in `doc` sits inside a SQL `IN (...)` value list
 * (excluding comments, string literals, and subqueries like `IN (SELECT ...)`).
 */
export function detectInClauseContext(
	doc: string,
	from: number,
	to: number
): { insideInList: boolean; needsLeadingComma: boolean; needsTrailingComma: boolean } {
	const { tokens, ignoredRanges } = tokenizeSql(doc);

	// Do not hijack paste inside a string literal or comment
	for (const range of ignoredRanges) {
		if (from > range.from && from < range.to) {
			return { insideInList: false, needsLeadingComma: false, needsTrailingComma: false };
		}
	}

	// Walk backwards through tokens before `from` to find the nearest unmatched `(`
	let depth = 0;
	let openParenIdx = -1;
	let lastBeforeIdx = -1;

	for (let i = tokens.length - 1; i >= 0; i--) {
		const tok = tokens[i];
		if (tok.to > from) continue;
		if (lastBeforeIdx === -1) lastBeforeIdx = i;

		if (tok.type === 'rparen') {
			depth++;
		} else if (tok.type === 'lparen') {
			if (depth === 0) {
				openParenIdx = i;
				break;
			}
			depth--;
		} else if (tok.type === 'semicolon' && depth === 0) {
			break;
		}
	}

	if (openParenIdx <= 0) {
		return { insideInList: false, needsLeadingComma: false, needsTrailingComma: false };
	}

	const beforeParen = tokens[openParenIdx - 1];
	if (beforeParen.type !== 'word' || beforeParen.value.toUpperCase() !== 'IN') {
		return { insideInList: false, needsLeadingComma: false, needsTrailingComma: false };
	}

	// Skip subqueries like `IN (SELECT ...)` or `IN (WITH ...)`
	const firstInside = tokens[openParenIdx + 1];
	if (
		firstInside &&
		firstInside.type === 'word' &&
		(firstInside.value.toUpperCase() === 'SELECT' || firstInside.value.toUpperCase() === 'WITH')
	) {
		return { insideInList: false, needsLeadingComma: false, needsTrailingComma: false };
	}

	const prevTok = lastBeforeIdx >= 0 ? tokens[lastBeforeIdx] : null;
	const nextTok = tokens.find((t) => t.from >= to) ?? null;

	const needsLeadingComma =
		prevTok !== null && prevTok.type !== 'lparen' && prevTok.type !== 'comma';
	const needsTrailingComma =
		nextTok !== null && nextTok.type !== 'rparen' && nextTok.type !== 'comma';

	return { insideInList: true, needsLeadingComma, needsTrailingComma };
}

/**
 * CodeMirror extension that intercepts pasting a multi-line or tab-separated
 * list of IDs/values inside a SQL `IN (...)` clause and auto-formats them as
 * a comma-separated (and auto-quoted when non-numeric) list.
 */
export function createSqlSmartPasteExtension(): Extension {
	return EditorView.domEventHandlers({
		paste(ev, view) {
			if (view.state.readOnly) return false;
			const text = ev.clipboardData?.getData('text/plain');
			if (!text) return false;

			const formatted = formatSmartInList(text);
			if (!formatted) return false;

			const sel = view.state.selection.main;
			const doc = view.state.doc.toString();
			const ctx = detectInClauseContext(doc, sel.from, sel.to);
			if (!ctx.insideInList) return false;

			ev.preventDefault();
			const insert = `${ctx.needsLeadingComma ? ', ' : ''}${formatted}${ctx.needsTrailingComma ? ', ' : ''}`;
			view.dispatch({
				changes: { from: sel.from, to: sel.to, insert },
				selection: { anchor: sel.from + insert.length },
				userEvent: 'input.paste'
			});
			return true;
		}
	});
}
