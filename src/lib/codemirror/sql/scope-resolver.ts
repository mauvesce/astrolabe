import { lookupTableMeta } from './catalog-lookup';
import type {
	CteDefinition,
	ResolvedScope,
	SqlColumnMeta,
	SqlSchemaCatalog,
	SqlToken,
	TableRef
} from './types';

const NON_ALIAS_KEYWORDS = new Set([
	'WHERE',
	'JOIN',
	'INNER',
	'LEFT',
	'RIGHT',
	'FULL',
	'OUTER',
	'CROSS',
	'NATURAL',
	'STRAIGHT_JOIN',
	'ON',
	'USING',
	'GROUP',
	'ORDER',
	'HAVING',
	'LIMIT',
	'OFFSET',
	'FETCH',
	'UNION',
	'INTERSECT',
	'EXCEPT',
	'SET',
	'VALUES',
	'INTO',
	'SELECT',
	'FROM',
	'WINDOW',
	'FOR',
	'LOCK',
	'RETURNING',
	'AND',
	'OR',
	'END',
	'THEN',
	'ELSE',
	'WHEN',
	'CASE'
]);

const SELECT_STOP_KEYWORDS = new Set([
	'FROM',
	'WHERE',
	'GROUP',
	'ORDER',
	'HAVING',
	'LIMIT',
	'UNION',
	'INTERSECT',
	'EXCEPT',
	'INTO'
]);

const EXPRESSION_KEYWORDS = new Set([
	'AND',
	'OR',
	'NOT',
	'IN',
	'IS',
	'NULL',
	'TRUE',
	'FALSE',
	'CASE',
	'WHEN',
	'THEN',
	'ELSE',
	'END',
	'BETWEEN',
	'LIKE',
	'ILIKE',
	'ASC',
	'DESC',
	'OVER',
	'DISTINCT',
	'ALL'
]);

function isIdent(tok: SqlToken | undefined): tok is SqlToken {
	return tok !== undefined && (tok.type === 'word' || tok.type === 'quoted');
}

function isKeyword(tok: SqlToken | undefined, kw: string): boolean {
	return tok !== undefined && tok.type === 'word' && tok.value.toUpperCase() === kw;
}

function isNonAliasKeyword(tok: SqlToken | undefined): boolean {
	return tok !== undefined && tok.type === 'word' && NON_ALIAS_KEYWORDS.has(tok.value.toUpperCase());
}

/**
 * Given the index of an opening `(`, returns the index of its matching `)`,
 * or `tokens.length` if unclosed (fault-tolerant for mid-edit SQL).
 */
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

function isSubqueryBlock(innerTokens: SqlToken[]): boolean {
	const first = innerTokens[0];
	return isKeyword(first, 'SELECT') || isKeyword(first, 'WITH');
}

function findNestedCursorSubquery(
	tokens: SqlToken[],
	cursorOffset: number
): { tokens: SqlToken[]; isDerivedTable: boolean } | null {
	for (let i = 0; i < tokens.length; i++) {
		if (tokens[i].type !== 'lparen') continue;
		const rparenIdx = findMatchingRparen(tokens, i);
		const bodyFrom = tokens[i].to;
		const bodyTo =
			rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;

		if (cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
			const innerTokens = tokens.slice(i + 1, rparenIdx);
			if (isSubqueryBlock(innerTokens)) {
				return { tokens: innerTokens, isDerivedTable: false };
			}
			return findNestedCursorSubquery(innerTokens, cursorOffset);
		}
		i = rparenIdx;
	}
	return null;
}

function getColumnsForTableRef(
	ref: TableRef,
	catalog?: SqlSchemaCatalog
): SqlColumnMeta[] {
	if (ref.virtualColumns) return ref.virtualColumns;
	if (!catalog) return [];
	return lookupTableMeta(catalog, ref.table, ref.database)?.meta.columns ?? [];
}

function findColumnMetaInScope(
	scope: ResolvedScope,
	colName: string,
	qualifier: string | undefined,
	catalog?: SqlSchemaCatalog
): SqlColumnMeta | null {
	const targetLower = colName.toLowerCase();

	if (qualifier) {
		const ref = scope.byAlias.get(qualifier.toLowerCase());
		if (!ref) return null;
		const cols = getColumnsForTableRef(ref, catalog);
		return cols.find((c) => c.name.toLowerCase() === targetLower) ?? null;
	}

	for (const ref of scope.tables) {
		const cols = getColumnsForTableRef(ref, catalog);
		const match = cols.find((c) => c.name.toLowerCase() === targetLower);
		if (match) return match;
	}
	return null;
}

