<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type {
		DbExplorerColumn,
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
	import { Button, EmptyState, PopoverMenu, StatusNotice } from '../ui';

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

	let orderedColumns = $derived.by((): DbExplorerColumn[] => {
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

	let displayRows = $derived.by((): DbExplorerRowRecord[] => {
		const fetched = result?.rows ?? [];
		if (tab.insertedRows.length === 0) return fetched;
		return [...tab.insertedRows, ...fetched];
	});

	let selectedRowKeySet = $derived(new Set(tab.selectedRowKeys));
	let selectedColumnSet = $derived(new Set(tab.selectedColumns));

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

	// Inline editing state
	let editingCell = $state<{ rowKey: string; column: string; draft: string; isNull: boolean } | null>(
		null
	);
	let editInputEl = $state<HTMLInputElement | null>(null);

	// Column resize drag state
	let resizing = $state<{ col: string; startX: number; startWidth: number } | null>(null);
	// Column reorder drag state
	let draggingCol = $state<string | null>(null);
	let dragOverCol = $state<string | null>(null);

	// Context menu state
	let ctxMenu = $state<{
		open: boolean;
		kind: 'cell' | 'row';
		top: number;
		left: number;
		rowKey: string;
		column?: string;
	} | null>(null);

	function getColumnWidth(col: DbExplorerColumn): number {
		if (tab.columnWidths[col.name]) return tab.columnWidths[col.name];
		if (col.primaryKey) return 96;
		if (/json|xml|text/i.test(col.type)) return 240;
		if (/timestamp|date|email|url/i.test(col.name) || /timestamp/i.test(col.type)) return 190;
		if (/numeric|decimal|int|bool/i.test(col.type)) return 124;
		return 156;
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
		return tab.deletedRowKeys.includes(row.__rowKey);
	}

	function formatCellPreview(val: unknown): string {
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

	function startInlineEdit(row: DbExplorerRowRecord, col: DbExplorerColumn) {
		if (!editable || isRowDeleted(row)) return;
		const val = getEffectiveValue(row, col.name);
		editingCell = {
			rowKey: row.__rowKey,
			column: col.name,
			draft: val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val),
			isNull: val === null || val === undefined
		};
		requestAnimationFrame(() => {
			editInputEl?.focus();
			editInputEl?.select();
		});
	}

	function commitInlineEdit() {
		if (!editingCell) return;
		const { rowKey, column, draft, isNull } = editingCell;
		const colDef = orderedColumns.find((c) => c.name === column);
		let parsed: unknown = isNull ? null : draft;
		if (!isNull && colDef && /(int|numeric|decimal|float|double)/i.test(colDef.type) && draft.trim() !== '') {
			const n = Number(draft);
			if (!Number.isNaN(n)) parsed = n;
		} else if (!isNull && colDef && /bool/i.test(colDef.type)) {
			if (draft.toLowerCase() === 'true') parsed = true;
			if (draft.toLowerCase() === 'false') parsed = false;
		}
		explorer.stageCellEdit(tab.id, rowKey, column, parsed);
		editingCell = null;
	}

	function cancelInlineEdit() {
		editingCell = null;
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
			if (row.__rowKey === anchorCell.rowKey) {
				// Shift+click on same row: select all columns between anchor and clicked column
				const aColIdx = orderedColumns.findIndex((c) => c.name === anchorCell!.column);
				const bColIdx = orderedColumns.findIndex((c) => c.name === col.name);
				if (aColIdx >= 0 && bColIdx >= 0) {
					const [lo, hi] = aColIdx <= bColIdx ? [aColIdx, bColIdx] : [bColIdx, aColIdx];
					tab.selectedColumns = orderedColumns.slice(lo, hi + 1).map((c) => c.name);
				} else {
					tab.selectedColumns = [col.name];
				}
				if (!tab.selectedRowKeys.includes(row.__rowKey)) {
					tab.selectedRowKeys = [...tab.selectedRowKeys, row.__rowKey];
				}
			} else {
				// Shift+click on another row: select all rows from anchor row to clicked row, keeping selected fields
				const aRowIdx = displayRows.findIndex((r) => r.__rowKey === anchorCell!.rowKey);
				const bRowIdx = displayRows.findIndex((r) => r.__rowKey === row.__rowKey);
				if (aRowIdx >= 0 && bRowIdx >= 0) {
					const [lo, hi] = aRowIdx <= bRowIdx ? [aRowIdx, bRowIdx] : [bRowIdx, aRowIdx];
					tab.selectedRowKeys = displayRows.slice(lo, hi + 1).map((r) => r.__rowKey);
				} else {
					tab.selectedRowKeys = [row.__rowKey];
				}
				if (tab.selectedColumns.length === 0) {
					tab.selectedColumns = [col.name];
				}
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

	async function copySelection() {
		const targetRows = effectiveSelectedRows.length > 0 ? effectiveSelectedRows : displayRows;
		const targetCols = effectiveSelectedColumns.length > 0 ? effectiveSelectedColumns : orderedColumns;
		if (targetRows.length === 0 || targetCols.length === 0) return;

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
			await copyText(text, `Copied ${targetRows.length} row${targetRows.length === 1 ? '' : 's'} as ${label}`);
		} catch (err) {
			explorer.showToast(
				err instanceof Error ? err.message : 'Failed to format copied selection',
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
		const current = orderedColumns.map((c) => c.name);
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

	function openCellContextMenu(e: MouseEvent, rowKey: string, column: string) {
		e.preventDefault();
		e.stopPropagation();
		tab.selectedCell = { rowKey, column };
		ctxMenu = {
			open: true,
			kind: 'cell',
			top: Math.min(e.clientY, window.innerHeight - 290),
			left: Math.min(e.clientX, window.innerWidth - 220),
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

	async function copyText(text: string, label: string) {
		try {
			await navigator.clipboard?.writeText(text);
			explorer.showToast(label, 'info');
		} catch {
			explorer.showToast('Clipboard unavailable', 'error');
		}
	}

	function buildRowInsertSql(row: DbExplorerRowRecord): string {
		const cols = orderedColumns.map((c) => c.name);
		const vals = cols.map((c) => formatSqlLiteral(getEffectiveValue(row, c)));
		return `INSERT INTO ${tab.objectName} (${cols.join(', ')}) VALUES (${vals.join(', ')});`;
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
			startInlineEdit(displayRows[rowIdx], orderedColumns[colIdx]);
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && editable) {
			try {
				const clip = await navigator.clipboard?.readText();
				if (clip !== undefined) {
					explorer.stageCellEdit(tab.id, displayRows[rowIdx].__rowKey, orderedColumns[colIdx].name, clip);
					explorer.showToast('Pasted clipboard value into cell', 'info');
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
			<EmptyState description="Run a query or select a table to view records." />
		{:else}
			<EmptyState description="Results have not been fetched yet.">
				<Button
					size="sm"
					variant="primary"
					onclick={() => void explorer.runTabQuery(tab.id)}
				>
					<PhIcon name="play" size={13} />
					<span>Get results</span>
				</Button>
			</EmptyState>
		{/if}
	{:else if displayRows.length === 0}
		<EmptyState
			description={tab.whereClause.trim()
				? `No records matched WHERE ${tab.whereClause}.`
				: 'This table has no rows yet.'}
		>
			{#if tab.whereClause.trim()}
				<Button
					size="sm"
					onclick={() => {
						tab.whereClause = '';
						void explorer.runTabQuery(tab.id, true);
					}}
				>
					Clear filter
				</Button>
			{:else if editable}
				<Button size="sm" variant="primary" onclick={() => explorer.addBlankRow(tab.id)}>
					<PhIcon name="plus" size={14} />
					<span>Insert first row</span>
				</Button>
			{/if}
		</EmptyState>
	{:else}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			class="min-h-0 flex-1 overflow-auto focus:outline-none {tab.loading ? 'opacity-65' : ''}"
			tabindex="0"
			role="grid"
			aria-label={`${tab.objectName} data grid`}
			onkeydown={handleGridKeydown}
		>
			<table class="w-max min-w-full border-collapse text-left font-mono text-xs tabular-nums">
				<thead class="sticky top-0 z-20 bg-sheet-hover shadow-inset-line">
					<tr class="h-8">
						<!-- Sticky row gutter header -->
						<th
							class="sticky left-0 z-30 w-6 select-none bg-sheet-hover px-1 py-1 text-ink-muted shadow-inset-right"
						>
							<div class="flex items-center justify-between gap-1">
								<span class="w-full text-center text-method">#</span>
							</div>
						</th>

						{#each orderedColumns as col (col.name)}
							{@const sortDir = getSortDir(col.name)}
							{@const w = getColumnWidth(col)}
							{@const isColSelected = tab.selectedColumns.length > 0 && selectedColumnSet.has(col.name)}
							<th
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
								class="relative select-none px-2.5 py-1 font-medium shadow-inset-right {dragOverCol ===
								col.name
									? 'bg-acc-soft text-ink'
									: isColSelected
										? 'bg-acc-soft text-acc'
										: 'bg-sheet-hover text-ink'}"
								style:width="{w}px"
								style:min-width="{w}px"
								style:max-width="{w}px"
							>
								<button
									type="button"
									class="flex w-full items-center gap-1.5 pr-2 text-left hover:text-acc"
									data-tip={`${col.name} · ${col.type}${col.length ? `(${col.length})` : ''}${col.nullable ? ' · NULL' : ' · NOT NULL'}${col.comment ? ` — ${col.comment}` : ''}`}
									onclick={() => cycleSort(col.name)}
								>
									{#if col.primaryKey}
										<PhIcon name="key" size={11} class="shrink-0 text-method-put" />
									{:else if col.isForeignKey}
										<PhIcon name="link-simple" size={11} class="shrink-0 text-acc" />
									{/if}
									<span class="min-w-0 flex-1 truncate">{col.name}</span>
									{#if sortDir}
										<PhIcon
											name={sortDir === 'ASC' ? 'arrow-up' : 'arrow-down'}
											size={11}
											class="shrink-0 text-acc"
										/>
									{/if}
								</button>

								<!-- Resize handle -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div
									class="absolute bottom-0 right-0 top-0 w-1.5 cursor-col-resize hover:bg-acc/40"
									onmousedown={(e) => startResize(e, col)}
								></div>
							</th>
						{/each}
					</tr>
				</thead>

				<tbody class="divide-y divide-line">
					{#each displayRows as row, rIdx (row.__rowKey)}
						{@const isNew = Boolean(row.__isNew)}
						{@const isDel = isRowDeleted(row)}
						{@const isRowSel = tab.selectedRowKeys.includes(row.__rowKey)}
						<tr
							class="row-reveal h-8 transition-colors duration-100 ease-ui {isDel
								? 'diff-row-rem line-through opacity-75'
								: isNew
									? 'diff-row-add'
									: isRowSel && tab.selectedColumns.length === 0
										? 'bg-acc-soft'
										: 'hover:bg-hover'}"
						>
							<!-- Sticky row number + row menu -->
							<td
								class="sticky left-0 z-10 cursor-pointer select-none px-1 py-0.5 shadow-inset-right {isDel
									? 'diff-row-rem text-ink-muted'
									: isNew
										? 'diff-row-add text-ink-muted'
										: isRowSel
											? 'bg-acc-soft text-acc'
											: 'bg-sheet text-ink-muted'}"
								onclick={(e) => handleRowGutterClick(e, row)}
								oncontextmenu={(e) => openRowContextMenu(e, row.__rowKey)}
							>
								<div class="flex items-center justify-between">
									<span class="w-full shrink-0 text-center text-method text-ink-muted">
										{isNew ? '+' : pageOffset + rIdx + 1 - tab.insertedRows.length}
									</span>
								</div>
							</td>

							{#each orderedColumns as col (col.name)}
								{@const val = getEffectiveValue(row, col.name)}
								{@const isNull = val === null || val === undefined}
								{@const isEditing =
									editingCell?.rowKey === row.__rowKey && editingCell?.column === col.name}
								{@const isSelCell =
									tab.selectedCell?.rowKey === row.__rowKey && tab.selectedCell?.column === col.name}
								{@const isInSelection = isCellInSelection(row.__rowKey, col.name)}
								{@const modified = isCellModified(row, col.name)}
								{@const isNumeric = /(int|numeric|decimal|float|double)/i.test(col.type)}
								{@const isExpandable = isLongOrStructuredValue(val)}
								{@const inferredFmt = isExpandable ? inferValueFormat(val) : 'text'}
								{@const w = getColumnWidth(col)}

								<td
									class="group/cell relative select-none px-2 py-0.5 align-middle shadow-inset-right {isNumeric
										? 'text-right'
										: 'text-left'} {isSelCell
										? 'bg-acc-soft shadow-inset-focus-plain'
										: isInSelection
											? 'bg-acc-soft'
											: modified
												? 'bg-sel'
												: ''}"
									style:width="{w}px"
									style:min-width="{w}px"
									style:max-width="{w}px"
									onclick={(e) => handleCellClick(e, row, col)}
									ondblclick={() => startInlineEdit(row, col)}
									oncontextmenu={(e) => openCellContextMenu(e, row.__rowKey, col.name)}
								>
									{#if isEditing && editingCell}
										<div class="flex items-center gap-1">
											<input
												bind:this={editInputEl}
												type="text"
												class="h-6 min-w-0 flex-1 rounded bg-sheet px-1.5 font-mono text-xs text-ink shadow-inset-focus-plain focus:outline-none"
												value={editingCell.isNull ? '' : editingCell.draft}
												placeholder={editingCell.isNull ? 'NULL' : ''}
												oninput={(e) => {
													if (!editingCell) return;
													editingCell.draft = (e.currentTarget as HTMLInputElement).value;
													editingCell.isNull = false;
												}}
												onkeydown={(e) => {
													if (e.key === 'Enter') {
														e.preventDefault();
														commitInlineEdit();
													} else if (e.key === 'Escape') {
														e.preventDefault();
														e.stopPropagation();
														cancelInlineEdit();
													}
												}}
												onblur={commitInlineEdit}
											/>
											{#if col.nullable}
												<button
													type="button"
													class="rounded bg-sel px-1 py-0.5 text-method text-ink-muted hover:text-ink"
													onmousedown={(e) => {
														e.preventDefault();
														if (editingCell) {
															editingCell.isNull = true;
															editingCell.draft = '';
															commitInlineEdit();
														}
													}}
												>
													NULL
												</button>
											{/if}
										</div>
									{:else}
										<div class="flex items-center gap-1 {isNumeric ? 'justify-end' : 'justify-between'}">
											<span
												class="min-w-0 flex-1 truncate {isNull
													? 'italic text-ink-muted/70'
													: typeof val === 'boolean'
														? 'text-syntax-bool'
														: isNumeric
															? 'text-syntax-num'
															: 'text-ink'}"
											>
												{formatCellPreview(val)}
											</span>

											{#if isExpandable || isSelCell}
												<span
													class="flex shrink-0 items-center gap-0.5 transition-opacity duration-150 ease-ui {isSelCell
														? 'opacity-100'
														: 'opacity-0 group-hover/cell:opacity-100'}"
												>
													{#if isExpandable}
														<button
															type="button"
															class="flex h-5 items-center gap-0.5 rounded bg-sheet px-1 text-method text-ink-muted shadow-elev-s transition-[color,transform] duration-150 ease-ui hover:text-acc active:scale-[0.98]"
															aria-label={`Inspect ${col.name} value`}
															data-tip={`Open ${inferredFmt.toUpperCase()} field viewer`}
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
															{#if inferredFmt !== 'text'}
																<span class="uppercase">{inferredFmt}</span>
															{/if}
														</button>
													{/if}
													<button
														type="button"
														class="flex h-5 w-5 items-center justify-center rounded bg-sheet text-ink-muted shadow-elev-s transition-[color,transform] duration-150 ease-ui hover:text-ink active:scale-[0.98]"
														aria-label="Cell actions"
														data-tip="Cell menu"
														onclick={(e) => openCellContextMenu(e, row.__rowKey, col.name)}
													>
														<PhIcon name="dots-three" size={12} />
													</button>
												</span>
											{/if}
										</div>
									{/if}

									{#if modified}
										<span
											class="pointer-events-none absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-method-put"
											title="Modified (pending commit)"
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

	<!-- Context Menu (Cell or Row) -->
	{#if ctxMenu && ctxMenu.open}
		{@const activeCtx = ctxMenu}
		{@const targetRow = activeCtx ? displayRows.find((r) => r.__rowKey === activeCtx.rowKey) : undefined}
		{@const targetCol = activeCtx?.column ? orderedColumns.find((c) => c.name === activeCtx.column) : undefined}
		<PopoverMenu
			bind:open={ctxMenu.open}
			position={{ top: activeCtx.top, left: activeCtx.left }}
			widthClass="w-52"
			ariaLabel={activeCtx.kind === 'cell' ? 'Cell context menu' : 'Row context menu'}
		>
			{#if activeCtx.kind === 'cell' && targetRow && targetCol}
				{@const cellVal = getEffectiveValue(targetRow, targetCol.name)}
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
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
					<span>Inspect / edit field…</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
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
					<span>Inspect full row…</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
					onclick={() => {
						const txt = cellVal === null || cellVal === undefined ? 'NULL' : String(cellVal);
						ctxMenu = null;
						void copyText(txt, 'Copied value');
					}}
				>
					<PhIcon name="copy" size={14} class="text-ink-muted" />
					<span>Copy value</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
					onclick={() => {
						const lit = formatSqlLiteral(cellVal);
						ctxMenu = null;
						void copyText(lit, 'Copied SQL literal');
					}}
				>
					<PhIcon name="code" size={14} class="text-ink-muted" />
					<span>Copy as SQL literal</span>
				</button>

				{#if onApplyFilterClause}
					<div class="my-1 shadow-inset-line">&nbsp;</div>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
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
						<span>Filter by this value</span>
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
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
						<span>Exclude this value</span>
					</button>
				{/if}

				{#if editable}
					<div class="my-1 shadow-inset-line">&nbsp;</div>
					{#if targetCol.nullable}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								const rowKey = targetRow.__rowKey;
								const colName = targetCol.name;
								ctxMenu = null;
								explorer.stageCellEdit(tab.id, rowKey, colName, null);
							}}
						>
							<PhIcon name="prohibit" size={14} class="text-ink-muted" />
							<span>Set NULL</span>
						</button>
					{/if}
					{#if isCellModified(targetRow, targetCol.name)}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								const rowKey = targetRow.__rowKey;
								const colName = targetCol.name;
								ctxMenu = null;
								explorer.revertCellEdit(tab.id, rowKey, colName);
							}}
						>
							<PhIcon name="arrow-u-up-left" size={14} class="text-ink-muted" />
							<span>Revert cell change</span>
						</button>
					{/if}
				{/if}
			{:else if targetRow}
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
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
					<span>Inspect / edit full row</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
					onclick={() => {
						const json = buildRowJson(targetRow);
						ctxMenu = null;
						void copyText(json, 'Copied row as JSON');
					}}
				>
					<PhIcon name="brackets-curly" size={14} class="text-ink-muted" />
					<span>Copy row as JSON</span>
				</button>
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
					onclick={() => {
						const sql = buildRowInsertSql(targetRow);
						ctxMenu = null;
						void copyText(sql, 'Copied INSERT SQL');
					}}
				>
					<PhIcon name="code" size={14} class="text-ink-muted" />
					<span>Copy as INSERT SQL</span>
				</button>
				{#if editable}
					<div class="my-1 shadow-inset-line">&nbsp;</div>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
						onclick={() => {
							const rowCopy = targetRow;
							ctxMenu = null;
							explorer.addBlankRow(tab.id, rowCopy);
						}}
					>
						<PhIcon name="copy-simple" size={14} class="text-ink-muted" />
						<span>Duplicate row</span>
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-colors duration-100 ease-ui hover:bg-hover"
						onclick={() => {
							const rowKey = targetRow.__rowKey;
							ctxMenu = null;
							explorer.toggleDeleteSelectedRows(tab.id, [rowKey]);
						}}
					>
						<PhIcon name="trash" size={14} />
						<span>{isRowDeleted(targetRow) ? 'Undo delete row' : 'Delete row'}</span>
					</button>
				{/if}
			{/if}
		</PopoverMenu>
	{/if}
</div>
