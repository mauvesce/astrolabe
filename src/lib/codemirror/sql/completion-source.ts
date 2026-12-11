import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { findCaseInsensitiveKey, lookupTableMeta } from './catalog-lookup';
import { analyzeCursorContext } from './context-analyzer';
import { resolveStatementScope } from './scope-resolver';
import { sliceActiveStatement } from './statement-slicer';
import type { SqlColumnMeta, SqlSchemaCatalog, SqlToken, TableRef, CursorContext } from './types';
import { buildJoinOnCompletions } from './join-on-suggestions';

const PASSIVE_COLUMN_TRIGGER_KEYWORDS = new Set([
	'SELECT',
	'DISTINCT',
	'WHERE',
	'ON',
	'HAVING',
	'BY',
	'SET',
	'AND',
	'OR',
	'NOT',
	'WHEN',
	'THEN',
	'ELSE',
	'CASE'
]);

function findPrevToken(tokens: SqlToken[], cursorOffset: number): SqlToken | undefined {
	for (let i = tokens.length - 1; i >= 0; i--) {
		if (tokens[i].to <= cursorOffset) return tokens[i];
	}
	return undefined;
}

function shouldTriggerPassively(
	ctx: CursorContext,
	tokens: SqlToken[],
	cursorOffset: number,
	hasScopedTables: boolean
): boolean {
	if (ctx.kind === 'DOT_QUALIFIED' || ctx.kind === 'TABLE_POSITION' || ctx.kind === 'UPDATE_SET') {
		return true;
	}

	const prevTok = findPrevToken(tokens, cursorOffset);
	if (!prevTok) return false;

	if (ctx.kind === 'INSERT_COLUMNS') {
		return prevTok.type === 'lparen' || prevTok.type === 'comma';
	}

	if (ctx.kind === 'COLUMN_POSITION') {
		if (!hasScopedTables) return false;
		if (prevTok.type === 'comma' || prevTok.type === 'lparen' || prevTok.type === 'operator') {
			return true;
		}
		return prevTok.type === 'word' && PASSIVE_COLUMN_TRIGGER_KEYWORDS.has(prevTok.value.toUpperCase());
	}

	return false;
}

const SQL_KEYWORDS = [
	'SELECT',
	'FROM',
	'WHERE',
	'JOIN',
	'LEFT JOIN',
	'INNER JOIN',
	'RIGHT JOIN',
	'ON',
	'AND',
	'OR',
	'NOT',
	'IN',
	'IS NULL',
	'IS NOT NULL',
	'GROUP BY',
	'ORDER BY',
	'HAVING',
	'LIMIT',
	'OFFSET',
	'AS',
	'DISTINCT',
	'INSERT INTO',
	'VALUES',
	'UPDATE',
	'SET',
	'DELETE FROM',
	'WITH',
	'CASE',
	'WHEN',
	'THEN',
	'ELSE',
	'END',
	'COUNT',
	'SUM',
	'AVG',
	'MIN',
	'MAX'
];

const VALUE_LITERAL_KEYWORDS = ['NULL', 'DEFAULT', 'TRUE', 'FALSE', 'NOW()', 'CURRENT_TIMESTAMP'];

function resolveColumnsForRef(ref: TableRef, catalog: SqlSchemaCatalog): SqlColumnMeta[] {
	if (ref.virtualColumns) return ref.virtualColumns;
	return lookupTableMeta(catalog, ref.table, ref.database)?.meta.columns ?? [];
}

function columnToCompletion(
	col: SqlColumnMeta,
	sourceLabel: string,
	boost: number,
	qualify = false
): Completion {
	const flags: string[] = [];
	if (col.isPrimaryKey) flags.push('PK');
	if (col.foreignKey) flags.push(`FK → ${col.foreignKey.table}.${col.foreignKey.column}`);
	if (col.nullable === false) flags.push('NOT NULL');
	if (col.hasDefault) flags.push('DEFAULT');

	return {
		label: col.name,
		apply: qualify && sourceLabel !== '(subquery)' ? `${sourceLabel}.${col.name}` : undefined,
		type: 'property',
		detail: `${col.type} · ${sourceLabel}`,
		info: flags.length > 0 ? flags.join(' · ') : undefined,
		boost
	};
}