/**
 * Resolves the projected columns of a SELECT (or WITH ... SELECT) token slice.
 */
function extractSelectColumns(
	tokens: SqlToken[],
	catalog: SqlSchemaCatalog | undefined,
	outerCtes: Map<string, CteDefinition>
): SqlColumnMeta[] {
	if (tokens.length === 0) return [];

	// Handle nested WITH inside a subquery
	const ctes = new Map(outerCtes);
	let startIdx = 0;
	if (isKeyword(tokens[0], 'WITH')) {
		const parsed = parseCtes(tokens, catalog, ctes);
		startIdx = parsed.afterWithIdx;
	}

	// Find top-level SELECT
	let selectIdx = -1;
	let depth = 0;
	for (let i = startIdx; i < tokens.length; i++) {
		if (tokens[i].type === 'lparen') depth++;
		else if (tokens[i].type === 'rparen') depth = Math.max(0, depth - 1);
		else if (depth === 0 && isKeyword(tokens[i], 'SELECT')) {
			selectIdx = i;
			break;
		}
	}
	if (selectIdx === -1) return [];

	// Resolve this subquery's own FROM / JOIN scope so we can expand `*` and infer column types
	const innerScope = resolveQueryBlock(tokens.slice(startIdx), catalog, ctes);

	// Skip SELECT [DISTINCT | ALL]
	let projStart = selectIdx + 1;
	if (isKeyword(tokens[projStart], 'DISTINCT') || isKeyword(tokens[projStart], 'ALL')) {
		projStart++;
	}

	// Find end of projection list (top-level FROM / WHERE / UNION / etc.)
	let projEnd = tokens.length;
	depth = 0;
	for (let i = projStart; i < tokens.length; i++) {
		if (tokens[i].type === 'lparen') depth++;
		else if (tokens[i].type === 'rparen') depth = Math.max(0, depth - 1);
		else if (
			depth === 0 &&
			tokens[i].type === 'word' &&
			SELECT_STOP_KEYWORDS.has(tokens[i].value.toUpperCase())
		) {
			projEnd = i;
			break;
		}
	}

	// Split projections by top-level commas
	const items: SqlToken[][] = [];
	let current: SqlToken[] = [];
	depth = 0;
	for (let i = projStart; i < projEnd; i++) {
		const t = tokens[i];
		if (t.type === 'lparen') depth++;
		else if (t.type === 'rparen') depth = Math.max(0, depth - 1);
		if (depth === 0 && t.type === 'comma') {
			items.push(current);
			current = [];
		} else {
			current.push(t);
		}
	}
	if (current.length > 0) items.push(current);

	const columns: SqlColumnMeta[] = [];
	const seen = new Set<string>();
	const pushUnique = (col: SqlColumnMeta) => {
		const key = col.name.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		columns.push(col);
	};

	for (const expr of items) {
		if (expr.length === 0) continue;

		// Case 1: SELECT *
		if (expr.length === 1 && expr[0].type === 'operator' && expr[0].value === '*') {
			for (const ref of innerScope.tables) {
				for (const col of getColumnsForTableRef(ref, catalog)) {
					pushUnique(col);
				}
			}
			continue;
		}

		// Case 2: SELECT alias.*
		if (
			expr.length === 3 &&
			isIdent(expr[0]) &&
			expr[1].type === 'dot' &&
			expr[2].type === 'operator' &&
			expr[2].value === '*'
		) {
			const ref = innerScope.byAlias.get(expr[0].value.toLowerCase());
			if (ref) {
				for (const col of getColumnsForTableRef(ref, catalog)) {
					pushUnique(col);
				}
			}
			continue;
		}

		// Case 3: Explicit alias `... AS alias`
		const last = expr[expr.length - 1];
		const secondLast = expr[expr.length - 2];

		if (expr.length >= 3 && isIdent(last) && isKeyword(secondLast, 'AS')) {
			const baseExpr = expr.slice(0, -2);
			const inferred = inferSimpleColumnMeta(baseExpr, innerScope, catalog);
			pushUnique(
				inferred
					? { ...inferred, name: last.value }
					: { name: last.value, type: 'expr' }
			);
			continue;
		}

		// Case 4: Implicit alias `expr alias` (e.g. `COUNT(*) cnt`, `u.email user_email`)
		const canBeImplicitAlias =
			expr.length >= 2 &&
			isIdent(last) &&
			!(last.type === 'word' && EXPRESSION_KEYWORDS.has(last.value.toUpperCase())) &&
			secondLast.type !== 'dot' &&
			secondLast.type !== 'operator' &&
			secondLast.type !== 'lparen' &&
			!(secondLast.type === 'word' && EXPRESSION_KEYWORDS.has(secondLast.value.toUpperCase()));

		if (canBeImplicitAlias) {
			const baseExpr = expr.slice(0, -1);
			const inferred = inferSimpleColumnMeta(baseExpr, innerScope, catalog);
			pushUnique(
				inferred
					? { ...inferred, name: last.value }
					: { name: last.value, type: 'expr' }
			);
			continue;
		}

		// Case 5: Bare column or qualified column (`col` or `u.col`)
		const inferred = inferSimpleColumnMeta(expr, innerScope, catalog);
		if (inferred) {
			pushUnique(inferred);
		} else if (isIdent(last)) {
			pushUnique({ name: last.value, type: 'expr' });
		}
	}

	return columns;
}

