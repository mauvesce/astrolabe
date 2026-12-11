import { isInsideIgnoredRange, type IgnoredRange } from './tokenizer';
import type { CursorContext, SqlClause, SqlToken } from './types';

const TABLE_INTRO_KEYWORDS = new Set(['FROM', 'JOIN', 'STRAIGHT_JOIN', 'INTO', 'UPDATE']);
const COLUMN_CLAUSE_KEYWORDS = new Set(['SELECT', 'WHERE', 'ON', 'HAVING', 'SET']);
const INSERT_MODIFIER_KEYWORDS = new Set([
	'LOW_PRIORITY',
	'DELAYED',
	'HIGH_PRIORITY',
	'IGNORE',
	'OR',
	'ABORT',
	'FAIL',
	'REPLACE',
	'ROLLBACK'
]);

function isIdent(tok: SqlToken | undefined): tok is SqlToken {
	return tok !== undefined && (tok.type === 'word' || tok.type === 'quoted');
}

function upperWord(tok: SqlToken | undefined): string | null {
	return tok && tok.type === 'word' ? tok.value.toUpperCase() : null;
}

function findMatchingRparen(tokens: SqlToken[], lparenIdx: number): number {
	let depth = 0;
	for (let i = lparenIdx; i < tokens.length; i++) {
		if (tokens[i].type === 'lparen') depth++;
		else if (tokens[i].type === 'rparen') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return tokens.length;
}

function detectInsertContext(
	tokens: SqlToken[],
	activeIdx: number,
	cursorOffset: number,
	from: number,
	prefix: string
): CursorContext | null {
	// Find top-level INSERT or REPLACE at the start of the statement (skipping any leading WITH CTEs)
	let insertIdx = -1;
	let depth = 0;
	for (let i = 0; i < tokens.length; i++) {
		if (tokens[i].type === 'lparen') depth++;
		else if (tokens[i].type === 'rparen') depth = Math.max(0, depth - 1);
		else if (depth === 0) {
			const w = upperWord(tokens[i]);
			if (w === 'INSERT' || w === 'REPLACE') {
				insertIdx = i;
				break;
			}
		}
	}
	if (insertIdx === -1) return null;

	let i = insertIdx + 1;
	while (i < tokens.length) {
		const w = upperWord(tokens[i]);
		if (w && INSERT_MODIFIER_KEYWORDS.has(w)) {
			i++;
			continue;
		}
		break;
	}
	if (upperWord(tokens[i]) === 'INTO') i++;

	// Parse target [db.]table
	if (!isIdent(tokens[i])) return null;
	let database: string | undefined;
	let table = tokens[i].value;
	i++;
	if (tokens[i]?.type === 'dot' && isIdent(tokens[i + 1])) {
		database = table;
		table = tokens[i + 1].value;
		i += 2;
	}

	// Optional column list: (col1, col2, ...)
	let listedColumns: string[] | undefined;
	if (tokens[i]?.type === 'lparen') {
		const lparenIdx = i;
		const rparenIdx = findMatchingRparen(tokens, lparenIdx);
		const bodyFrom = tokens[lparenIdx].to;
		const bodyTo =
			rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;

		if (cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
			const usedColumns: string[] = [];
			for (let k = lparenIdx + 1; k < rparenIdx; k++) {
				if (k === activeIdx) continue;
				if (isIdent(tokens[k])) {
					usedColumns.push(tokens[k].value);
				}
			}
			return {
				kind: 'INSERT_COLUMNS',
				database,
				table,
				usedColumns,
				from,
				prefix
			};
		}

		listedColumns = [];
		for (let k = lparenIdx + 1; k < rparenIdx; k++) {
			if (isIdent(tokens[k])) listedColumns.push(tokens[k].value);
		}
		i = rparenIdx + 1;
	}

	// Check VALUES / VALUE tuples
	const nextKw = upperWord(tokens[i]);
	if (nextKw !== 'VALUES' && nextKw !== 'VALUE') return null;
	i++;

	while (i < tokens.length) {
		if (tokens[i].type !== 'lparen') {
			i++;
			continue;
		}

		const lparenIdx = i;
		const rparenIdx = findMatchingRparen(tokens, lparenIdx);
		const bodyFrom = tokens[lparenIdx].to;
		const bodyTo =
			rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;

		if (cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
			// Walk inside the tuple to count top-level commas before the cursor,
			// and bail out if cursor is inside a nested `(SELECT ...)` subquery.
			let valueIndex = 0;
			let tupleDepth = 0;
			const openSubqueryStack: boolean[] = [];

			for (let k = lparenIdx + 1; k < rparenIdx; k++) {
				const t = tokens[k];
				if (t.from >= cursorOffset) break;

				if (t.type === 'lparen') {
					tupleDepth++;
					const nextW = upperWord(tokens[k + 1]);
					openSubqueryStack.push(nextW === 'SELECT' || nextW === 'WITH');
					continue;
				}
				if (t.type === 'rparen') {
					tupleDepth = Math.max(0, tupleDepth - 1);
					openSubqueryStack.pop();
					continue;
				}
				if (tupleDepth === 0 && t.type === 'comma' && t.to <= cursorOffset) {
					valueIndex++;
				}
			}

			// If cursor is inside a nested subquery inside VALUES, let normal SQL completion handle it
			if (openSubqueryStack.some(Boolean)) {
				return null;
			}

			return {
				kind: 'INSERT_VALUES',
				database,
				table,
				listedColumns,
				valueIndex,
				from,
				prefix
			};
		}

		i = rparenIdx + 1;
		if (tokens[i]?.type === 'comma') i++;
	}

	return null;
}

function detectUpdateSetContext(
	tokens: SqlToken[],
	setIdx: number,
	prevIdx: number,
	activeIdx: number,
	from: number,
	prefix: string
): CursorContext | null {
	// Only treat as UPDATE_SET LHS when immediately after `SET` or `,`
	const prevTok = tokens[prevIdx];
	if (prevIdx !== setIdx && prevTok?.type !== 'comma') {
		return null;
	}

	// Find UPDATE [db.]table before SET
	let updateIdx = -1;
	for (let i = setIdx - 1; i >= 0; i--) {
		if (upperWord(tokens[i]) === 'UPDATE') {
			updateIdx = i;
			break;
		}
	}
	if (updateIdx === -1) return null;

	let tIdx = updateIdx + 1;
	if (upperWord(tokens[tIdx]) === 'IGNORE' || upperWord(tokens[tIdx]) === 'ONLY') {
		tIdx++;
	}
	if (!isIdent(tokens[tIdx])) return null;

	let database: string | undefined;
	let table = tokens[tIdx].value;
	if (tokens[tIdx + 1]?.type === 'dot' && isIdent(tokens[tIdx + 2])) {
		database = table;
		table = tokens[tIdx + 2].value;
	}

	// Collect already-assigned LHS columns between SET and the cursor/WHERE
	const usedColumns: string[] = [];
	let depth = 0;
	let expectingLhs = true;

	for (let k = setIdx + 1; k < tokens.length; k++) {
		const t = tokens[k];
		if (t.type === 'lparen') {
			depth++;
			continue;
		}
		if (t.type === 'rparen') {
			depth = Math.max(0, depth - 1);
			continue;
		}
		if (depth > 0) continue;

		const w = upperWord(t);
		if (w === 'WHERE' || w === 'FROM' || w === 'RETURNING' || w === 'ORDER' || w === 'LIMIT') {
			break;
		}

		if (t.type === 'comma') {
			expectingLhs = true;
			continue;
		}

		if (expectingLhs && isIdent(t)) {
			// Handle optional `alias.col = ...`
			let colIdx = k;
			if (tokens[k + 1]?.type === 'dot' && isIdent(tokens[k + 2])) {
				colIdx = k + 2;
			}
			if (colIdx !== activeIdx && tokens[colIdx + 1]?.type === 'operator' && tokens[colIdx + 1].value === '=') {
				usedColumns.push(tokens[colIdx].value);
			}
			expectingLhs = false;
			k = colIdx;
		}
	}

	return {
		kind: 'UPDATE_SET',
		database,
		table,
		usedColumns,
		from,
		prefix
	};
}

export function analyzeCursorContext(
	tokens: SqlToken[],
	ignoredRanges: IgnoredRange[],
	cursorOffset: number,
	options?: { allowStrings?: boolean }
): CursorContext | null {
	if (isInsideIgnoredRange(cursorOffset, ignoredRanges, options)) {
		return null;
	}

	// Determine if cursor is inside or at the end of a word/quoted token
	let activeIdx = -1;
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t.from <= cursorOffset && cursorOffset <= t.to && isIdent(t)) {
			activeIdx = i;
			break;
		}
	}

	let from = cursorOffset;
	let prefix = '';
	let prevIdx = -1;

	if (activeIdx !== -1) {
		const active = tokens[activeIdx];
		from = active.type === 'quoted' ? active.from + 1 : active.from;
		prefix = active.raw.slice(active.type === 'quoted' ? 1 : 0, cursorOffset - active.from);
		prevIdx = activeIdx - 1;
	} else {
		for (let i = tokens.length - 1; i >= 0; i--) {
			if (tokens[i].to <= cursorOffset) {
				prevIdx = i;
				break;
			}
		}
	}

	// 1. Check DOT_QUALIFIED: `alias.` or `db.table.`
	if (prevIdx >= 0 && tokens[prevIdx].type === 'dot') {
		const qualifiers: string[] = [];
		let k = prevIdx;
		while (k >= 1 && tokens[k].type === 'dot' && isIdent(tokens[k - 1])) {
			qualifiers.unshift(tokens[k - 1].value);
			k -= 2;
		}
		if (qualifiers.length > 0) {
			return { kind: 'DOT_QUALIFIED', qualifiers, from, prefix };
		}
	}

	// 2. Check immediate TABLE_POSITION: `FROM |`, `JOIN |`, `INTO |`, `UPDATE |`
	const prevWord = upperWord(tokens[prevIdx]);
	if (prevWord && TABLE_INTRO_KEYWORDS.has(prevWord)) {
		return { kind: 'TABLE_POSITION', from, prefix };
	}

	// 3. Check INSERT column list / VALUES tuple context
	const insertCtx = detectInsertContext(tokens, activeIdx, cursorOffset, from, prefix);
	if (insertCtx) {
		return insertCtx;
	}

	// 4. Scan backward to determine enclosing clause
	let parenDepth = 0;
	for (let i = prevIdx; i >= 0; i--) {
		const tok = tokens[i];
		if (tok.type === 'rparen') {
			parenDepth++;
			continue;
		}
		if (tok.type === 'lparen') {
			if (parenDepth > 0) {
				parenDepth--;
				continue;
			}
			continue;
		}
		if (parenDepth > 0) continue;

		const word = upperWord(tok);
		if (!word) continue;

		if (word === 'SET') {
			const updateSet = detectUpdateSetContext(tokens, i, prevIdx, activeIdx, from, prefix);
			if (updateSet) return updateSet;
			return { kind: 'COLUMN_POSITION', clause: 'SET', from, prefix };
		}

		if (word === 'BY' && i > 0) {
			const beforeBy = upperWord(tokens[i - 1]);
			if (beforeBy === 'GROUP') {
				return { kind: 'COLUMN_POSITION', clause: 'GROUP_BY', from, prefix };
			}
			if (beforeBy === 'ORDER') {
				return { kind: 'COLUMN_POSITION', clause: 'ORDER_BY', from, prefix };
			}
		}

		if (COLUMN_CLAUSE_KEYWORDS.has(word)) {
			return { kind: 'COLUMN_POSITION', clause: word as SqlClause, from, prefix };
		}

		if (TABLE_INTRO_KEYWORDS.has(word)) {
			if (tokens[prevIdx]?.type === 'comma') {
				return { kind: 'TABLE_POSITION', from, prefix };
			}
			return { kind: 'GENERAL', from, prefix };
		}
	}

	return { kind: 'GENERAL', from, prefix };
}