<script module lang="ts">
	const scrollXMemory = new Map<string, number>();
</script>

<script lang="ts">
	import { quoteEngineIdentifier } from '$lib/utils/sql-engines';
	import * as m from '$lib/paraglide/messages';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type {
		DbExplorerColumn,
		DbExplorerGridResult,
		DbExplorerRowRecord,
		DbExplorerTab
	} from '$lib/types/db-explorer';
	import { formatGridSelection } from '$lib/utils/db-explorer-copy';
	import {
		formatSqlLiteral,
		inferValueFormat,
		isLongOrStructuredValue
	} from '$lib/utils/db-explorer-engine';
	import PhIcon from '../PhIcon.svelte';
	import { Button, EmptyState, Input, PopoverMenu, SearchInput, StatusNotice } from '../ui';
	import { MENU_IN, MENU_OUT, subtleShift } from '../ui/transitions';
	import DbExplorerFkPopover, { type FkTargetInfo } from './DbExplorerFkPopover.svelte';

	interface Props {
		explorer: DbExplorerStore;
		tab: DbExplorerTab;
		readOnlyOverride?: boolean;
		onApplyFilterClause?: (expr: string) => void;
		onSortColumn?: (colName: string, dir: 'ASC' | 'DESC' | null) => void;
	}

	let {
		explorer,
		tab,
		readOnlyOverride = false,
		onApplyFilterClause,
		onSortColumn
	}: Props = $props();

	let result = $derived(tab.result);
	let editable = $derived(!readOnlyOverride && Boolean(result?.editable));

	let allOrderedColumns = $derived.by((): DbExplorerColumn[] => {
		if (!result) return [];
		if (tab.columnOrder.length === 0) return result.columns;
		const byName = new Map(result.columns.map((c) => [c.name, c]));
		const ordered: DbExplorerColumn[] = [];
		for (const name of tab.columnOrder) {
			const c = byName.get(name);
			if (c) ordered.push(c);
		}
		for (const c of result.columns) {
			if (!ordered.some((x) => x.name === c.name)) ordered.push(c);
		}
		return ordered;
	});

	let hiddenColumnSet = $derived(new Set(tab.hiddenColumns ?? []));

	let orderedColumns = $derived.by((): DbExplorerColumn[] => {
		if (hiddenColumnSet.size === 0) return allOrderedColumns;
		const visible = allOrderedColumns.filter((c) => !hiddenColumnSet.has(c.name));
		return visible.length > 0 ? visible : allOrderedColumns;
	});

	let displayRows = $derived.by((): DbExplorerRowRecord[] => {
		const fetched = result?.rows ?? [];
		if (tab.insertedRows.length === 0) return fetched;
		return [...tab.insertedRows, ...fetched];
	});

	let selectedRowKeySet = $derived(new Set(tab.selectedRowKeys));
	let selectedColumnSet = $derived(new Set(tab.selectedColumns));
	let deletedRowKeySet = $derived(new Set(tab.deletedRowKeys));
	let rowByKeyMap = $derived(new Map(displayRows.map((r) => [r.__rowKey, r])));

	// Single hovered cell state — avoids mounting <PhIcon> action overlays in every <td>
	let hoveredCell = $state<{ rowKey: string; column: string } | null>(null);

	let effectiveSelectedRows = $derived.by((): DbExplorerRowRecord[] => {
		if (tab.selectedRowKeys.length === 0) return [];
		return displayRows.filter((r) => selectedRowKeySet.has(r.__rowKey));
	});

	let effectiveSelectedColumns = $derived.by((): DbExplorerColumn[] => {
		if (tab.selectedColumns.length === 0) return orderedColumns;
		return orderedColumns.filter((c) => selectedColumnSet.has(c.name));
	});

	let hasSelection = $derived(effectiveSelectedRows.length > 0 && effectiveSelectedColumns.length > 0);

	// Selection anchor for Shift+click ranges
	let anchorCell = $state<{ rowKey: string; column: string } | null>(null);

	function isCellInSelection(rowKey: string, colName: string): boolean {
		if (!selectedRowKeySet.has(rowKey)) return false;
		if (tab.selectedColumns.length === 0) return true;
		return selectedColumnSet.has(colName);
	}

	type TemporalKind = 'date' | 'datetime' | null;

	function hasSchemaDefault(col: DbExplorerColumn): boolean {
		return Boolean(
			col.autoIncrement ||
				(col.defaultValue !== null && col.defaultValue !== undefined && col.defaultValue.trim() !== '')
		);
	}

	function isCellUsingDefault(row: DbExplorerRowRecord, col: DbExplorerColumn, val: unknown): boolean {
		return Boolean(row.__isNew && hasSchemaDefault(col) && val === undefined);
	}

	function getTemporalKind(col: DbExplorerColumn): TemporalKind {
		const t = col.type.toLowerCase();
		if (
			/\b(timestamp|timestamptz|datetime|datetime2|smalldatetime|datetimeoffset)\b/.test(t) ||
			t.includes('timestamp') ||
			t.includes('datetime')
		) {
			return 'datetime';
		}
		if (t === 'date' || /\bdate\b/.test(t)) {
			return 'date';
		}
		return null;
	}

	function parseTemporalParts(raw: string): {
		date: string;
		time: string;
		tz: string;
		useT: boolean;
	} {
		const trimmed = raw.trim();
		if (!trimmed) return { date: '', time: '', tz: '', useT: false };
		const match = trimmed.match(
			/^(\d{4}-\d{2}-\d{2})(?:([T ])(\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i
		);
		if (match) {
			const rawTime = match[3] || '';
			const time = rawTime.length === 5 ? `${rawTime}:00` : rawTime;
			return {
				date: match[1],
				time,
				tz: match[4] || '',
				useT: match[2]?.toUpperCase() === 'T'
			};
		}
		const d = new Date(trimmed);
		if (!Number.isNaN(d.getTime())) {
			const pad = (n: number) => String(n).padStart(2, '0');
			return {
				date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
				time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
				tz: '',
				useT: false
			};
		}
		return { date: '', time: '', tz: '', useT: false };
	}

	function composeTemporalDraft(
		kind: 'date' | 'datetime',
		date: string,
		time: string,
		tz: string,
		useT: boolean
	): string {
		if (!date) return '';
		if (kind === 'date') return date;
		return `${date}${useT ? 'T' : ' '}${time || '00:00:00'}${tz}`;
	}

	function resolveForeignKeyTarget(col: DbExplorerColumn): FkTargetInfo | null {
		if (!col.isForeignKey) return null;
		const tbl = explorer.getTable(tab.connectionId, tab.database, tab.objectName);
		if (tbl?.constraints) {
			for (const con of tbl.constraints) {
				if (con.kind !== 'FOREIGN KEY') continue;
				const mapping = con.fkMappings?.find(
					(m) => m.column.toLowerCase() === col.name.toLowerCase()
				);
				if (mapping && mapping.refTable && mapping.refColumn) {
					return {
						refDatabase: mapping.refDatabase || con.refDatabase || tab.database,
						refTable: mapping.refTable,
						refColumn: mapping.refColumn
					};
				}
				const colIdx = con.columns.findIndex((c) => c.toLowerCase() === col.name.toLowerCase());
				if (colIdx >= 0 && con.refTable) {
					const refCol = con.refColumns?.[colIdx] || con.refColumns?.[0];
					if (refCol) {
						return {
							refDatabase: con.refDatabase || tab.database,
							refTable: con.refTable,
							refColumn: refCol
						};
					}
				}
			}
		}
		if (col.foreignKeyRef) {
			const lastDot = col.foreignKeyRef.lastIndexOf('.');
			if (lastDot > 0 && lastDot < col.foreignKeyRef.length - 1) {
				return {
					refDatabase: tab.database,
					refTable: col.foreignKeyRef.slice(0, lastDot),
					refColumn: col.foreignKeyRef.slice(lastDot + 1)
				};
			}
		}
		return null;
	}

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	// Inline editing state
	let editingCell = $state<{
		rowKey: string;
		column: string;
		draft: string;
		isNull: boolean;
		isDefault: boolean;
		isNewRow: boolean;
		temporalKind: TemporalKind;
		datePart: string;
		timePart: string;
		tzSuffix: string;
		useT: boolean;
	} | null>(null);
	let editInputEl = $state<HTMLInputElement | null>(null);
	let activeEditorCellEl = $state<HTMLTableCellElement | null>(null);
	let activeEditorPortalEl = $state<HTMLDivElement | null>(null);
	let gridScrollEl = $state<HTMLDivElement | null>(null);
	let floatingBarPos = $state<{
		top: number;
		left: number;
		minWidth: number;
		origin: string;
		visible: boolean;
	} | null>(null);

	let activeEditCol = $derived.by(() =>
		editingCell ? orderedColumns.find((c) => c.name === editingCell!.column) : undefined
	);

	let showFloatingActionBar = $derived.by(() => {
		if (!editingCell || !activeEditCol) return false;
		return Boolean(
			activeEditCol.nullable ||
				hasSchemaDefault(activeEditCol) ||
				editingCell.temporalKind === 'datetime'
		);
	});

	// Foreign Key related fields popover state & hover-intent timer
	const FK_HOVER_DELAY_MS = 500;
	let fkHoverTimer: ReturnType<typeof setTimeout> | null = null;
	let fkPreviewCache = new Map<string, DbExplorerGridResult>();

	let fkPopover = $state<{
		mode: 'hover' | 'interactive';
		rowKey: string;
		column: string;
		target: FkTargetInfo;
		value: unknown;
		anchorRect: { top: number; left: number; bottom: number; right: number; width: number };
	} | null>(null);

	function fkCacheKey(target: FkTargetInfo, value: unknown): string {
		return `${tab.connectionId}::${target.refDatabase}::${target.refTable}::${target.refColumn}::${String(value)}`;
	}

	function cancelFkHoverIntent(dismissHoverPopover = false) {
		if (fkHoverTimer) {
			clearTimeout(fkHoverTimer);
			fkHoverTimer = null;
		}
		if (dismissHoverPopover && fkPopover?.mode === 'hover') {
			fkPopover = null;
		}
	}

	function scheduleFkHoverIntent(
		row: DbExplorerRowRecord,
		col: DbExplorerColumn,
		val: unknown,
		cellEl: HTMLTableCellElement
	) {
		if (editingCell || ctxMenu?.open) return;
		if (fkPopover?.mode === 'interactive') return;
		if (typeof window !== 'undefined' && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
			return;
		}
		const target = resolveForeignKeyTarget(col);
		if (!target || val === null || val === undefined || isCellUsingDefault(row, col, val)) return;

		cancelFkHoverIntent(false);
		fkHoverTimer = setTimeout(() => {
			fkHoverTimer = null;
			if (editingCell || ctxMenu?.open || fkPopover?.mode === 'interactive') return;
			const rect = cellEl.getBoundingClientRect();
			fkPopover = {
				mode: 'hover',
				rowKey: row.__rowKey,
				column: col.name,
				target,
				value: val,
				anchorRect: {
					top: rect.top,
					left: rect.left,
					bottom: rect.bottom,
					right: rect.right,
					width: rect.width
				}
			};
		}, FK_HOVER_DELAY_MS);
	}

	$effect(() => {
		const scroller = gridScrollEl;
		const activeTabId = tab.id;
		// Track columns length so scroll restores cleanly after a tab finishes loading its table
		const _colCount = orderedColumns.length;
		void _colCount;
		if (!scroller) return;

		let restoring = true;
		const targetX = scrollXMemory.get(activeTabId) ?? 0;
		scroller.scrollLeft = targetX;
		let lastScrollLeft = scroller.scrollLeft;

		const rafId = requestAnimationFrame(() => {
			if (gridScrollEl === scroller) {
				scroller.scrollLeft = targetX;
				lastScrollLeft = scroller.scrollLeft;
			}
			restoring = false;
		});

		const onScroll = () => {
			if (fkHoverTimer || fkPopover?.mode === 'hover') {
				cancelFkHoverIntent(true);
			}
			if (hoveredCell) {
				hoveredCell = null;
			}
			if (!restoring) {
				const curLeft = scroller.scrollLeft;
				if (curLeft !== lastScrollLeft) {
					lastScrollLeft = curLeft;
					scrollXMemory.set(activeTabId, Math.max(0, Math.round(curLeft)));
				}
			}
		};

		scroller.addEventListener('scroll', onScroll, { passive: true });
		return () => {
			cancelAnimationFrame(rafId);
			scroller.removeEventListener('scroll', onScroll);
			cancelFkHoverIntent(false);
		};
	});

	function updateFloatingBarPosition() {
		if (!editingCell || !activeEditorCellEl) {
			floatingBarPos = null;
			return;
		}
		const rect = activeEditorCellEl.getBoundingClientRect();
		const scrollRect = gridScrollEl?.getBoundingClientRect();
		const visible =
			!scrollRect ||
			(rect.bottom > scrollRect.top + 24 &&
				rect.top < scrollRect.bottom &&
				rect.right > scrollRect.left &&
				rect.left < scrollRect.right);

		const estWidth = editingCell.temporalKind === 'datetime' ? 276 : 168;
		const estHeight = editingCell.temporalKind === 'datetime' ? 76 : 36;
		const spaceBelow = window.innerHeight - rect.bottom - 8;
		const flipAbove = spaceBelow < estHeight && rect.top > estHeight + 8;
		const top = flipAbove ? Math.max(8, rect.top - estHeight - 4) : rect.bottom + 4;
		const left = Math.max(8, Math.min(rect.left, window.innerWidth - estWidth - 8));

		floatingBarPos = {
			top,
			left,
			minWidth: Math.max(rect.width, editingCell.temporalKind === 'datetime' ? 268 : 120),
			origin: flipAbove ? 'bottom left' : 'top left',
			visible
		};
	}

	$effect(() => {
		if (!editingCell || !activeEditorCellEl) {
			floatingBarPos = null;
			return;
		}
		updateFloatingBarPosition();
		const scroller = gridScrollEl;
		const onReposition = () => updateFloatingBarPosition();
		const onOutsidePointerDown = (e: PointerEvent) => {
			if (!editingCell) return;
			const target = e.target;
			if (target instanceof Node) {
				if (activeEditorCellEl?.contains(target)) return;
				if (activeEditorPortalEl?.contains(target)) return;
			}
			commitInlineEdit();
		};
		scroller?.addEventListener('scroll', onReposition, { passive: true });
		window.addEventListener('resize', onReposition, { passive: true });
		window.addEventListener('pointerdown', onOutsidePointerDown, true);
		return () => {
			scroller?.removeEventListener('scroll', onReposition);
			window.removeEventListener('resize', onReposition);
			window.removeEventListener('pointerdown', onOutsidePointerDown, true);
		};
	});

	// Column resize drag state
	let resizing = $state<{ col: string; startX: number; startWidth: number } | null>(null);
	// Column reorder drag state
	let draggingCol = $state<string | null>(null);
	let dragOverCol = $state<string | null>(null);

	// Context menu state
	let ctxMenu = $state<{
		open: boolean;
		kind: 'cell' | 'row' | 'column';
		top: number;
		left: number;
		rowKey?: string;
		column?: string;
	} | null>(null);

	// Corner column picker state
	let colPickerOpen = $state(false);
	let colPickerPos = $state<{ top: number; left: number }>({ top: 0, left: 0 });
	let colPickerQuery = $state('');
	let colPickerInputEl = $state<HTMLInputElement | null>(null);

	let hiddenColumnCount = $derived(
		allOrderedColumns.reduce((acc, c) => acc + (hiddenColumnSet.has(c.name) ? 1 : 0), 0)
	);
	let hasPrimaryKeyCols = $derived(allOrderedColumns.some((c) => c.primaryKey));
	let filteredPickerColumns = $derived.by(() => {
		const q = colPickerQuery.trim().toLowerCase();
		if (!q) return allOrderedColumns;
		return allOrderedColumns.filter(
			(c) => c.name.toLowerCase().includes(q) || c.type.toLowerCase().includes(q)
		);
	});

	$effect(() => {
		const _tabId = tab.id;
		void _tabId;
		colPickerOpen = false;
		colPickerQuery = '';
		hoveredCell = null;
	});

	interface ColumnMeta {
		col: DbExplorerColumn;
		width: number;
		isNumeric: boolean;
		fkTarget: FkTargetInfo | null;
		hasDefault: boolean;
		temporalKind: TemporalKind;
	}

	function getColumnWidth(col: DbExplorerColumn): number {
		if (tab.columnWidths[col.name]) return tab.columnWidths[col.name];
		if (col.primaryKey) return 96;
		if (/json|xml|text/i.test(col.type)) return 240;
		if (/timestamp|date|email|url/i.test(col.name) || /timestamp/i.test(col.type)) return 190;
		if (/numeric|decimal|int|bool/i.test(col.type)) return 124;
		return 156;
	}

	// Precompute per-column metadata once per column change instead of per-cell on every row
	let orderedColumnMeta = $derived.by((): ColumnMeta[] =>
		orderedColumns.map((col) => ({
			col,
			width: getColumnWidth(col),
			isNumeric: /(int|numeric|decimal|float|double)/i.test(col.type),
			fkTarget: col.isForeignKey ? resolveForeignKeyTarget(col) : null,
			hasDefault: hasSchemaDefault(col),
			temporalKind: getTemporalKind(col)
		}))
	);

	let columnMetaByName = $derived(new Map(orderedColumnMeta.map((m) => [m.col.name, m])));

	function handleTbodyPointerOver(e: PointerEvent) {
		const td = (e.target as HTMLElement | null)?.closest<HTMLTableCellElement>(
			'td[data-row-key][data-col-name]'
		);
		if (!td) {
			if (hoveredCell) hoveredCell = null;
			if (fkHoverTimer || fkPopover?.mode === 'hover') cancelFkHoverIntent(true);
			return;
		}
		const rowKey = td.dataset.rowKey;
		const colName = td.dataset.colName;
		if (!rowKey || !colName) return;
		if (hoveredCell?.rowKey === rowKey && hoveredCell?.column === colName) return;

		hoveredCell = { rowKey, column: colName };
		if (fkHoverTimer || fkPopover?.mode === 'hover') {
			cancelFkHoverIntent(true);
		}
		const meta = columnMetaByName.get(colName);
		if (meta?.fkTarget) {
			const row = rowByKeyMap.get(rowKey);
			if (row) {
				const val = getEffectiveValue(row, colName);
				if (val !== null && val !== undefined && !(row.__isNew && meta.hasDefault && val === undefined)) {
					scheduleFkHoverIntent(row, meta.col, val, td);
				}
			}
		}
	}

	function handleTbodyPointerLeave() {
		hoveredCell = null;
		if (fkHoverTimer || fkPopover?.mode === 'hover') {
			cancelFkHoverIntent(true);
		}
	}

	function handleTbodyClick(e: MouseEvent) {
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, label')) return;

		const gutterTd = target?.closest<HTMLTableCellElement>('td[data-row-gutter]');
		if (gutterTd?.dataset.rowGutter) {
			const row = rowByKeyMap.get(gutterTd.dataset.rowGutter);
			if (row) handleRowGutterClick(e, row);
			return;
		}

		const cellTd = target?.closest<HTMLTableCellElement>('td[data-row-key][data-col-name]');
		if (!cellTd) return;
		const rowKey = cellTd.dataset.rowKey;
		const colName = cellTd.dataset.colName;
		if (!rowKey || !colName) return;
		const row = rowByKeyMap.get(rowKey);
		const meta = columnMetaByName.get(colName);
		if (!row || !meta) return;
		cancelFkHoverIntent(true);
		handleCellClick(e, row, meta.col);
	}

	function handleTbodyDblClick(e: MouseEvent) {
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, label')) return;

		const cellTd = target?.closest<HTMLTableCellElement>('td[data-row-key][data-col-name]');
		if (!cellTd) return;
		const rowKey = cellTd.dataset.rowKey;
		const colName = cellTd.dataset.colName;
		if (!rowKey || !colName) return;
		const row = rowByKeyMap.get(rowKey);
		const meta = columnMetaByName.get(colName);
		if (!row || !meta) return;
		cancelFkHoverIntent(true);
		startInlineEdit(row, meta.col, cellTd);
	}

	function handleTbodyContextMenu(e: MouseEvent) {
		const target = e.target as HTMLElement | null;

		const gutterTd = target?.closest<HTMLTableCellElement>('td[data-row-gutter]');
		if (gutterTd?.dataset.rowGutter) {
			openRowContextMenu(e, gutterTd.dataset.rowGutter);
			return;
		}

		const cellTd = target?.closest<HTMLTableCellElement>('td[data-row-key][data-col-name]');
		if (!cellTd) return;
		const rowKey = cellTd.dataset.rowKey;
		const colName = cellTd.dataset.colName;
		if (!rowKey || !colName) return;
		cancelFkHoverIntent(true);
		openCellContextMenu(e, rowKey, colName);
	}

	function getEffectiveValue(row: DbExplorerRowRecord, colName: string): unknown {
		const staged = tab.cellEdits[row.__rowKey]?.[colName];
		if (staged !== undefined) return staged.newValue;
		return row[colName];
	}

	function isCellModified(row: DbExplorerRowRecord, colName: string): boolean {
		return Boolean(tab.cellEdits[row.__rowKey]?.[colName]);
	}

	function isRowDeleted(row: DbExplorerRowRecord): boolean {
		return deletedRowKeySet.has(row.__rowKey);
	}

	function formatCellPreview(val: unknown, isDefault = false): string {
		if (isDefault) return '<default>';
		if (val === null || val === undefined) return 'NULL';
		if (typeof val === 'object') {
			const s = JSON.stringify(val);
			return s.length > 90 ? `${s.slice(0, 90)}…` : s;
		}
		const str = String(val).replace(/\s+/g, ' ');
		return str.length > 90 ? `${str.slice(0, 90)}…` : str;
	}

	function getSortDir(colName: string): 'ASC' | 'DESC' | null {
		const ob = tab.orderByClause.trim();
		if (!ob) return null;
		const first = ob.split(',')[0]?.trim();
		if (!first) return null;
		const [c, d] = first.split(/\s+/);
		if (c?.replace(/[`"]/g, '').toLowerCase() !== colName.toLowerCase()) return null;
		return d?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
	}

	function cycleSort(colName: string) {
		if (!onSortColumn) return;
		const cur = getSortDir(colName);
		const next = cur === null ? 'ASC' : cur === 'ASC' ? 'DESC' : null;
		onSortColumn(colName, next);
	}

	function startInlineEdit(
		row: DbExplorerRowRecord,
		col: DbExplorerColumn,
		cellEl?: HTMLTableCellElement | null
	) {
		if (!editable || isRowDeleted(row)) return;
		fkPopover = null;
		ctxMenu = null;
		const val = getEffectiveValue(row, col.name);
		const isDefault = isCellUsingDefault(row, col, val);
		const isNull = !isDefault && (val === null || val === undefined);
		const temporalKind = getTemporalKind(col);
		let draft =
			isDefault || isNull
				? ''
				: typeof val === 'object'
					? JSON.stringify(val)
					: String(val);

		const parts = temporalKind ? parseTemporalParts(draft) : { date: '', time: '', tz: '', useT: false };
		if (temporalKind === 'date' && parts.date) {
			draft = parts.date;
		}

		activeEditorCellEl = cellEl ?? null;
		editingCell = {
			rowKey: row.__rowKey,
			column: col.name,
			draft,
			isNull,
			isDefault,
			isNewRow: Boolean(row.__isNew),
			temporalKind,
			datePart: parts.date,
			timePart: parts.time,
			tzSuffix: parts.tz,
			useT: parts.useT
		};
		requestAnimationFrame(() => {
			updateFloatingBarPosition();
			editInputEl?.focus();
			if (temporalKind !== 'date') {
				editInputEl?.select();
			}
		});
	}

	function commitInlineEdit(override?: { isNull?: boolean; isDefault?: boolean }) {
		if (!editingCell) return;
		const { rowKey, column, draft, isNewRow } = editingCell;
		const isDefault = override?.isDefault ?? editingCell.isDefault;
		const isNull = override?.isNull ?? editingCell.isNull;
		const colDef = orderedColumns.find((c) => c.name === column);

		let parsed: unknown;
		if (
			isDefault ||
			(isNewRow && colDef && hasSchemaDefault(colDef) && !isNull && draft.trim() === '')
		) {
			// Omit field from INSERT payload so the database applies its schema default
			parsed = undefined;
		} else if (isNull) {
			parsed = null;
		} else {
			parsed = draft;
			if (colDef && /(int|numeric|decimal|float|double)/i.test(colDef.type) && draft.trim() !== '') {
				const n = Number(draft);
				if (!Number.isNaN(n)) parsed = n;
			} else if (colDef && /bool/i.test(colDef.type)) {
				if (draft.toLowerCase() === 'true') parsed = true;
				if (draft.toLowerCase() === 'false') parsed = false;
			}
		}

		explorer.stageCellEdit(tab.id, rowKey, column, parsed);
		editingCell = null;
		activeEditorCellEl = null;
		floatingBarPos = null;
	}

	function cancelInlineEdit() {
		editingCell = null;
		activeEditorCellEl = null;
		floatingBarPos = null;
	}

	function handleEditorBlur(e: FocusEvent) {
		if (!editingCell) return;
		const next = e.relatedTarget;
		if (next instanceof Node) {
			if (activeEditorPortalEl?.contains(next) || activeEditorCellEl?.contains(next)) {
				return;
			}
		} else if (editingCell.temporalKind !== null) {
			// Native <input type="date"> / <input type="time"> OS pickers may blur with relatedTarget === null;
			// outside clicks are handled by the window pointerdown listener instead.
			return;
		}
		commitInlineEdit();
	}

	function openFkInspector(
		rowKey: string,
		col: DbExplorerColumn,
		val: unknown,
		anchorEl?: HTMLElement | null,
		fallbackPoint?: { x: number; y: number }
	) {
		const target = resolveForeignKeyTarget(col);
		if (!target || val === null || val === undefined) return;
		cancelFkHoverIntent(false);
		ctxMenu = null;
		const rect = anchorEl?.getBoundingClientRect();
		const anchorRect = rect
			? {
					top: rect.top,
					left: rect.left,
					bottom: rect.bottom,
					right: rect.right,
					width: rect.width
				}
			: {
					top: fallbackPoint?.y ?? 120,
					left: fallbackPoint?.x ?? 120,
					bottom: (fallbackPoint?.y ?? 120) + 24,
					right: (fallbackPoint?.x ?? 120) + 120,
					width: 120
				};
		fkPopover = { mode: 'interactive', rowKey, column: col.name, target, value: val, anchorRect };
	}

	function openFkFilteredTab(col: DbExplorerColumn, val: unknown) {
		const target = resolveForeignKeyTarget(col);
		if (!target || val === null || val === undefined) return;
		const conn = explorer.getConnection(tab.connectionId);
		const qCol = quoteEngineIdentifier(target.refColumn, conn?.engine ?? 'postgres');
		const whereClause = `${qCol} = ${formatSqlLiteral(val)}`;
		ctxMenu = null;
		fkPopover = null;
		void explorer.openTableTab(tab.connectionId, target.refDatabase, target.refTable, {
			whereClause
		});
	}

	function clearSelection() {
		tab.selectedRowKeys = [];
		tab.selectedColumns = [];
		tab.selectedCell = null;
		anchorCell = null;
	}

	function handleCellClick(e: MouseEvent, row: DbExplorerRowRecord, col: DbExplorerColumn) {
		if (editingCell?.rowKey === row.__rowKey && editingCell?.column === col.name) return;

		const isMod = e.metaKey || e.ctrlKey;
		const isShift = e.shiftKey;

		if (isShift && anchorCell) {
			e.preventDefault();
			// Shift+click: compute true 2D rectangular range from anchorCell to clicked cell
			const aRowIdx = displayRows.findIndex((r) => r.__rowKey === anchorCell!.rowKey);
			const bRowIdx = displayRows.findIndex((r) => r.__rowKey === row.__rowKey);
			if (aRowIdx >= 0 && bRowIdx >= 0) {
				const [loRow, hiRow] = aRowIdx <= bRowIdx ? [aRowIdx, bRowIdx] : [bRowIdx, aRowIdx];
				tab.selectedRowKeys = displayRows.slice(loRow, hiRow + 1).map((r) => r.__rowKey);
			} else {
				tab.selectedRowKeys = [row.__rowKey];
			}

			const aColIdx = orderedColumns.findIndex((c) => c.name === anchorCell!.column);
			const bColIdx = orderedColumns.findIndex((c) => c.name === col.name);
			if (aColIdx >= 0 && bColIdx >= 0) {
				const [loCol, hiCol] = aColIdx <= bColIdx ? [aColIdx, bColIdx] : [bColIdx, aColIdx];
				tab.selectedColumns = orderedColumns.slice(loCol, hiCol + 1).map((c) => c.name);
			} else {
				tab.selectedColumns = [col.name];
			}

			tab.selectedCell = { rowKey: row.__rowKey, column: col.name };
			return;
		}

		if (isMod) {
			e.preventDefault();
			if (!tab.selectedRowKeys.includes(row.__rowKey)) {
				// Cmd/Ctrl+click on another row: select the same fields of the other row
				if (tab.selectedRowKeys.length === 0 && tab.selectedColumns.length === 0) {
					tab.selectedColumns = [col.name];
				}
				tab.selectedRowKeys = [...tab.selectedRowKeys, row.__rowKey];
				anchorCell = {
					rowKey: row.__rowKey,
					column: anchorCell?.column || col.name
				};
			} else if (tab.selectedColumns.length === 0) {
				// Full row(s) currently selected
				if (tab.selectedRowKeys.length > 1) {
					tab.selectedRowKeys = tab.selectedRowKeys.filter((k) => k !== row.__rowKey);
				} else {
					tab.selectedColumns = [col.name];
				}
			} else if (tab.selectedColumns.includes(col.name)) {
				// Toggle column off if multiple columns, or toggle row off if multiple rows
				if (tab.selectedColumns.length > 1) {
					tab.selectedColumns = tab.selectedColumns.filter((c) => c !== col.name);
				} else if (tab.selectedRowKeys.length > 1) {
					tab.selectedRowKeys = tab.selectedRowKeys.filter((k) => k !== row.__rowKey);
				}
			} else {
				// Cmd/Ctrl+click on another column in an already selected row: add that column
				tab.selectedColumns = [...tab.selectedColumns, col.name];
				anchorCell = { rowKey: row.__rowKey, column: col.name };
			}
			tab.selectedCell = { rowKey: row.__rowKey, column: col.name };
			return;
		}

		// Single click: select this single cell (row + column)
		tab.selectedRowKeys = [row.__rowKey];
		tab.selectedColumns = [col.name];
		tab.selectedCell = { rowKey: row.__rowKey, column: col.name };
		anchorCell = { rowKey: row.__rowKey, column: col.name };
	}

	function handleRowGutterClick(e: MouseEvent, row: DbExplorerRowRecord) {
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, label')) return;

		const isMod = e.metaKey || e.ctrlKey;
		const isShift = e.shiftKey;
		const fallbackCol = tab.selectedCell?.column || orderedColumns[0]?.name || '';

		if (isShift) {
			e.preventDefault();
			const anchorKey = anchorCell?.rowKey || tab.selectedRowKeys[0] || row.__rowKey;
			const aRowIdx = displayRows.findIndex((r) => r.__rowKey === anchorKey);
			const bRowIdx = displayRows.findIndex((r) => r.__rowKey === row.__rowKey);
			if (aRowIdx >= 0 && bRowIdx >= 0) {
				const [lo, hi] = aRowIdx <= bRowIdx ? [aRowIdx, bRowIdx] : [bRowIdx, aRowIdx];
				tab.selectedRowKeys = displayRows.slice(lo, hi + 1).map((r) => r.__rowKey);
			} else {
				tab.selectedRowKeys = [row.__rowKey];
			}
			tab.selectedCell = { rowKey: row.__rowKey, column: fallbackCol };
			return;
		}

		if (isMod) {
			e.preventDefault();
			if (tab.selectedRowKeys.includes(row.__rowKey)) {
				const next = tab.selectedRowKeys.filter((k) => k !== row.__rowKey);
				tab.selectedRowKeys = next;
				if (next.length === 0) tab.selectedColumns = [];
			} else {
				tab.selectedRowKeys = [...tab.selectedRowKeys, row.__rowKey];
			}
			anchorCell = { rowKey: row.__rowKey, column: anchorCell?.column || fallbackCol };
			tab.selectedCell = { rowKey: row.__rowKey, column: fallbackCol };
			return;
		}

		// Plain click on row gutter: select full row
		tab.selectedRowKeys = [row.__rowKey];
		tab.selectedColumns = [];
		anchorCell = { rowKey: row.__rowKey, column: fallbackCol };
		tab.selectedCell = { rowKey: row.__rowKey, column: fallbackCol };
	}

	function selectWholeColumn(colName: string) {
		const allRowKeys = displayRows.map((r) => r.__rowKey);
		tab.selectedRowKeys = allRowKeys;
		tab.selectedColumns = [colName];
		const firstRowKey = allRowKeys[0];
		if (firstRowKey) {
			anchorCell = { rowKey: firstRowKey, column: colName };
			tab.selectedCell = { rowKey: firstRowKey, column: colName };
		} else {
			anchorCell = null;
			tab.selectedCell = null;
		}
	}

	function handleColumnHeaderClick(e: MouseEvent, col: DbExplorerColumn) {
		const isMod = e.metaKey || e.ctrlKey;
		const isShift = e.shiftKey;
		const allRowKeys = displayRows.map((r) => r.__rowKey);
		const firstRowKey = allRowKeys[0];

		if (isShift) {
			e.preventDefault();
			const anchorColName = anchorCell?.column || tab.selectedColumns[0] || col.name;
			const aColIdx = orderedColumns.findIndex((c) => c.name === anchorColName);
			const bColIdx = orderedColumns.findIndex((c) => c.name === col.name);
			if (aColIdx >= 0 && bColIdx >= 0) {
				const [lo, hi] = aColIdx <= bColIdx ? [aColIdx, bColIdx] : [bColIdx, aColIdx];
				tab.selectedColumns = orderedColumns.slice(lo, hi + 1).map((c) => c.name);
			} else {
				tab.selectedColumns = [col.name];
			}
			tab.selectedRowKeys = allRowKeys;
			if (firstRowKey) {
				if (!anchorCell) anchorCell = { rowKey: firstRowKey, column: anchorColName };
				tab.selectedCell = { rowKey: firstRowKey, column: col.name };
			}
			return;
		}

		if (isMod) {
			e.preventDefault();
			if (tab.selectedColumns.includes(col.name)) {
				const nextCols = tab.selectedColumns.filter((c) => c !== col.name);
				tab.selectedColumns = nextCols;
				if (nextCols.length === 0) {
					clearSelection();
					return;
				}
			} else {
				if (tab.selectedRowKeys.length === 0) {
					tab.selectedRowKeys = allRowKeys;
				}
				tab.selectedColumns = [...tab.selectedColumns, col.name];
			}
			if (firstRowKey) {
				anchorCell = { rowKey: anchorCell?.rowKey || firstRowKey, column: col.name };
				tab.selectedCell = { rowKey: tab.selectedCell?.rowKey || firstRowKey, column: col.name };
			}
			return;
		}

		selectWholeColumn(col.name);
	}

	function hideColumn(colName: string) {
		if (orderedColumns.length <= 1) {
			explorer.showToast(m.dbe_grid_min_one_col(), 'info');
			return;
		}
		const current = tab.hiddenColumns ?? [];
		if (!current.includes(colName)) {
			tab.hiddenColumns = [...current, colName];
		}
		if (tab.selectedColumns.includes(colName)) {
			tab.selectedColumns = tab.selectedColumns.filter((c) => c !== colName);
		}
		if (tab.selectedCell?.column === colName) {
			tab.selectedCell = null;
		}
		if (anchorCell?.column === colName) {
			anchorCell = null;
		}
	}

	function showAllColumns() {
		tab.hiddenColumns = [];
	}

	function toggleColumnVisibility(colName: string) {
		if (hiddenColumnSet.has(colName)) {
			tab.hiddenColumns = (tab.hiddenColumns ?? []).filter((c) => c !== colName);
		} else {
			hideColumn(colName);
		}
	}

	function showOnlyPrimaryKeys() {
		const nonPk = allOrderedColumns.filter((c) => !c.primaryKey).map((c) => c.name);
		if (nonPk.length === 0 || nonPk.length === allOrderedColumns.length) return;
		tab.hiddenColumns = nonPk;
		const nonPkSet = new Set(nonPk);
		if (tab.selectedColumns.length > 0) {
			tab.selectedColumns = tab.selectedColumns.filter((c) => !nonPkSet.has(c));
		}
		if (tab.selectedCell && nonPkSet.has(tab.selectedCell.column)) {
			tab.selectedCell = null;
		}
		if (anchorCell && nonPkSet.has(anchorCell.column)) {
			anchorCell = null;
		}
	}

	function toggleColumnPicker(e: MouseEvent) {
		e.stopPropagation();
		ctxMenu = null;
		fkPopover = null;
		if (colPickerOpen) {
			colPickerOpen = false;
			return;
		}
		const btn = e.currentTarget as HTMLElement | null;
		const rect = btn?.getBoundingClientRect();
		const width = 288;
		const estHeight = 390;
		const top = rect ? Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - estHeight)) : 80;
		const left = rect ? Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) : 16;
		colPickerPos = { top, left };
		colPickerQuery = '';
		colPickerOpen = true;
		requestAnimationFrame(() => colPickerInputEl?.focus());
	}

	function scrollColumnIntoView(colName: string) {
		if (hiddenColumnSet.has(colName)) {
			tab.hiddenColumns = (tab.hiddenColumns ?? []).filter((c) => c !== colName);
		}
		colPickerOpen = false;
		requestAnimationFrame(() => {
			const th = gridScrollEl?.querySelector<HTMLTableCellElement>(
				`th[data-col-header="${CSS.escape(colName)}"]`
			);
			th?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
			selectWholeColumn(colName);
		});
	}

	async function copyColumnValues(col: DbExplorerColumn) {
		if (displayRows.length === 0) return;
		const lines = displayRows.map((row) => {
			const val = getEffectiveValue(row, col.name);
			if (val === null || val === undefined) return 'NULL';
			if (typeof val === 'object') return JSON.stringify(val);
			return String(val);
		});
		await copyText(
			lines.join('\n'),
			lines.length === 1
				? m.dbe_grid_copied_vals_one({ col: col.name })
				: m.dbe_grid_copied_vals_other({ count: String(lines.length), col: col.name })
		);
	}

	async function copySelection() {
		const targetRows = effectiveSelectedRows.length > 0 ? effectiveSelectedRows : displayRows;
		const targetCols = effectiveSelectedColumns.length > 0 ? effectiveSelectedColumns : orderedColumns;
		if (targetRows.length === 0 || targetCols.length === 0) return;

		if (targetRows.length === 1 && targetCols.length === 1) {
			const val = getEffectiveValue(targetRows[0], targetCols[0].name);
			const text =
				val === null || val === undefined
					? 'NULL'
					: typeof val === 'object'
						? JSON.stringify(val)
						: String(val);
			await copyText(text, m.dbe_grid_copied_value());
			return;
		}

		const colNames = targetCols.map((c) => c.name);
		const projectedRows = targetRows.map((row) => {
			const obj: Record<string, unknown> = {};
			for (const colName of colNames) {
				obj[colName] = getEffectiveValue(row, colName);
			}
			return obj;
		});

		try {
			const { text, label } = await formatGridSelection(
				explorer.selectedCopyFormat,
				{
					columns: colNames,
					rows: projectedRows,
					tableName: tab.objectName || tab.title,
					database: tab.database
				},
				explorer.copyScripts
			);
			await copyText(
				text,
				targetRows.length === 1
					? m.dbe_grid_copied_rows_one({ label })
					: m.dbe_grid_copied_rows_other({ count: String(targetRows.length), label })
			);
		} catch (err) {
			explorer.showToast(
				err instanceof Error ? err.message : m.dbe_grid_format_failed(),
				'error'
			);
		}
	}

	function startResize(e: MouseEvent, col: DbExplorerColumn) {
		e.preventDefault();
		e.stopPropagation();
		resizing = {
			col: col.name,
			startX: e.clientX,
			startWidth: getColumnWidth(col)
		};
		const onMove = (ev: MouseEvent) => {
			if (!resizing) return;
			const next = Math.max(76, Math.min(560, resizing.startWidth + (ev.clientX - resizing.startX)));
			tab.columnWidths = { ...tab.columnWidths, [resizing.col]: next };
		};
		const onUp = () => {
			resizing = null;
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
	}

	function handleColDrop(targetCol: string) {
		if (!draggingCol || draggingCol === targetCol) {
			draggingCol = null;
			dragOverCol = null;
			return;
		}
		const current = allOrderedColumns.map((c) => c.name);
		const fromIdx = current.indexOf(draggingCol);
		const toIdx = current.indexOf(targetCol);
		if (fromIdx >= 0 && toIdx >= 0) {
			current.splice(fromIdx, 1);
			current.splice(toIdx, 0, draggingCol);
			tab.columnOrder = current;
		}
		draggingCol = null;
		dragOverCol = null;
	}

	function openCellContextMenu(
		e: MouseEvent,
		rowKey: string,
		column: string,
		anchorEl?: HTMLElement | null
	) {
		e.preventDefault();
		e.stopPropagation();
		fkPopover = null;
		tab.selectedCell = { rowKey, column };
		const rect = anchorEl?.getBoundingClientRect();
		const rawTop = rect ? rect.bottom + 4 : e.clientY;
		const rawLeft = rect ? rect.right - 208 : e.clientX;
		ctxMenu = {
			open: true,
			kind: 'cell',
			top: Math.max(8, Math.min(rawTop, window.innerHeight - 440)),
			left: Math.max(8, Math.min(rawLeft, window.innerWidth - 236)),
			rowKey,
			column
		};
	}

	function openRowContextMenu(e: MouseEvent, rowKey: string) {
		e.preventDefault();
		e.stopPropagation();
		ctxMenu = {
			open: true,
			kind: 'row',
			top: Math.min(e.clientY, window.innerHeight - 250),
			left: Math.min(e.clientX, window.innerWidth - 220),
			rowKey
		};
	}

	function openColumnContextMenu(e: MouseEvent, column: string) {
		e.preventDefault();
		e.stopPropagation();
		fkPopover = null;
		ctxMenu = {
			open: true,
			kind: 'column',
			top: Math.max(8, Math.min(e.clientY, window.innerHeight - 290)),
			left: Math.max(8, Math.min(e.clientX, window.innerWidth - 236)),
			column
		};
	}

	async function copyText(text: string, label: string) {
		try {
			await navigator.clipboard?.writeText(text);
			explorer.showToast(label, 'info');
		} catch {
			explorer.showToast(m.dbe_fk_clipboard_unavailable(), 'error');
		}
	}

	function buildRowInsertSql(row: DbExplorerRowRecord): string {
		const cols = orderedColumns.filter(
			(c) => !(row.__isNew && getEffectiveValue(row, c.name) === undefined)
		);
		if (cols.length === 0) {
			return `INSERT INTO ${tab.objectName} DEFAULT VALUES;`;
		}
		const colNames = cols.map((c) => c.name);
		const vals = colNames.map((c) => formatSqlLiteral(getEffectiveValue(row, c)));
		return `INSERT INTO ${tab.objectName} (${colNames.join(', ')}) VALUES (${vals.join(', ')});`;
	}

	function buildRowJson(row: DbExplorerRowRecord): string {
		const obj: Record<string, unknown> = {};
		for (const c of orderedColumns) {
			obj[c.name] = getEffectiveValue(row, c.name);
		}
		return JSON.stringify(obj, null, 2);
	}

	async function handleGridKeydown(e: KeyboardEvent) {
		if (editingCell) return;
		if (displayRows.length === 0 || orderedColumns.length === 0) return;

		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
			if (hasSelection || tab.selectedCell) {
				e.preventDefault();
				await copySelection();
			}
			return;
		}

		if (e.key === 'Escape' && (tab.selectedRowKeys.length > 0 || tab.selectedColumns.length > 0)) {
			clearSelection();
			return;
		}

		if (
			(e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) &&
			editable &&
			(tab.selectedRowKeys.length > 0 || tab.selectedCell)
		) {
			e.preventDefault();
			explorer.toggleDeleteSelectedRows(tab.id);
			return;
		}

		if (!tab.selectedCell) return;

		const rowIdx = displayRows.findIndex((r) => r.__rowKey === tab.selectedCell?.rowKey);
		const colIdx = orderedColumns.findIndex((c) => c.name === tab.selectedCell?.column);
		if (rowIdx < 0 || colIdx < 0) return;

		const selectSingle = (r: number, c: number) => {
			const rk = displayRows[r].__rowKey;
			const cn = orderedColumns[c].name;
			tab.selectedCell = { rowKey: rk, column: cn };
			tab.selectedRowKeys = [rk];
			tab.selectedColumns = [cn];
			anchorCell = { rowKey: rk, column: cn };
		};

		if (e.key === 'ArrowDown' && rowIdx < displayRows.length - 1) {
			e.preventDefault();
			selectSingle(rowIdx + 1, colIdx);
		} else if (e.key === 'ArrowUp' && rowIdx > 0) {
			e.preventDefault();
			selectSingle(rowIdx - 1, colIdx);
		} else if (e.key === 'ArrowRight' && colIdx < orderedColumns.length - 1) {
			e.preventDefault();
			selectSingle(rowIdx, colIdx + 1);
		} else if (e.key === 'ArrowLeft' && colIdx > 0) {
			e.preventDefault();
			selectSingle(rowIdx, colIdx - 1);
		} else if (e.key === 'Enter' || e.key === 'F2') {
			e.preventDefault();
			const targetRow = displayRows[rowIdx];
			const targetCol = orderedColumns[colIdx];
			const cellEl = gridScrollEl?.querySelector<HTMLTableCellElement>(
				`td[data-row-key="${CSS.escape(targetRow.__rowKey)}"][data-col-name="${CSS.escape(targetCol.name)}"]`
			);
			startInlineEdit(targetRow, targetCol, cellEl);
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && editable) {
			try {
				const clip = await navigator.clipboard?.readText();
				if (clip !== undefined) {
					explorer.stageCellEdit(tab.id, displayRows[rowIdx].__rowKey, orderedColumns[colIdx].name, clip);
					explorer.showToast(m.dbe_grid_pasted_cell(), 'info');
				}
			} catch {
				// clipboard read denied
			}
		}
	}

	let pageOffset = $derived(((result?.page ?? 1) - 1) * (result?.pageSize ?? 25));
</script>

<div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
	{#if tab.error}
		<div class="px-3 pt-2">
			<StatusNotice tone="error">{tab.error}</StatusNotice>
		</div>
	{/if}

	{#if tab.loading && !result}
		<div class="flex flex-1 flex-col gap-2 p-3">
			{#each Array(10) as _, i (i)}
				<div class="grid grid-cols-6 gap-2 opacity-60">
					<div class="h-6 animate-pulse rounded bg-sel"></div>
					<div class="h-6 animate-pulse rounded bg-sel"></div>
					<div class="h-6 animate-pulse rounded bg-sel"></div>
					<div class="h-6 animate-pulse rounded bg-sel"></div>
					<div class="h-6 animate-pulse rounded bg-sel"></div>
					<div class="h-6 animate-pulse rounded bg-sel"></div>
				</div>
			{/each}
		</div>
	{:else if !result}
		{#if tab.kind === 'console'}
			<EmptyState description={m.dbe_grid_empty_console()} />
		{:else}
			<EmptyState description={m.dbe_grid_empty_not_fetched()}>
				<Button
					size="sm"
					variant="primary"
					onclick={() => void explorer.runTabQuery(tab.id)}
				>
					<PhIcon name="play" size={13} />
					<span>{m.dbe_grid_get_results()}</span>
				</Button>
			</EmptyState>
		{/if}
	{:else if displayRows.length === 0}
		<EmptyState
			description={tab.whereClause.trim()
				? m.dbe_grid_no_match_where({ clause: tab.whereClause })
				: m.dbe_grid_empty_table()}
		>
			{#if tab.whereClause.trim()}
				<Button
					size="sm"
					onclick={() => {
						tab.whereClause = '';
						void explorer.runTabQuery(tab.id, true);
					}}
				>
					{m.dbe_insp_clear_filter()}
				</Button>
			{:else if editable}
				<Button size="sm" variant="primary" onclick={() => explorer.addBlankRow(tab.id)}>
					<PhIcon name="plus" size={14} />
					<span>{m.dbe_grid_insert_first_row()}</span>
				</Button>
			{/if}
		</EmptyState>
	{:else}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			bind:this={gridScrollEl}
			class="min-h-0 flex-1 overflow-auto bg-table focus:outline-none {tab.loading ? 'opacity-65' : ''}"
			style="contain: layout style;"
			tabindex="0"
			role="grid"
			aria-label={m.dbe_grid_aria({ name: tab.objectName })}
			onkeydown={handleGridKeydown}
		>
			<table class="w-max min-w-full table-fixed border-collapse text-left text-[12.5px] tabular-nums">
				<thead class="sticky top-0 z-20 border-b border-line bg-table-header">
					<tr class="h-9">
						<!-- Sticky row gutter header / Column picker -->
						<th
							class="sticky left-0 z-30 w-8 select-none border-r border-line bg-table-header p-0.5 text-ink-subtle"
						>
							<button
								type="button"
								data-col-picker-trigger
								aria-label={m.dbe_grid_manage_cols_aria()}
								aria-expanded={colPickerOpen}
								data-tip={hiddenColumnCount > 0
									? m.dbe_grid_cols_visible_tip({
											visible: String(orderedColumns.length),
											total: String(allOrderedColumns.length)
										})
									: m.dbe_grid_cols_count_tip({ count: String(allOrderedColumns.length) })}
								class="flex h-7 w-full items-center justify-center rounded-r1 transition-[background-color,color,transform] duration-100 ease-ui active:scale-[0.95] {colPickerOpen ||
								hiddenColumnCount > 0
									? 'bg-acc-soft text-acc'
									: 'text-ink-subtle hover:bg-hover hover:text-ink-strong'}"
								onclick={toggleColumnPicker}
							>
								<PhIcon name="funnel-simple" size={13} />
							</button>
						</th>

						{#each orderedColumns as col (col.name)}
							{@const sortDir = getSortDir(col.name)}
							{@const w = getColumnWidth(col)}
							{@const isColSelected = tab.selectedColumns.length > 0 && selectedColumnSet.has(col.name)}
							<th
								data-col-header={col.name}
								draggable="true"
								ondragstart={() => (draggingCol = col.name)}
								ondragover={(e) => {
									e.preventDefault();
									dragOverCol = col.name;
								}}
								ondragleave={() => {
									if (dragOverCol === col.name) dragOverCol = null;
								}}
								ondrop={(e) => {
									e.preventDefault();
									handleColDrop(col.name);
								}}
								ondragend={() => {
									draggingCol = null;
									dragOverCol = null;
								}}
								oncontextmenu={(e) => openColumnContextMenu(e, col.name)}
								class="group/th relative select-none border-r border-line px-2 py-1 text-[12px] font-medium {dragOverCol ===
								col.name
									? 'bg-acc-soft text-ink-strong'
									: isColSelected
										? 'bg-acc-soft text-acc'
										: 'bg-table-header text-ink-muted'}"
								style:width="{w}px"
								style:min-width="{w}px"
								style:max-width="{w}px"
							>
								<div class="flex w-full items-center gap-1 pr-1">
									<button
										type="button"
										class="flex min-w-0 flex-1 items-center gap-1.5 text-left transition-colors duration-100 ease-ui hover:text-ink-strong"
										data-tip={`${col.name} · ${col.type}${col.length ? `(${col.length})` : ''}${col.nullable ? ' · NULL' : ' · NOT NULL'}${col.comment ? ` — ${col.comment}` : ''}`}
										onclick={(e) => handleColumnHeaderClick(e, col)}
									>
										{#if col.primaryKey}
											<PhIcon name="key" size={11} class="shrink-0 text-method-put" />
										{:else if col.isForeignKey}
											<PhIcon name="link-simple" size={11} class="shrink-0 text-acc" />
										{/if}
										<span class="min-w-0 flex-1 truncate">{col.name}</span>
									</button>

									{#if onSortColumn}
										<button
											type="button"
											class="flex h-5 w-5 shrink-0 items-center justify-center rounded-r1 transition-[background-color,color,opacity] duration-100 ease-ui hover:bg-hover {sortDir
												? 'text-acc opacity-100'
												: 'text-ink-subtle opacity-0 hover:text-ink group-hover/th:opacity-100 focus-visible:opacity-100'}"
											aria-label={sortDir === 'ASC'
												? m.dbe_grid_sort_desc_aria({ col: col.name })
												: sortDir === 'DESC'
													? m.dbe_grid_clear_sort_aria({ col: col.name })
													: m.dbe_grid_sort_asc_aria({ col: col.name })}
											data-tip={sortDir === 'ASC'
												? m.dbe_grid_sorted_asc_tip()
												: sortDir === 'DESC'
													? m.dbe_grid_sorted_desc_tip()
													: m.dbe_grid_sort_col_tip()}
											onclick={(e) => {
												e.stopPropagation();
												cycleSort(col.name);
											}}
										>
											<PhIcon
												name={sortDir === 'ASC'
													? 'arrow-up'
													: sortDir === 'DESC'
														? 'arrow-down'
														: 'arrows-down-up'}
												size={11}
											/>
										</button>
									{/if}
								</div>

								<!-- Resize handle -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div
									class="absolute bottom-0 right-0 top-0 w-1.5 cursor-col-resize hover:bg-acc-border"
									onmousedown={(e) => startResize(e, col)}
								></div>
							</th>
						{/each}
					</tr>
				</thead>

				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<tbody
					class="divide-y divide-line"
					onclick={handleTbodyClick}
					ondblclick={handleTbodyDblClick}
					oncontextmenu={handleTbodyContextMenu}
					onpointerover={handleTbodyPointerOver}
					onpointerleave={handleTbodyPointerLeave}
				>
					{#each displayRows as row, rIdx (row.__rowKey)}
						{@const isNew = Boolean(row.__isNew)}
						{@const isDel = deletedRowKeySet.has(row.__rowKey)}
						{@const isRowSel = selectedRowKeySet.has(row.__rowKey)}
						<tr
							class="h-8 {isDel
								? 'diff-row-rem line-through opacity-75'
								: isNew
									? 'diff-row-add'
									: isRowSel && tab.selectedColumns.length === 0
										? 'bg-acc-soft'
										: 'hover:bg-hover'}"
						>
							<!-- Sticky row number + row menu -->
							<td
								data-row-gutter={row.__rowKey}
								class="sticky left-0 z-10 cursor-pointer select-none border-r border-line px-1 py-0.5 {isDel
									? 'diff-row-rem text-ink-muted'
									: isNew
										? 'diff-row-add text-ink-muted'
										: isRowSel
											? 'bg-acc-soft text-acc'
											: 'bg-sheet text-ink-muted'}"
							>
								<div class="flex items-center justify-between">
									<span class="w-full shrink-0 text-center text-method text-ink-muted">
										{isNew ? '+' : pageOffset + rIdx + 1 - tab.insertedRows.length}
									</span>
								</div>
							</td>

							{#each orderedColumnMeta as colMeta (colMeta.col.name)}
								{@const col = colMeta.col}
								{@const val = getEffectiveValue(row, col.name)}
								{@const isDefault = Boolean(isNew && colMeta.hasDefault && val === undefined)}
								{@const isNull = !isDefault && (val === null || val === undefined)}
								{@const isEditing =
									editingCell?.rowKey === row.__rowKey && editingCell?.column === col.name}
								{@const isSelCell =
									tab.selectedCell?.rowKey === row.__rowKey && tab.selectedCell?.column === col.name}
								{@const isInSelection = isCellInSelection(row.__rowKey, col.name)}
								{@const modified = isCellModified(row, col.name)}
								{@const isNumeric = colMeta.isNumeric}
								{@const fkTarget = colMeta.fkTarget}
								{@const canInspectFk = Boolean(fkTarget && !isNull && !isDefault)}
								{@const isHoveredCell =
									hoveredCell?.rowKey === row.__rowKey && hoveredCell?.column === col.name}

								<td
									data-row-key={row.__rowKey}
									data-col-name={col.name}
									class="group/cell relative overflow-hidden select-none border-r border-line px-2 py-0.5 align-middle {isNumeric
										? 'text-right'
										: 'text-left'} {isSelCell
										? 'bg-acc-soft shadow-inset-focus-plain'
										: isInSelection
											? 'bg-acc-soft'
											: modified
												? 'bg-sel'
												: ''}"
								>
									{#if isEditing && editingCell}
										{#if editingCell.temporalKind === 'date'}
											<Input
												bind:el={editInputEl}
												type="date"
												size="xs"
												mono
												class="w-full bg-sheet shadow-inset-focus-plain"
												value={editingCell.isNull || editingCell.isDefault ? '' : editingCell.draft}
												aria-label={m.dbe_insp_edit_date_aria({ col: col.name })}
												oninput={(e: Event) => {
													if (!editingCell) return;
													const v = (e.currentTarget as HTMLInputElement).value;
													editingCell.draft = v;
													editingCell.datePart = v;
													editingCell.isNull = false;
													editingCell.isDefault = false;
												}}
												onkeydown={(e: KeyboardEvent) => {
													if (e.key === 'Enter') {
														e.preventDefault();
														e.stopPropagation();
														commitInlineEdit();
														gridScrollEl?.focus({ preventScroll: true });
													} else if (e.key === 'Escape') {
														e.preventDefault();
														e.stopPropagation();
														cancelInlineEdit();
														gridScrollEl?.focus({ preventScroll: true });
													}
												}}
												onblur={handleEditorBlur}
											/>
										{:else}
											<Input
												bind:el={editInputEl}
												type="text"
												size="xs"
												mono
												class="w-full bg-sheet shadow-inset-focus-plain"
												value={editingCell.isNull || editingCell.isDefault ? '' : editingCell.draft}
												placeholder={editingCell.isDefault
													? '<default>'
													: editingCell.isNull
														? 'NULL'
														: editingCell.isNewRow && hasSchemaDefault(col)
															? '<default>'
															: ''}
												aria-label={`Edit ${col.name}`}
												oninput={(e: Event) => {
													if (!editingCell) return;
													const v = (e.currentTarget as HTMLInputElement).value;
													editingCell.draft = v;
													editingCell.isNull = false;
													editingCell.isDefault = false;
													if (editingCell.temporalKind === 'datetime') {
														const parts = parseTemporalParts(v);
														editingCell.datePart = parts.date;
														editingCell.timePart = parts.time;
														editingCell.tzSuffix = parts.tz;
														editingCell.useT = parts.useT;
													}
												}}
												onkeydown={(e: KeyboardEvent) => {
													if (e.key === 'Enter') {
														e.preventDefault();
														e.stopPropagation();
														commitInlineEdit();
														gridScrollEl?.focus({ preventScroll: true });
													} else if (e.key === 'Escape') {
														e.preventDefault();
														e.stopPropagation();
														cancelInlineEdit();
														gridScrollEl?.focus({ preventScroll: true });
													}
												}}
												onblur={handleEditorBlur}
											/>
										{/if}
									{:else}
										<span
											class="block w-full truncate {isDefault
												? 'italic text-ink-muted'
												: isNull
													? 'italic text-ink-muted'
													: typeof val === 'boolean'
														? 'text-syntax-bool'
														: isNumeric
															? 'text-syntax-num'
															: 'text-ink'} {canInspectFk
												? 'group-hover/cell:underline group-hover/cell:decoration-acc/50 group-hover/cell:underline-offset-2'
												: ''}"
											title={isDefault && col.defaultValue
												? m.dbe_grid_schema_default_title({ val: col.defaultValue })
												: undefined}
										>
											{formatCellPreview(val, isDefault)}
										</span>

										<!-- Action overlay mounted only on the single hovered cell -->
										{#if isHoveredCell}
											{@const isExpandable = !isDefault && isLongOrStructuredValue(val)}
											{@const inferredFmt = isExpandable ? inferValueFormat(val) : 'text'}
											<div
												class="absolute inset-y-0.5 right-1 z-[1] flex items-center gap-0.5"
											>
												{#if canInspectFk && fkTarget}
													<button
														type="button"
														class="flex h-5 w-5 items-center justify-center rounded bg-sheet text-acc shadow-elev-s transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sheet-hover active:scale-[0.97]"
														aria-label={m.dbe_grid_open_fk_filtered_aria({ table: fkTarget.refTable })}
														data-tip={m.dbe_grid_open_fk_filtered_tip({
															table: fkTarget.refTable,
															col: fkTarget.refColumn,
															val: formatCellPreview(val)
														})}
														onclick={(e) => {
															e.stopPropagation();
															cancelFkHoverIntent(true);
															openFkFilteredTab(col, val);
														}}
													>
														<PhIcon name="arrow-square-out" size={11} />
													</button>
												{/if}
												{#if isExpandable}
													<button
														type="button"
														class="flex h-5 w-5 items-center justify-center rounded bg-sheet text-ink-muted shadow-elev-s transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sheet-hover hover:text-acc active:scale-[0.97]"
														aria-label={m.dbe_grid_inspect_val_aria({ col: col.name })}
														data-tip={m.dbe_grid_open_fmt_viewer_tip({ fmt: inferredFmt.toUpperCase() })}
														onclick={(e) => {
															e.stopPropagation();
															explorer.openInspector({
																tabId: tab.id,
																rowKey: row.__rowKey,
																column: col.name,
																mode: 'field'
															});
														}}
													>
														<PhIcon name="arrows-out-simple" size={11} />
													</button>
												{/if}
												<button
													type="button"
													class="flex h-5 w-5 items-center justify-center rounded bg-sheet text-ink-muted shadow-elev-s transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sheet-hover hover:text-ink active:scale-[0.97]"
													aria-label={m.dbe_grid_cell_actions_aria()}
													data-tip={m.dbe_grid_cell_menu_tip()}
													onclick={(e) =>
														openCellContextMenu(e, row.__rowKey, col.name, e.currentTarget)}
												>
													<PhIcon name="dots-three" size={12} />
												</button>
											</div>
										{/if}
									{/if}

									{#if modified}
										<span
											class="pointer-events-none absolute inset-y-0 left-0 w-[2px] bg-warn"
											title={m.dbe_grid_modified_pending_title()}
										></span>
									{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	<!-- Portaled Floating Action Bar / DateTime Picker for Active Cell -->
	{#if editingCell && activeEditCol && showFloatingActionBar && floatingBarPos && floatingBarPos.visible}
		{@const activeEdit = editingCell}
		{@const colHasDefault = hasSchemaDefault(activeEditCol)}
		<div
			use:portal
			bind:this={activeEditorPortalEl}
			in:subtleShift={MENU_IN}
			out:subtleShift={MENU_OUT}
			role="toolbar"
			aria-label={m.dbe_grid_edit_actions_aria({ col: activeEditCol.name })}
			class="fixed z-[60] flex flex-col gap-1.5 rounded-r2 bg-sheet p-1.5 shadow-pop"
			style:top="{floatingBarPos.top}px"
			style:left="{floatingBarPos.left}px"
			style:min-width="{floatingBarPos.minWidth}px"
			style:transform-origin={floatingBarPos.origin}
		>
			{#if activeEdit.temporalKind === 'datetime'}
				<div class="flex items-center gap-1.5">
					<Input
						type="date"
						size="xs"
						mono
						class="min-w-[126px] flex-1"
						value={activeEdit.datePart}
						aria-label={m.dbe_grid_col_date_aria({ col: activeEditCol.name })}
						oninput={(e: Event) => {
							if (!editingCell) return;
							const nextDate = (e.currentTarget as HTMLInputElement).value;
							editingCell.datePart = nextDate;
							editingCell.isNull = false;
							editingCell.isDefault = false;
							editingCell.draft = composeTemporalDraft(
								'datetime',
								nextDate,
								editingCell.timePart,
								editingCell.tzSuffix,
								editingCell.useT
							);
						}}
						onkeydown={(e: KeyboardEvent) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								e.stopPropagation();
								commitInlineEdit();
								gridScrollEl?.focus({ preventScroll: true });
							} else if (e.key === 'Escape') {
								e.preventDefault();
								e.stopPropagation();
								cancelInlineEdit();
								gridScrollEl?.focus({ preventScroll: true });
							}
						}}
						onblur={handleEditorBlur}
					/>
					<Input
						type="time"
						step="1"
						size="xs"
						mono
						class="w-[106px] shrink-0"
						value={activeEdit.timePart}
						aria-label={m.dbe_grid_col_time_aria({ col: activeEditCol.name })}
						oninput={(e: Event) => {
							if (!editingCell) return;
							const nextTime = (e.currentTarget as HTMLInputElement).value;
							editingCell.timePart = nextTime;
							editingCell.isNull = false;
							editingCell.isDefault = false;
							if (!editingCell.datePart) {
								const now = new Date();
								const pad = (n: number) => String(n).padStart(2, '0');
								editingCell.datePart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
							}
							editingCell.draft = composeTemporalDraft(
								'datetime',
								editingCell.datePart,
								nextTime,
								editingCell.tzSuffix,
								editingCell.useT
							);
						}}
						onkeydown={(e: KeyboardEvent) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								e.stopPropagation();
								commitInlineEdit();
								gridScrollEl?.focus({ preventScroll: true });
							} else if (e.key === 'Escape') {
								e.preventDefault();
								e.stopPropagation();
								cancelInlineEdit();
								gridScrollEl?.focus({ preventScroll: true });
							}
						}}
						onblur={handleEditorBlur}
					/>
				</div>
			{/if}

			{#if activeEditCol.nullable || colHasDefault}
				<div class="flex items-center justify-between gap-1">
					<div class="flex items-center gap-1">
						{#if activeEditCol.nullable}
							<button
								type="button"
								class="inline-flex h-6 items-center gap-1 rounded-r1 bg-field px-2 text-[11px] font-medium text-ink-muted shadow-inset-fline transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.97]"
								data-tip={m.dbe_grid_set_null_tip()}
								onmousedown={(e) => e.preventDefault()}
								onclick={() => commitInlineEdit({ isNull: true, isDefault: false })}
							>
								<span>NULL</span>
							</button>
						{/if}
						{#if colHasDefault}
							<button
								type="button"
								class="inline-flex h-6 items-center gap-1 rounded-r1 bg-field px-2 text-[11px] font-medium text-ink-muted shadow-inset-fline transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.97]"
								data-tip={activeEdit.isNewRow
									? m.dbe_insp_reset_default_tip({
											def: activeEditCol.defaultValue ? ` (${activeEditCol.defaultValue})` : ''
										})
									: m.dbe_insp_clear_value_tip()}
								onmousedown={(e) => e.preventDefault()}
								onclick={() => {
									if (editingCell?.isNewRow) {
										commitInlineEdit({ isDefault: true, isNull: false });
									} else if (editingCell) {
										editingCell.draft = '';
										editingCell.isNull = false;
										editingCell.isDefault = false;
										editingCell.datePart = '';
										editingCell.timePart = '';
										editInputEl?.focus();
									}
								}}
							>
								<span>{m.db_mig_clear()}</span>
							</button>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	{/if}

	<!-- Foreign Key Related Fields Popover -->
	{#if fkPopover}
		{@const activeFk = fkPopover}
		{@const cacheKey = fkCacheKey(activeFk.target, activeFk.value)}
		<DbExplorerFkPopover
			{explorer}
			connectionId={tab.connectionId}
			txSessionId={tab.txSessionId}
			target={activeFk.target}
			value={activeFk.value}
			mode={activeFk.mode}
			anchorRect={activeFk.anchorRect}
			cachedResult={fkPreviewCache.get(cacheKey) ?? null}
			onResultLoaded={(res) => {
				if (fkPreviewCache.size > 100) fkPreviewCache.clear();
				fkPreviewCache.set(cacheKey, res);
			}}
			onClose={() => (fkPopover = null)}
		/>
	{/if}

	<!-- Context Menu (Cell, Row, or Column) -->
	{#if ctxMenu && ctxMenu.open}
		{@const activeCtx = ctxMenu}
		{@const targetRow = activeCtx.rowKey ? displayRows.find((r) => r.__rowKey === activeCtx.rowKey) : undefined}
		{@const targetCol = activeCtx.column ? orderedColumns.find((c) => c.name === activeCtx.column) : undefined}
		<PopoverMenu
			bind:open={ctxMenu.open}
			position={{ top: activeCtx.top, left: activeCtx.left }}
			widthClass="w-56"
			class="max-h-[calc(100vh-16px)] overflow-y-auto"
			ariaLabel={activeCtx.kind === 'cell'
				? m.dbe_grid_ctx_cell_aria()
				: activeCtx.kind === 'column'
					? m.dbe_grid_ctx_col_aria()
					: m.dbe_grid_ctx_row_aria()}
		>
			{#if activeCtx.kind === 'column' && targetCol}
				{@const colSortDir = getSortDir(targetCol.name)}
				{@const hiddenCount = tab.hiddenColumns?.length ?? 0}
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const colName = targetCol.name;
						ctxMenu = null;
						selectWholeColumn(colName);
					}}
				>
					<PhIcon name="columns" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_select_col()}</span>
				</button>
				<button
					type="button"
					disabled={displayRows.length === 0}
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45"
					onclick={() => {
						const col = targetCol;
						ctxMenu = null;
						void copyColumnValues(col);
					}}
				>
					<PhIcon name="copy" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_col_vals()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const colName = targetCol.name;
						ctxMenu = null;
						void copyText(colName, m.dbe_grid_copied_col_name());
					}}
				>
					<PhIcon name="text-t" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_col_name()}</span>
				</button>

				{#if onSortColumn}
					<div class="my-1 h-px bg-line"></div>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98] {colSortDir === 'ASC'
							? 'text-acc'
							: ''}"
						onclick={() => {
							const colName = targetCol.name;
							ctxMenu = null;
							onSortColumn(colName, 'ASC');
						}}
					>
						<PhIcon name="arrow-up" size={14} class={colSortDir === 'ASC' ? 'text-acc' : 'text-ink-muted'} />
						<span>{m.dbe_grid_sort_asc()}</span>
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98] {colSortDir === 'DESC'
							? 'text-acc'
							: ''}"
						onclick={() => {
							const colName = targetCol.name;
							ctxMenu = null;
							onSortColumn(colName, 'DESC');
						}}
					>
						<PhIcon name="arrow-down" size={14} class={colSortDir === 'DESC' ? 'text-acc' : 'text-ink-muted'} />
						<span>{m.dbe_grid_sort_desc()}</span>
					</button>
					{#if colSortDir}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
							onclick={() => {
								const colName = targetCol.name;
								ctxMenu = null;
								onSortColumn(colName, null);
							}}
						>
							<PhIcon name="x" size={14} class="text-ink-muted" />
							<span>{m.dbe_grid_clear_sort()}</span>
						</button>
					{/if}
				{/if}

				<div class="my-1 h-px bg-line"></div>
				<button
					type="button"
					disabled={orderedColumns.length <= 1}
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45"
					onclick={() => {
						const colName = targetCol.name;
						ctxMenu = null;
						hideColumn(colName);
					}}
				>
					<PhIcon name="eye-slash" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_hide_col()}</span>
				</button>
				{#if hiddenCount > 0}
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-acc transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							ctxMenu = null;
							showAllColumns();
						}}
					>
						<PhIcon name="eye" size={14} />
						<span>{m.dbe_grid_show_all_hidden({ count: String(hiddenCount) })}</span>
					</button>
				{/if}
			{:else if activeCtx.kind === 'cell' && targetRow && targetCol}
				{@const cellVal = getEffectiveValue(targetRow, targetCol.name)}
				{@const cellIsDefault = isCellUsingDefault(targetRow, targetCol, cellVal)}
				{@const fkTarget = targetCol.isForeignKey ? resolveForeignKeyTarget(targetCol) : null}
				{@const fkHasVal = Boolean(fkTarget && !cellIsDefault && cellVal !== null && cellVal !== undefined)}
				{#if fkTarget}
					<button
						type="button"
						disabled={!fkHasVal}
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45"
						onclick={() => {
							const cellEl = gridScrollEl?.querySelector<HTMLTableCellElement>(
								`td[data-row-key="${CSS.escape(targetRow.__rowKey)}"][data-col-name="${CSS.escape(targetCol.name)}"]`
							);
							openFkInspector(targetRow.__rowKey, targetCol, cellVal, cellEl, {
								x: activeCtx.left,
								y: activeCtx.top
							});
						}}
					>
						<PhIcon name="link-simple" size={14} class="shrink-0 text-acc" />
						<span class="truncate">{m.dbe_grid_inspect_related({ table: fkTarget.refTable })}</span>
					</button>
					<button
						type="button"
						disabled={!fkHasVal}
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45"
						onclick={() => openFkFilteredTab(targetCol, cellVal)}
					>
						<PhIcon name="arrow-square-out" size={14} class="shrink-0 text-ink-muted" />
						<span class="truncate">{m.dbe_grid_open_fk_filtered_aria({ table: fkTarget.refTable })}</span>
					</button>
					<div class="my-1 h-px bg-line"></div>
				{/if}

				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const rowKey = targetRow.__rowKey;
						const colName = targetCol.name;
						ctxMenu = null;
						explorer.openInspector({
							tabId: tab.id,
							rowKey,
							column: colName,
							mode: 'field'
						});
					}}
				>
					<PhIcon name="arrows-out-simple" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_inspect_edit_field()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const rowKey = targetRow.__rowKey;
						ctxMenu = null;
						explorer.openInspector({
							tabId: tab.id,
							rowKey,
							mode: 'record'
						});
					}}
				>
					<PhIcon name="rows" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_inspect_full_row()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const txt = cellIsDefault
							? 'DEFAULT'
							: cellVal === null || cellVal === undefined
								? 'NULL'
								: String(cellVal);
						ctxMenu = null;
						void copyText(txt, m.dbe_grid_copied_value());
					}}
				>
					<PhIcon name="copy" size={14} class="text-ink-muted" />
					<span>{m.dbe_insp_copy_value_tip()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const lit = cellIsDefault ? 'DEFAULT' : formatSqlLiteral(cellVal);
						ctxMenu = null;
						void copyText(lit, m.dbe_grid_copied_sql_literal());
					}}
				>
					<PhIcon name="code" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_sql_literal()}</span>
				</button>

				{#if onApplyFilterClause && !cellIsDefault}
					<div class="my-1 h-px bg-line"></div>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							const expr =
								cellVal === null || cellVal === undefined
									? `${targetCol.name} IS NULL`
									: `${targetCol.name} = ${formatSqlLiteral(cellVal)}`;
							ctxMenu = null;
							onApplyFilterClause(expr);
						}}
					>
						<PhIcon name="funnel" size={14} class="text-ink-muted" />
						<span>{m.dbe_grid_filter_by_val()}</span>
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							const expr =
								cellVal === null || cellVal === undefined
									? `${targetCol.name} IS NOT NULL`
									: `${targetCol.name} != ${formatSqlLiteral(cellVal)}`;
							ctxMenu = null;
							onApplyFilterClause(expr);
						}}
					>
						<PhIcon name="funnel-x" size={14} class="text-ink-muted" />
						<span>{m.dbe_grid_exclude_val()}</span>
					</button>
				{/if}

				{#if editable && (targetCol.nullable || (targetRow.__isNew && hasSchemaDefault(targetCol)) || isCellModified(targetRow, targetCol.name))}
					<div class="my-1 h-px bg-line"></div>
					{#if targetCol.nullable}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
							onclick={() => {
								const rowKey = targetRow.__rowKey;
								const colName = targetCol.name;
								ctxMenu = null;
								explorer.stageCellEdit(tab.id, rowKey, colName, null);
							}}
						>
							<PhIcon name="prohibit" size={14} class="text-ink-muted" />
							<span>{m.dbe_insp_set_null()}</span>
						</button>
					{/if}
					{#if targetRow.__isNew && hasSchemaDefault(targetCol)}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
							onclick={() => {
								const rowKey = targetRow.__rowKey;
								const colName = targetCol.name;
								ctxMenu = null;
								explorer.stageCellEdit(tab.id, rowKey, colName, undefined);
							}}
						>
							<PhIcon name="arrow-counter-clockwise" size={14} class="text-ink-muted" />
							<span>{m.dbe_grid_use_default()}</span>
						</button>
					{/if}
					{#if isCellModified(targetRow, targetCol.name)}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
							onclick={() => {
								const rowKey = targetRow.__rowKey;
								const colName = targetCol.name;
								ctxMenu = null;
								explorer.revertCellEdit(tab.id, rowKey, colName);
							}}
						>
							<PhIcon name="arrow-u-up-left" size={14} class="text-ink-muted" />
							<span>{m.dbe_grid_revert_cell()}</span>
						</button>
					{/if}
				{/if}

				<!-- Row Actions (accessible from any cell right-click) -->
				<div class="my-1 h-px bg-line"></div>
				<div class="px-2 pb-0.5 pt-0.5 text-[10.5px] font-medium uppercase tracking-wider text-ink-subtle">
					{m.dbe_grid_row_section()}
				</div>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const json = buildRowJson(targetRow);
						ctxMenu = null;
						void copyText(json, m.dbe_grid_copied_row_json());
					}}
				>
					<PhIcon name="brackets-curly" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_row_json()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const sql = buildRowInsertSql(targetRow);
						ctxMenu = null;
						void copyText(sql, m.dbe_grid_copied_insert_sql());
					}}
				>
					<PhIcon name="code" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_insert_sql()}</span>
				</button>
				{#if editable}
					{@const rowKeysToDelete =
						tab.selectedRowKeys.length > 1 && tab.selectedRowKeys.includes(targetRow.__rowKey)
							? [...tab.selectedRowKeys]
							: [targetRow.__rowKey]}
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							const rowCopy = targetRow;
							ctxMenu = null;
							explorer.addBlankRow(tab.id, rowCopy);
						}}
					>
						<PhIcon name="copy-simple" size={14} class="text-ink-muted" />
						<span>{m.dbe_grid_duplicate_row()}</span>
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							ctxMenu = null;
							explorer.toggleDeleteSelectedRows(tab.id, rowKeysToDelete);
						}}
					>
						<PhIcon name="trash" size={14} />
						<span>
							{rowKeysToDelete.length > 1
								? m.dbe_grid_delete_rows_count({ count: String(rowKeysToDelete.length) })
								: isRowDeleted(targetRow)
									? m.dbe_grid_undo_delete_row()
									: m.dbe_grid_delete_row()}
						</span>
					</button>
				{/if}
			{:else if targetRow}
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const rowKey = targetRow.__rowKey;
						ctxMenu = null;
						explorer.openInspector({
							tabId: tab.id,
							rowKey,
							mode: 'record'
						});
					}}
				>
					<PhIcon name="arrows-out-simple" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_inspect_edit_row()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const json = buildRowJson(targetRow);
						ctxMenu = null;
						void copyText(json, m.dbe_grid_copied_row_json());
					}}
				>
					<PhIcon name="brackets-curly" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_row_json()}</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
					onclick={() => {
						const sql = buildRowInsertSql(targetRow);
						ctxMenu = null;
						void copyText(sql, m.dbe_grid_copied_insert_sql());
					}}
				>
					<PhIcon name="code" size={14} class="text-ink-muted" />
					<span>{m.dbe_grid_copy_insert_sql()}</span>
				</button>
				{#if editable}
					<div class="my-1 h-px bg-line"></div>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							const rowCopy = targetRow;
							ctxMenu = null;
							explorer.addBlankRow(tab.id, rowCopy);
						}}
					>
						<PhIcon name="copy-simple" size={14} class="text-ink-muted" />
						<span>{m.dbe_grid_duplicate_row()}</span>
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.98]"
						onclick={() => {
							const rowKey = targetRow.__rowKey;
							ctxMenu = null;
							explorer.toggleDeleteSelectedRows(tab.id, [rowKey]);
						}}
					>
						<PhIcon name="trash" size={14} />
						<span>{isRowDeleted(targetRow) ? m.dbe_grid_undo_delete_row() : m.dbe_grid_delete_row()}</span>
					</button>
				{/if}
			{/if}
		</PopoverMenu>
	{/if}

	<!-- Corner Column Picker Popover -->
	{#if colPickerOpen}
		<PopoverMenu
			bind:open={colPickerOpen}
			position={colPickerPos}
			widthClass="w-72"
			triggerAttr="data-col-picker-trigger"
			ariaLabel={m.dbe_grid_manage_cols_aria()}
			class="!p-2"
		>
			<div class="mb-2 flex items-center justify-between gap-2 px-0.5">
				<div class="flex items-center gap-1.5">
					<span class="text-[11.5px] font-semibold text-ink-strong">{m.dbe_schema_col_label_default()}</span>
					<span class="font-mono text-[11px] tabular-nums text-ink-subtle">
						{orderedColumns.length}/{allOrderedColumns.length}
					</span>
				</div>
				<div class="flex items-center gap-1">
					{#if hasPrimaryKeyCols && orderedColumns.length > allOrderedColumns.filter((c) => c.primaryKey).length}
						<button
							type="button"
							class="rounded-r1 px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors duration-100 ease-ui hover:bg-hover hover:text-ink-strong"
							onclick={showOnlyPrimaryKeys}
						>
							{m.dbe_grid_pk_only()}
						</button>
					{/if}
					{#if hiddenColumnCount > 0}
						<button
							type="button"
							class="rounded-r1 px-1.5 py-0.5 text-[11px] font-medium text-acc transition-colors duration-100 ease-ui hover:bg-acc-soft"
							onclick={showAllColumns}
						>
							{m.dbe_modal_show_all()}
						</button>
					{/if}
				</div>
			</div>

			<SearchInput
				bind:value={colPickerQuery}
				bind:inputEl={colPickerInputEl}
				size="sm"
				placeholder={m.dbe_grid_filter_cols_placeholder()}
				ariaLabel={m.dbe_insp_filter_cols_aria()}
				class="mb-1.5"
			/>

			<div class="max-h-[300px] overflow-y-auto pr-0.5">
				{#if filteredPickerColumns.length === 0}
					<div class="px-2 py-5 text-center text-xs text-ink-subtle">
						{m.dbe_grid_no_cols_matching({ query: colPickerQuery.trim() })}
					</div>
				{:else}
					<div class="flex flex-col gap-0.5">
						{#each filteredPickerColumns as col (col.name)}
							{@const isVisible = !hiddenColumnSet.has(col.name)}
							{@const isLastVisible = isVisible && orderedColumns.length <= 1}
							<div
								class="group/colrow flex items-center gap-1 rounded-r1 px-1.5 py-1 transition-colors duration-100 ease-ui hover:bg-hover"
							>
								<button
									type="button"
									disabled={isLastVisible}
									class="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed"
									onclick={() => toggleColumnVisibility(col.name)}
								>
									<span
										class="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-100 ease-ui {isVisible
											? 'border-acc-border bg-acc-soft text-acc'
											: 'border-line bg-inset text-transparent'}"
									>
										<PhIcon name="check" size={11} weight="bold" />
									</span>
									{#if col.primaryKey}
										<PhIcon name="key" size={11} class="shrink-0 text-method-put" />
									{:else if col.isForeignKey}
										<PhIcon name="link-simple" size={11} class="shrink-0 text-acc" />
									{/if}
									<span
										class="min-w-0 flex-1 truncate text-xs {isVisible
											? 'text-ink'
											: 'text-ink-subtle line-through'}"
									>
										{col.name}
									</span>
									<span class="max-w-[74px] shrink-0 truncate font-mono text-[10.5px] text-ink-subtle">
										{col.type}
									</span>
								</button>

								<button
									type="button"
									class="flex h-5 w-5 shrink-0 items-center justify-center rounded-r1 text-ink-subtle opacity-0 transition-[background-color,color,opacity] duration-100 ease-ui hover:bg-sheet-hover hover:text-acc group-hover/colrow:opacity-100 focus-visible:opacity-100"
									aria-label={m.dbe_grid_jump_col_aria({ col: col.name })}
									data-tip={m.dbe_grid_jump_col_tip()}
									onclick={() => scrollColumnIntoView(col.name)}
								>
									<PhIcon name="arrow-right" size={11} />
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</PopoverMenu>
	{/if}
</div>