function inferSimpleColumnMeta(
	expr: SqlToken[],
	scope: ResolvedScope,
	catalog?: SqlSchemaCatalog
): SqlColumnMeta | null {
	if (expr.length === 1 && isIdent(expr[0])) {
		return findColumnMetaInScope(scope, expr[0].value, undefined, catalog) ?? {
			name: expr[0].value,
			type: 'unknown'
		};
	}
	if (expr.length === 3 && isIdent(expr[0]) && expr[1].type === 'dot' && isIdent(expr[2])) {
		return findColumnMetaInScope(scope, expr[2].value, expr[0].value, catalog) ?? {
			name: expr[2].value,
			type: 'unknown'
		};
	}
	return null;
}

/**
 * Parses top-level WITH [RECURSIVE] cte_name [(col1, col2)] AS (SELECT ...), ...
 * If `cursorOffset` is inside one of the CTE bodies, returns `cursorInsideCte` so
 * the caller can resolve scope strictly inside that CTE.
 */
function parseCtes(
	tokens: SqlToken[],
	catalog: SqlSchemaCatalog | undefined,
	ctes: Map<string, CteDefinition>,
	cursorOffset?: number
): {
	afterWithIdx: number;
	cursorInsideCte?: { bodyTokens: SqlToken[]; priorCtes: Map<string, CteDefinition> };
} {
	let i = 1; // skip WITH
	const isRecursive = isKeyword(tokens[i], 'RECURSIVE');
	if (isRecursive) i++;

	while (i < tokens.length) {
		const nameTok = tokens[i];
		if (!isIdent(nameTok)) break;
		const cteName = nameTok.value;
		i++;

		// Optional explicit column list: WITH cte (a, b) AS (...)
		let explicitColumns: string[] | undefined;
		if (tokens[i]?.type === 'lparen') {
			const closeIdx = findMatchingRparen(tokens, i);
			explicitColumns = [];
			for (let k = i + 1; k < closeIdx; k++) {
				if (isIdent(tokens[k])) explicitColumns.push(tokens[k].value);
			}
			i = closeIdx + 1;
		}

		// Expect AS
		if (!isKeyword(tokens[i], 'AS')) break;
		i++;

		// Optional Postgres materialization hint: [NOT] MATERIALIZED
		if (isKeyword(tokens[i], 'NOT') && isKeyword(tokens[i + 1], 'MATERIALIZED')) {
			i += 2;
		} else if (isKeyword(tokens[i], 'MATERIALIZED')) {
			i++;
		}

		if (tokens[i]?.type !== 'lparen') break;

		const lparenIdx = i;
		const rparenIdx = findMatchingRparen(tokens, lparenIdx);
		const bodyTokens = tokens.slice(lparenIdx + 1, rparenIdx);
		const bodyFrom = tokens[lparenIdx].to;
		const bodyTo = rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;

		// Check if cursor is inside this CTE's body
		if (cursorOffset !== undefined && cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
			const priorCtes = new Map(ctes);
			if (isRecursive && explicitColumns) {
				priorCtes.set(cteName.toLowerCase(), {
					name: cteName,
					columns: explicitColumns.map((name) => ({ name, type: 'unknown' }))
				});
			}
			return { afterWithIdx: rparenIdx + 1, cursorInsideCte: { bodyTokens, priorCtes } };
		}

		const projected = extractSelectColumns(bodyTokens, catalog, ctes);
		const columns: SqlColumnMeta[] = explicitColumns
			? explicitColumns.map((colName, idx) => ({
					...(projected[idx] ?? { type: 'unknown' }),
					name: colName
				}))
			: projected;

		ctes.set(cteName.toLowerCase(), { name: cteName, columns });

		i = rparenIdx + 1;
		if (tokens[i]?.type === 'comma') {
			i++;
			continue;
		}
		break;
	}

	return { afterWithIdx: i };
}

