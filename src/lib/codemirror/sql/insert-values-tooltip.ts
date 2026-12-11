import { StateField, type EditorState, type Extension } from '@codemirror/state';
import { showTooltip, type Tooltip } from '@codemirror/view';
import { lookupTableMeta } from './catalog-lookup';
import { analyzeCursorContext } from './context-analyzer';
import { sliceActiveStatement } from './statement-slicer';
import type { InsertValuesHint, SqlColumnMeta, SqlSchemaCatalog } from './types';

/**
 * Pure helper — computes the active parameter hint when the cursor is inside `INSERT ... VALUES (...)`.
 */
export function computeInsertValuesHint(
	doc: string,
	pos: number,
	catalog: SqlSchemaCatalog
): InsertValuesHint | null {
	const stmt = sliceActiveStatement(doc, pos);
	const ctx = analyzeCursorContext(stmt.tokens, stmt.ignoredRanges, stmt.cursorOffset, {
		allowStrings: true
	});
	if (!ctx || ctx.kind !== 'INSERT_VALUES') return null;

	const found = lookupTableMeta(catalog, ctx.table, ctx.database);
	const schemaCols = found?.meta.columns ?? [];

	let columns: Array<{ name: string; meta?: SqlColumnMeta }>;

	if (ctx.listedColumns && ctx.listedColumns.length > 0) {
		columns = ctx.listedColumns.map((name) => ({
			name,
			meta: schemaCols.find((c) => c.name.toLowerCase() === name.toLowerCase())
		}));
	} else if (schemaCols.length > 0) {
		columns = schemaCols.map((meta) => ({ name: meta.name, meta }));
	} else {
		return null;
	}

	return {
		table: found?.table ?? ctx.table,
		database: found?.database ?? ctx.database,
		activeIndex: ctx.valueIndex,
		columns,
		overflow: ctx.valueIndex >= columns.length
	};
}

function buildTooltipDom(hint: InsertValuesHint): HTMLElement {
	const root = document.createElement('div');
	root.style.cssText =
		'padding: 4px 8px; font-family: var(--font-mono); font-size: 11.5px; line-height: 1.4; color: var(--ink); max-width: 520px; white-space: nowrap; overflow-x: auto;';

	if (hint.overflow) {
		root.textContent = `${hint.table}: extra value at position ${hint.activeIndex + 1} (expected ${hint.columns.length})`;
		return root;
	}

	const active = hint.columns[hint.activeIndex];
	const header = document.createElement('div');

	hint.columns.forEach((col, idx) => {
		if (idx > 0) {
			const sep = document.createElement('span');
			sep.textContent = ', ';
			sep.style.color = 'var(--ink2)';
			header.appendChild(sep);
		}
		const span = document.createElement('span');
		span.textContent = col.name;
		if (idx === hint.activeIndex) {
			span.style.fontWeight = '600';
			span.style.textDecoration = 'underline';
			span.style.textUnderlineOffset = '2px';
		} else {
			span.style.color = 'var(--ink2)';
		}
		header.appendChild(span);
	});
	root.appendChild(header);

	if (active?.meta) {
		const metaLine = document.createElement('div');
		metaLine.style.cssText = 'font-size: 10.5px; color: var(--ink2); margin-top: 2px;';
		const parts = [active.meta.type];
		if (active.meta.isPrimaryKey) parts.push('PK');
		if (active.meta.nullable === false) parts.push('NOT NULL');
		else parts.push('NULLABLE');
		if (active.meta.hasDefault) parts.push('DEFAULT');
		if (active.meta.foreignKey) {
			parts.push(`FK → ${active.meta.foreignKey.table}.${active.meta.foreignKey.column}`);
		}
		metaLine.textContent = `${active.name}: ${parts.join(' · ')}`;
		root.appendChild(metaLine);
	}

	return root;
}

export function createInsertValuesTooltipExtension(
	getCatalog: (state: EditorState) => SqlSchemaCatalog
): Extension {
	const getTooltip = (state: EditorState): Tooltip | null => {
		const sel = state.selection.main;
		if (!sel.empty) return null;

		const hint = computeInsertValuesHint(state.doc.toString(), sel.head, getCatalog(state));
		if (!hint) return null;

		return {
			pos: sel.head,
			above: true,
			create: () => ({ dom: buildTooltipDom(hint) })
		};
	};

	const tooltipField = StateField.define<Tooltip | null>({
		create: (state) => getTooltip(state),
		update(value, tr) {
			if (!tr.docChanged && !tr.selection && tr.effects.length === 0) return value;
			return getTooltip(tr.state);
		},
		provide: (f) => showTooltip.from(f)
	});

	return tooltipField;
}