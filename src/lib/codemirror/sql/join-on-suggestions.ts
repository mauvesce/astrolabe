import type { Completion } from '@codemirror/autocomplete';
import { lookupTableMeta } from './catalog-lookup';
import type {
	ResolvedScope,
	SqlColumnMeta,
	SqlSchemaCatalog,
	SqlToken,
	TableRef
} from './types';

function isIdent(tok: SqlToken | undefined): tok is SqlToken {
	return tok !== undefined && (tok.type === 'word' || tok.type === 'quoted');
}

function refLabel(ref: TableRef): string {
	return ref.alias ?? ref.table;
}

function resolveRefMeta(ref: TableRef, catalog: SqlSchemaCatalog) {
	if (ref.kind !== 'table') return null;
	return lookupTableMeta(catalog, ref.table, ref.database);
}

function fkMatchesTarget(
	col: SqlColumnMeta,
	targetTable: string,
	targetDatabase: string | undefined
): boolean {
	if (!col.foreignKey) return false;
	if (col.foreignKey.table.toLowerCase() !== targetTable.toLowerCase()) return false;
	if (
		col.foreignKey.database &&
		targetDatabase &&
		col.foreignKey.database.toLowerCase() !== targetDatabase.toLowerCase()
	) {
		return false;
	}
	return true;
}

/**
 * Checks whether the cursor is immediately on the RHS of `<lhs> = |` inside an ON clause.
 */
function detectOnRhsTarget(
	tokens: SqlToken[],
	cursorOffset: number
): { qualifier?: string; column: string } | null {
	let prevIdx = -1;
	for (let i = tokens.length - 1; i >= 0; i--) {
		const t = tokens[i];
		if (t.from <= cursorOffset && cursorOffset <= t.to && isIdent(t)) {
			prevIdx = i - 1;
			break;
		}
		if (t.to <= cursorOffset) {
			prevIdx = i;
			break;
		}
	}

	if (prevIdx < 1) return null;
	if (tokens[prevIdx].type !== 'operator' || tokens[prevIdx].value !== '=') {
		return null;
	}

	const lhsCol = tokens[prevIdx - 1];
	if (!isIdent(lhsCol)) return null;

	if (prevIdx >= 3 && tokens[prevIdx - 2].type === 'dot' && isIdent(tokens[prevIdx - 3])) {
		return {
			qualifier: tokens[prevIdx - 3].value,
			column: lhsCol.value
		};
	}

	return { column: lhsCol.value };
}

/**
 * Builds foreign-key join predicate completions when the cursor is inside a `JOIN ... ON` clause.
 */
export function buildJoinOnCompletions(
	tokens: SqlToken[],
	cursorOffset: number,
	scope: ResolvedScope,
	catalog: SqlSchemaCatalog
): Completion[] {
	// Only consider tables declared before the cursor so later JOINs don't steal focus
	const precedingTables = scope.tables.filter((ref) => ref.to <= cursorOffset);
	if (precedingTables.length < 2) return [];

	const options: Completion[] = [];
	const seen = new Set<string>();

	const pushUnique = (completion: Completion) => {
		const key = completion.label.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		options.push(completion);
	};

	// Case 1: RHS of `ON lhs_alias.lhs_col = |` -> suggest matching FK counterpart column
	const rhsTarget = detectOnRhsTarget(tokens, cursorOffset);
	if (rhsTarget) {
		const lhsRefs = rhsTarget.qualifier
			? precedingTables.filter(
					(r) =>
						refLabel(r).toLowerCase() === rhsTarget.qualifier!.toLowerCase() ||
						r.table.toLowerCase() === rhsTarget.qualifier!.toLowerCase()
				)
			: precedingTables;

		for (const lhsRef of lhsRefs) {
			const lhsFound = resolveRefMeta(lhsRef, catalog);
			if (!lhsFound) continue;

			const lhsCol = lhsFound.meta.columns.find(
				(c) => c.name.toLowerCase() === rhsTarget.column.toLowerCase()
			);
			if (!lhsCol) continue;

			for (const partner of precedingTables) {
				if (partner === lhsRef) continue;
				const partnerFound = resolveRefMeta(partner, catalog);
				if (!partnerFound) continue;

				const partnerName = refLabel(partner);

				// Forward FK: lhsRef.lhsCol -> partner.pk
				if (fkMatchesTarget(lhsCol, partnerFound.table, partnerFound.database)) {
					const targetCol = lhsCol.foreignKey!.column;
					pushUnique({
						label: `${partnerName}.${targetCol}`,
						type: 'property',
						detail: `FK match → ${partnerFound.table}.${targetCol}`,
						boost: 99
					});
				}

				// Reverse FK: partner.fkCol -> lhsRef.lhsCol
				for (const pCol of partnerFound.meta.columns) {
					if (
						fkMatchesTarget(pCol, lhsFound.table, lhsFound.database) &&
						pCol.foreignKey!.column.toLowerCase() === lhsCol.name.toLowerCase()
					) {
						pushUnique({
							label: `${partnerName}.${pCol.name}`,
							type: 'property',
							detail: `FK match ← ${partnerFound.table}.${pCol.name}`,
							boost: 99
						});
					}
				}
			}
		}

		return options;
	}

	// Case 2: Start of `ON |` (or after `AND |`) -> suggest full `a.col = b.col` predicates
	// Prioritize relationships involving the most recently joined table before the cursor.
	const joinedRef = precedingTables[precedingTables.length - 1];
	const joinedFound = resolveRefMeta(joinedRef, catalog);
	if (!joinedFound) return [];

	const joinedName = refLabel(joinedRef);
	const earlierRefs = precedingTables.slice(0, -1);

	for (const partner of earlierRefs) {
		const partnerFound = resolveRefMeta(partner, catalog);
		if (!partnerFound) continue;

		const partnerName = refLabel(partner);

		// Direction A: joined table has FK pointing to earlier table
		for (const jCol of joinedFound.meta.columns) {
			if (fkMatchesTarget(jCol, partnerFound.table, partnerFound.database)) {
				const targetCol = jCol.foreignKey!.column;
				pushUnique({
					label: `${joinedName}.${jCol.name} = ${partnerName}.${targetCol}`,
					type: 'interface',
					detail: `FK join (${joinedFound.table} → ${partnerFound.table})`,
					boost: 99
				});
			}
		}

		// Direction B: earlier table has FK pointing to joined table
		for (const pCol of partnerFound.meta.columns) {
			if (fkMatchesTarget(pCol, joinedFound.table, joinedFound.database)) {
				const targetCol = pCol.foreignKey!.column;
				pushUnique({
					label: `${joinedName}.${targetCol} = ${partnerName}.${pCol.name}`,
					type: 'interface',
					detail: `FK join (${partnerFound.table} → ${joinedFound.table})`,
					boost: 98
				});
			}
		}
	}

	return options;
}