function buildFieldListCompletions(
	columns: SqlColumnMeta[],
	usedColumns: string[],
	mode: 'insert' | 'update'
): Completion[] {
	const usedSet = new Set(usedColumns.map((c) => c.toLowerCase()));
	const options: Completion[] = [];

	for (const col of columns) {
		const isUsed = usedSet.has(col.name.toLowerCase());
		const isRequired =
			mode === 'insert' && col.nullable === false && !col.hasDefault && !col.isPrimaryKey;

		const flags: string[] = [];
		if (col.isPrimaryKey) flags.push('PK');
		if (col.foreignKey) flags.push(`FK → ${col.foreignKey.table}.${col.foreignKey.column}`);
		if (col.nullable === false) flags.push('NOT NULL');
		if (col.hasDefault) flags.push('DEFAULT');

		if (isUsed) {
			options.push({
				label: col.name,
				type: 'property',
				detail: `✓ populated · ${col.type}`,
				info: flags.length > 0 ? flags.join(' · ') : undefined,
				boost: -50
			});
		} else {
			options.push({
				label: col.name,
				type: 'property',
				detail: isRequired ? `${col.type} · required` : col.type,
				info: flags.length > 0 ? flags.join(' · ') : undefined,
				boost: isRequired ? 98 : 88
			});
		}
	}

	return options;
}

/**
 * Pure completion computation — testable without mounting CodeMirror.
 */