function parseOptionalAlias(
	tokens: SqlToken[],
	idx: number
): { alias?: string; endPos?: number; nextIndex: number } {
	if (isKeyword(tokens[idx], 'AS') && isIdent(tokens[idx + 1])) {
		return { alias: tokens[idx + 1].value, endPos: tokens[idx + 1].to, nextIndex: idx + 2 };
	}
	if (isIdent(tokens[idx]) && !isNonAliasKeyword(tokens[idx])) {
		return { alias: tokens[idx].value, endPos: tokens[idx].to, nextIndex: idx + 1 };
	}
	return { nextIndex: idx };
}

function parseTableOrSubqueryRef(
	tokens: SqlToken[],
	idx: number,
	catalog: SqlSchemaCatalog | undefined,
	ctes: Map<string, CteDefinition>
): { ref: TableRef; nextIndex: number } | null {
	const first = tokens[idx];
	if (!first) return null;

	// Derived table subquery: (SELECT ...) [AS] alias
	if (first.type === 'lparen') {
		const rparenIdx = findMatchingRparen(tokens, idx);
		const innerTokens = tokens.slice(idx + 1, rparenIdx);
		const virtualColumns = extractSelectColumns(innerTokens, catalog, ctes);
		const afterParen = Math.min(rparenIdx + 1, tokens.length);
		const { alias, endPos, nextIndex } = parseOptionalAlias(tokens, afterParen);
		const closeTo = rparenIdx < tokens.length ? tokens[rparenIdx].to : first.to;

		return {
			ref: {
				kind: 'subquery',
				table: alias ?? '(subquery)',
				alias,
				virtualColumns,
				from: first.from,
				to: endPos ?? closeTo
			},
			nextIndex
		};
	}

	if (!isIdent(first) || isNonAliasKeyword(first)) return null;

	let database: string | undefined;
	let table = first.value;
	let endPos = first.to;
	let cursor = idx + 1;

	// Handle db.table
	if (tokens[cursor]?.type === 'dot' && isIdent(tokens[cursor + 1])) {
		database = table;
		table = tokens[cursor + 1].value;
		endPos = tokens[cursor + 1].to;
		cursor += 2;
	}

	const { alias, endPos: aliasEnd, nextIndex } = parseOptionalAlias(tokens, cursor);
	if (aliasEnd !== undefined) endPos = aliasEnd;

	const cteMatch = !database ? ctes.get(table.toLowerCase()) : undefined;
	if (cteMatch) {
		return {
			ref: {
				kind: 'cte',
				table: cteMatch.name,
				alias,
				virtualColumns: cteMatch.columns,
				from: first.from,
				to: endPos
			},
			nextIndex
		};
	}

	return {
		ref: {
			kind: 'table',
			database,
			table,
			alias,
			from: first.from,
			to: endPos
		},
		nextIndex
	};
}

function mergeScopes(inner: ResolvedScope, outer: ResolvedScope): ResolvedScope {
	const tables = [...inner.tables];
	const byAlias = new Map(inner.byAlias);
	const ctes = new Map(outer.ctes);
	for (const [k, v] of inner.ctes) ctes.set(k, v);

	for (const ref of outer.tables) {
		const key = (ref.alias ?? ref.table).toLowerCase();
		if (!byAlias.has(key)) {
			tables.push(ref);
			byAlias.set(key, ref);
		}
	}

	return { tables, byAlias, ctes };
}

function resolveQueryBlock(
	tokens: SqlToken[],
	catalog: SqlSchemaCatalog | undefined,
	inheritedCtes: Map<string, CteDefinition>,
	cursorOffset?: number
): ResolvedScope {
	const ctes = new Map(inheritedCtes);
	let startIdx = 0;

	if (isKeyword(tokens[0], 'WITH')) {
		const parsed = parseCtes(tokens, catalog, ctes, cursorOffset);
		if (parsed.cursorInsideCte) {
			return resolveQueryBlock(
				parsed.cursorInsideCte.bodyTokens,
				catalog,
				parsed.cursorInsideCte.priorCtes,
				cursorOffset
			);
		}
		startIdx = parsed.afterWithIdx;
	}

	const tables: TableRef[] = [];
	const byAlias = new Map<string, TableRef>();

	const register = (ref: TableRef) => {
		tables.push(ref);
		if (ref.alias) {
			byAlias.set(ref.alias.toLowerCase(), ref);
		}
		const tableKey = ref.table.toLowerCase();
		if (ref.kind !== 'subquery' && !byAlias.has(tableKey)) {
			byAlias.set(tableKey, ref);
		}
	};

	let cursorSubquery: { tokens: SqlToken[]; isDerivedTable: boolean } | null = null;
	let depth = 0;

	for (let i = startIdx; i < tokens.length; i++) {
		const tok = tokens[i];

		if (tok.type === 'lparen') {
			if (depth === 0) {
				const rparenIdx = findMatchingRparen(tokens, i);
				const bodyFrom = tok.to;
				const bodyTo =
					rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;

				if (cursorOffset !== undefined && cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
					const innerTokens = tokens.slice(i + 1, rparenIdx);
					if (isSubqueryBlock(innerTokens)) {
						const prev = tokens[i - 1];
						const isDerivedTable =
							isKeyword(prev, 'FROM') ||
							isKeyword(prev, 'JOIN') ||
							isKeyword(prev, 'STRAIGHT_JOIN') ||
							prev?.type === 'comma';
						cursorSubquery = { tokens: innerTokens, isDerivedTable };
					} else {
						const nested = findNestedCursorSubquery(innerTokens, cursorOffset);
						if (nested) cursorSubquery = nested;
					}
				}
				i = rparenIdx;
				continue;
			}
			depth++;
			continue;
		}
		if (tok.type === 'rparen') {
			depth = Math.max(0, depth - 1);
			continue;
		}
		if (depth > 0) continue;

		if (isKeyword(tok, 'FROM')) {
			let j = i + 1;
			while (j < tokens.length) {
				// Check if cursor is inside a derived table subquery here
				if (tokens[j]?.type === 'lparen' && cursorOffset !== undefined) {
					const rparenIdx = findMatchingRparen(tokens, j);
					const bodyFrom = tokens[j].to;
					const bodyTo =
						rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;
					if (cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
						const innerTokens = tokens.slice(j + 1, rparenIdx);
						if (isSubqueryBlock(innerTokens)) {
							cursorSubquery = { tokens: innerTokens, isDerivedTable: true };
						}
					}
				}

				const parsed = parseTableOrSubqueryRef(tokens, j, catalog, ctes);
				if (!parsed) break;
				register(parsed.ref);
				j = parsed.nextIndex;

				if (tokens[j]?.type === 'comma') {
					j++;
					continue;
				}
				break;
			}
			i = j - 1;
			continue;
		}

		if (isKeyword(tok, 'JOIN') || isKeyword(tok, 'STRAIGHT_JOIN')) {
			const nextIdx = i + 1;
			if (tokens[nextIdx]?.type === 'lparen' && cursorOffset !== undefined) {
				const rparenIdx = findMatchingRparen(tokens, nextIdx);
				const bodyFrom = tokens[nextIdx].to;
				const bodyTo =
					rparenIdx < tokens.length ? tokens[rparenIdx].from : Number.POSITIVE_INFINITY;
				if (cursorOffset >= bodyFrom && cursorOffset <= bodyTo) {
					const innerTokens = tokens.slice(nextIdx + 1, rparenIdx);
					if (isSubqueryBlock(innerTokens)) {
						cursorSubquery = { tokens: innerTokens, isDerivedTable: true };
					}
				}
			}

			const parsed = parseTableOrSubqueryRef(tokens, nextIdx, catalog, ctes);
			if (parsed) {
				register(parsed.ref);
				i = parsed.nextIndex - 1;
			}
			continue;
		}

		if (isKeyword(tok, 'UPDATE')) {
			const parsed = parseTableOrSubqueryRef(tokens, i + 1, catalog, ctes);
			if (parsed) {
				register(parsed.ref);
				i = parsed.nextIndex - 1;
			}
		}
	}

	const outerScope: ResolvedScope = { tables, byAlias, ctes };

	if (cursorSubquery) {
		const innerScope = resolveQueryBlock(cursorSubquery.tokens, catalog, ctes, cursorOffset);
		// Correlated subqueries (WHERE / SELECT / HAVING) can reference outer tables too
		return cursorSubquery.isDerivedTable ? innerScope : mergeScopes(innerScope, outerScope);
	}

	return outerScope;
}

export function resolveStatementScope(
	tokens: SqlToken[],
	catalog?: SqlSchemaCatalog,
	cursorOffset?: number
): ResolvedScope {
	return resolveQueryBlock(tokens, catalog, new Map(), cursorOffset);
}