export function computeSqlCompletions(
	doc: string,
	pos: number,
	catalog: SqlSchemaCatalog,
	explicit: boolean
): CompletionResult | null {
	const stmt = sliceActiveStatement(doc, pos);
	const ctx = analyzeCursorContext(stmt.tokens, stmt.ignoredRanges, stmt.cursorOffset);
	if (!ctx) return null;

	const scope = resolveStatementScope(stmt.tokens, catalog, stmt.cursorOffset);

	// Avoid popping up passively on arbitrary empty whitespace, but DO trigger
	// immediately after dots, table-introducing clauses, column clauses, commas, etc.
	if (
		!explicit &&
		ctx.prefix.length === 0 &&
		!shouldTriggerPassively(ctx, stmt.tokens, stmt.cursorOffset, scope.tables.length > 0)
	) {
		return null;
	}

	const options: Completion[] = [];
	const docFrom = stmt.offset + ctx.from;

	if (ctx.kind === 'DOT_QUALIFIED') {
		if (ctx.qualifiers.length === 1) {
			const qualifier = ctx.qualifiers[0];

			const scopedRef = scope.byAlias.get(qualifier.toLowerCase());
			if (scopedRef) {
				const cols = resolveColumnsForRef(scopedRef, catalog);
				const label = scopedRef.alias ?? scopedRef.table;
				for (const col of cols) {
					options.push(columnToCompletion(col, label, 95));
				}
			}

			const dbMatch = findCaseInsensitiveKey(catalog.databases, qualifier);
			if (dbMatch) {
				const [dbName, tables] = dbMatch;
				for (const tableName of Object.keys(tables)) {
					options.push({
						label: tableName,
						type: 'class',
						detail: dbName,
						boost: 85
					});
				}
			}

			if (options.length === 0) {
				const cte = scope.ctes.get(qualifier.toLowerCase());
				if (cte) {
					for (const col of cte.columns) {
						options.push(columnToCompletion(col, cte.name, 70));
					}
				} else {
					const found = lookupTableMeta(catalog, qualifier);
					if (found) {
						for (const col of found.meta.columns) {
							options.push(columnToCompletion(col, found.table, 60));
						}
					}
				}
			}
		} else if (ctx.qualifiers.length >= 2) {
			const dbName = ctx.qualifiers[ctx.qualifiers.length - 2];
			const tableName = ctx.qualifiers[ctx.qualifiers.length - 1];
			const found = lookupTableMeta(catalog, tableName, dbName);
			if (found) {
				for (const col of found.meta.columns) {
					options.push(columnToCompletion(col, `${found.database}.${found.table}`, 95));
				}
			}
		}

		return options.length > 0 ? { from: docFrom, options, validFor: /^[A-Za-z0-9_$]*$/ } : null;
	}

	if (ctx.kind === 'INSERT_COLUMNS' || ctx.kind === 'UPDATE_SET') {
		const found = lookupTableMeta(catalog, ctx.table, ctx.database);
		if (!found) return null;

		const fieldOptions = buildFieldListCompletions(
			found.meta.columns,
			ctx.usedColumns,
			ctx.kind === 'INSERT_COLUMNS' ? 'insert' : 'update'
		);

		return fieldOptions.length > 0
			? { from: docFrom, options: fieldOptions, validFor: /^[A-Za-z0-9_$]*$/ }
			: null;
	}

	if (ctx.kind === 'INSERT_VALUES') {
		const found = lookupTableMeta(catalog, ctx.table, ctx.database);
		let activeCol: SqlColumnMeta | undefined;

		if (found) {
			if (ctx.listedColumns) {
				const colName = ctx.listedColumns[ctx.valueIndex];
				if (colName) {
					activeCol = found.meta.columns.find(
						(c) => c.name.toLowerCase() === colName.toLowerCase()
					);
				}
			} else {
				activeCol = found.meta.columns[ctx.valueIndex];
			}
		}

		for (const kw of VALUE_LITERAL_KEYWORDS) {
			let boost = 20;
			let detail: string | undefined;

			if (kw === 'DEFAULT' && activeCol?.hasDefault) {
				boost = 95;
				detail = `default for ${activeCol.name}`;
			} else if (kw === 'NULL' && activeCol && activeCol.nullable !== false) {
				boost = 90;
				detail = `nullable (${activeCol.name})`;
			}

			options.push({ label: kw, type: 'keyword', detail, boost });
		}

		return { from: docFrom, options, validFor: /^[A-Za-z0-9_$]*$/ };
	}

	if (ctx.kind === 'TABLE_POSITION') {
		for (const cte of scope.ctes.values()) {
			options.push({
				label: cte.name,
				type: 'class',
				detail: 'CTE',
				boost: 98
			});
		}

		const defaultDb = catalog.defaultDatabase
			? findCaseInsensitiveKey(catalog.databases, catalog.defaultDatabase)
			: null;

		if (defaultDb) {
			for (const tableName of Object.keys(defaultDb[1])) {
				options.push({
					label: tableName,
					type: 'class',
					detail: defaultDb[0],
					boost: 95
				});
			}
		}

		for (const dbName of Object.keys(catalog.databases)) {
			options.push({
				label: dbName,
				type: 'namespace',
				detail: 'database',
				boost: 80
			});

			if (!defaultDb || dbName !== defaultDb[0]) {
				for (const tableName of Object.keys(catalog.databases[dbName])) {
					options.push({
						label: `${dbName}.${tableName}`,
						type: 'class',
						detail: dbName,
						boost: 50
					});
				}
			}
		}

		return options.length > 0 ? { from: docFrom, options, validFor: /^[A-Za-z0-9_$.]*$/ } : null;
	}

	if (ctx.kind === 'COLUMN_POSITION') {
		if (ctx.clause === 'ON') {
			const joinPredicates = buildJoinOnCompletions(
				stmt.tokens,
				stmt.cursorOffset,
				scope,
				catalog
			);
			options.push(...joinPredicates);
		}

		const seenAliases = new Set<string>();
		const multiTable = scope.tables.length > 1;

		for (const ref of scope.tables) {
			const cols = resolveColumnsForRef(ref, catalog);
			const sourceLabel = ref.alias ?? ref.table;

			if (sourceLabel !== '(subquery)') {
				const aliasKey = sourceLabel.toLowerCase();
				if (!seenAliases.has(aliasKey)) {
					seenAliases.add(aliasKey);
					const detail =
						ref.kind === 'subquery'
							? 'subquery'
							: ref.kind === 'cte'
								? ref.alias
									? `CTE alias → ${ref.table}`
									: 'CTE'
								: ref.alias
									? `alias → ${ref.table}`
									: 'table';

					options.push({
						label: sourceLabel,
						type: 'variable',
						detail,
						boost: 80
					});
				}
			}

			for (const col of cols) {
				options.push(columnToCompletion(col, sourceLabel, 90, multiTable));
			}
		}

		for (const kw of SQL_KEYWORDS) {
			options.push({ label: kw, type: 'keyword', boost: 10 });
		}

		return {
			from: docFrom,
			options,
			validFor: ctx.clause === 'ON' ? /^[A-Za-z0-9_$.]*$/ : /^[A-Za-z0-9_$]*$/
		};
	}

	for (const kw of SQL_KEYWORDS) {
		options.push({ label: kw, type: 'keyword', boost: 10 });
	}
	return { from: docFrom, options, validFor: /^[A-Za-z0-9_$]*$/ };
}

export function createSqlCompletionSource(
	getCatalog: (context: CompletionContext) => SqlSchemaCatalog
) {
	return (context: CompletionContext): CompletionResult | null => {
		const catalog = getCatalog(context);
		return computeSqlCompletions(
			context.state.doc.toString(),
			context.pos,
			catalog,
			context.explicit
		);
	};
}