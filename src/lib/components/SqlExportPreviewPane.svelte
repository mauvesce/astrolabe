<script lang="ts">
	import type { ExportColumnWidth, ExportPreviewResponse } from '$lib/types/workspace';
	import { highlightLines } from '$lib/utils/code-diff';
	import PhIcon from './PhIcon.svelte';
	import SqlExportPreviewPane from './SqlExportPreviewPane.svelte';
	import {
		Button,
		CodeViewer,
		EmptyState,
		Modal,
		SegmentedControl,
		Select,
		Sheet,
		Tabs,
		Toolbar,
		type SelectOption,
		type TabItem
	} from './ui';

	interface Props {
		preview: ExportPreviewResponse | null;
		loading?: boolean;
		paginate: boolean;
		page: number;
		pageSize: number;
		isPopout?: boolean;
		onRunPreview: () => void;
		onPageChange: (page: number) => void;
		onPageSizeChange: (pageSize: number) => void;
		onTogglePaginate: (paginate: boolean) => void;
		onClosePopout?: () => void;
	}

	let {
		preview,
		loading = false,
		paginate,
		page,
		pageSize,
		isPopout = false,
		onRunPreview,
		onPageChange,
		onPageSizeChange,
		onTogglePaginate,
		onClosePopout
	}: Props = $props();

	type Align = 'left' | 'right' | 'center';

	const ALIGN_CLASS: Record<Align, string> = {
		left: 'text-left',
		right: 'text-right',
		center: 'text-center'
	};

	let viewTab = $state<'sheet' | 'sql'>('sheet');
	let activeSheetIdx = $state<number>(0);
	let popoutOpen = $state<boolean>(false);
	let copiedSql = $state<boolean>(false);

	let sheets = $derived(preview?.sheets ?? []);
	let currentSheet = $derived(sheets[Math.min(activeSheetIdx, Math.max(0, sheets.length - 1))]);

	let sheetTabItems = $derived.by((): TabItem[] =>
		sheets.map((s, idx) => ({
			id: String(idx),
			label: s.sheetName,
			count: s.totalRows
		}))
	);

	let sqlLines = $derived.by(() => {
		if (!preview?.generatedSql) return [];
		return highlightLines(preview.generatedSql, 'sql');
	});

	let rangeStart = $derived.by(() => {
		if (!preview || preview.totalMatchingRows === 0) return 0;
		if (!preview.paginate) return 1;
		return (preview.page - 1) * preview.pageSize + 1;
	});

	let rangeEnd = $derived.by(() => {
		if (!preview || preview.totalMatchingRows === 0) return 0;
		if (!preview.paginate) return preview.totalMatchingRows;
		return Math.min(preview.totalMatchingRows, preview.page * preview.pageSize);
	});

	let selectValue = $derived(paginate ? String(pageSize) : 'all');

	let rowSummary = $derived.by(() => {
		if (!preview) return '';
		const rows = (n: number) => `${n} row${n === 1 ? '' : 's'}`;
		if (preview.isCached) {
			return rows(preview.sheets.reduce((sum, s) => sum + s.rows.length, 0));
		}
		if (!paginate) return rows(preview.totalMatchingRows);
		return `${rangeStart}–${rangeEnd} of ${preview.totalMatchingRows}`;
	});

	let columnAligns = $derived.by(() => {
		const map: Record<string, Align> = {};
		if (!currentSheet) return map;
		for (const col of currentSheet.columns) {
			map[col] = columnAlign(col, currentSheet.rows);
		}
		return map;
	});

	$effect(() => {
		void preview?.queryId;
		void preview?.sheets.length;
		if (activeSheetIdx >= sheets.length) {
			activeSheetIdx = 0;
		}
	});

	function isDateString(val: unknown): boolean {
		return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(val);
	}

	function columnAlign(col: string, rows: ReadonlyArray<Record<string, unknown>>): Align {
		for (const row of rows) {
			const val = row[col];
			if (val === null || val === undefined || val === '') continue;
			if (typeof val === 'number') return 'right';
			if (isDateString(val)) return 'center';
			return 'left';
		}
		return 'left';
	}

	function formatCellValue(val: unknown): string {
		if (val === null || val === undefined) return '';
		if (typeof val === 'number') {
			return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(val);
		}
		if (isDateString(val)) {
			return String(val).slice(0, 10);
		}
		return String(val);
	}

	function widthConfigFor(col: string, configs: ExportColumnWidth[]): ExportColumnWidth | undefined {
		return configs.find((c) => c.column === col);
	}

	function cellWidthClass(col: string, val: unknown, configs: ExportColumnWidth[]): string {
		const cfg = widthConfigFor(col, configs);
		const wrap = cfg?.wrap ?? (typeof val === 'string' && val.length > 36);
		if (wrap) {
			return 'min-w-44 max-w-xs whitespace-normal break-words';
		}
		return 'whitespace-nowrap';
	}

	const pageCountOptions: SelectOption[] = [
		{ value: '10', label: '10', mono: true },
		{ value: '25', label: '25', mono: true },
		{ value: '50', label: '50', mono: true },
		{ value: '100', label: '100', mono: true },
		{ value: 'all', label: 'All' }
	];

	function handlePageCountSelect(val: string) {
		if (val === 'all') {
			onTogglePaginate(false);
		} else {
			onPageSizeChange(Number(val) || 10);
		}
	}

	async function copyPreviewSql() {
		if (!preview?.generatedSql) return;
		try {
			await navigator.clipboard?.writeText(preview.generatedSql);
			copiedSql = true;
			setTimeout(() => {
				copiedSql = false;
			}, 1400);
		} catch {
			// clipboard unavailable
		}
	}
</script>

<Sheet class="flex-1 {isPopout ? 'rounded-none shadow-none' : ''}">
	<!-- Header Toolbar: Sheet Tabs (if any) on Left, View Switch & Tools on Right -->
	<Toolbar density="sm" borderBottom>
		<div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
			{#if preview && viewTab === 'sheet' && sheets.length > 1}
				<Tabs
					variant="pill"
					bottomLine={false}
					ariaLabel="Preview worksheets"
					items={sheetTabItems}
					value={String(activeSheetIdx)}
					onChange={(id) => (activeSheetIdx = Number(id))}
				/>
			{/if}
		</div>

		<div class="flex shrink-0 flex-wrap items-center gap-1.5">
			<SegmentedControl
				size="sm"
				ariaLabel="Preview view"
				items={[
					{ id: 'sheet', label: 'Sheet Preview' },
					{ id: 'sql', label: 'SQL Preview' }
				]}
				value={viewTab}
				onChange={(id) => (viewTab = id as 'sheet' | 'sql')}
			/>

			{#if preview && viewTab === 'sql'}
				<Button
					variant="ghost"
					size="sm"
					class="!px-2"
					tooltip="Copy preview SQL"
					onclick={copyPreviewSql}
				>
					<PhIcon name={copiedSql ? 'check' : 'copy'} size={13} />
					<span>{copiedSql ? 'Copied' : 'Copy'}</span>
				</Button>
			{/if}

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Refresh preview"
				tooltip="Refresh preview"
				disabled={loading}
				onclick={onRunPreview}
			>
				<PhIcon name="arrows-clockwise" size={14} class={loading ? 'animate-spin' : ''} />
			</Button>

			{#if !isPopout}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label="Pop out preview viewer"
					tooltip="Pop out full-size preview"
					disabled={!preview}
					onclick={() => (popoutOpen = true)}
				>
					<PhIcon name="arrows-out" size={15} />
				</Button>
			{:else}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label="Close full-size preview"
					tooltip="Close full-size preview"
					onclick={() => onClosePopout?.()}
				>
					<PhIcon name="arrows-in" size={15} />
				</Button>
			{/if}
		</div>
	</Toolbar>

	<!-- Body -->
	{#if loading}
		<div class="panel-enter flex flex-1 flex-col gap-2.5 p-4">
			<div class="text-xs text-ink-muted">Running query preview…</div>
			<div class="space-y-1.5 opacity-60">
				<div class="h-8 w-full animate-pulse rounded bg-sel"></div>
				<div class="h-7 w-full animate-pulse rounded bg-field"></div>
				<div class="h-7 w-full animate-pulse rounded bg-sel"></div>
				<div class="h-7 w-full animate-pulse rounded bg-field"></div>
				<div class="h-7 w-full animate-pulse rounded bg-sel"></div>
			</div>
		</div>
	{:else if !preview}
		<EmptyState
			class="flex-1"
			title="No results loaded yet"
			description="Select a database connection, fill any required arguments, and click Run to load query results."
		>
			<Button variant="primary" onclick={onRunPreview}>
				<PhIcon name="play" size={14} class="translate-x-[0.5px]" />
				<span>Run Query</span>
			</Button>
		</EmptyState>
	{:else if viewTab === 'sheet' && !preview.ok && preview.error}
		<div class="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
			<div class="max-w-lg space-y-3 rounded-r2 bg-field px-4 py-4 text-left shadow-elev-s">
				<div class="flex items-center gap-2 text-xs font-semibold text-danger">
					<PhIcon name="warning-circle" weight="fill" size={16} />
					<span>Query execution failed</span>
				</div>
				<pre class="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-ink">{preview.error}</pre>
				<div class="flex justify-end">
					<Button size="sm" onclick={onRunPreview}>
						<PhIcon name="arrows-clockwise" size={13} />
						<span>Retry</span>
					</Button>
				</div>
			</div>
		</div>
	{:else if viewTab === 'sql'}
		<CodeViewer tokenLines={sqlLines} />
	{:else if currentSheet}
		<div class="min-h-0 flex-1 overflow-auto">
			<table class="w-full border-separate border-spacing-0 text-xs">
				<thead>
					<tr>
						<th
							colspan={Math.max(1, currentSheet.columns.length)}
							class="px-3 pb-2 pt-2.5 text-left text-sm font-bold text-ink"
						>
							{currentSheet.title}
						</th>
					</tr>
					<tr>
						{#each currentSheet.columns as col (col)}
							{@const widthCfg = widthConfigFor(col, currentSheet.columnWidths)}
							<th
								scope="col"
								class="sticky top-0 z-10 whitespace-nowrap border-b border-line bg-field px-3 py-1.5 text-xs font-medium text-ink-muted {ALIGN_CLASS[
									columnAligns[col] ?? 'left'
								]}"
								data-tip={widthCfg
									? `Width: ${widthCfg.width} chars${widthCfg.wrap ? ' · Wrap text' : ''}`
									: 'Auto width'}
							>
								{col}
							</th>
						{/each}
					</tr>
				</thead>
				<tbody class="[&>tr:last-child>td]:border-b-0">
					{#if currentSheet.rows.length === 0}
						<tr>
							<td
								colspan={Math.max(1, currentSheet.columns.length)}
								class="px-4 py-8 text-center text-ink-muted"
							>
								No rows returned for this preview.
							</td>
						</tr>
					{:else}
						{#each currentSheet.rows as row, ri (ri)}
							<tr class="transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
								{#each currentSheet.columns as col (col)}
									{@const rawVal = row[col]}
									{@const mono = typeof rawVal === 'number' || isDateString(rawVal)}
									<td
										class="border-b border-line px-3 py-1.5 align-top text-ink {cellWidthClass(
											col,
											rawVal,
											currentSheet.columnWidths
										)} {ALIGN_CLASS[columnAligns[col] ?? 'left']} {mono
											? 'font-mono tabular-nums'
											: ''}"
									>
										{formatCellValue(rawVal)}
									</td>
								{/each}
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	{/if}

	<!-- Bottom Bar: pagination on the left, row summary on the right -->
	<div class="flex flex-wrap items-center justify-between gap-2 bg-field px-3 py-1 text-xs shadow-inset-top">
		<div class="flex items-center gap-1.5">
			<Select
				size="sm"
				class="w-20 tabular-nums"
				aria-label="Rows per page"
				options={pageCountOptions}
				value={selectValue}
				onChange={(val) => handlePageCountSelect(val)}
			/>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Previous page"
				tooltip="Previous page"
				disabled={!paginate || loading || !preview || preview.isCached || page <= 1}
				onclick={() => onPageChange(page - 1)}
			>
				<PhIcon name="caret-left" size={14} />
			</Button>

			{#if paginate && preview && !preview.isCached}
				<span class="min-w-10 px-1 text-center font-mono text-ink tabular-nums">
					{preview.page} / {preview.totalPages}
				</span>
			{/if}

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Next page"
				tooltip="Next page"
				disabled={!paginate || loading || !preview || preview.isCached || preview.page >= preview.totalPages}
				onclick={() => onPageChange(page + 1)}
			>
				<PhIcon name="caret-right" size={14} />
			</Button>
		</div>

		{#if preview}
			<div class="flex items-center gap-2 text-ink-muted tabular-nums">
				{#if !preview.ok && !preview.isCached}
					<span class="text-danger">Query failed</span>
				{:else}
					<span>{rowSummary}</span>
					{#if !preview.isCached}
						<span aria-hidden="true">·</span>
						<span class="font-mono">{preview.durationMs} ms</span>
					{/if}
				{/if}
			</div>
		{/if}
	</div>
</Sheet>

{#if popoutOpen && !isPopout && preview}
	<Modal
		open={popoutOpen}
		onClose={() => (popoutOpen = false)}
		size="full"
		showClose={false}
		ariaLabel="Full-size SQL export preview"
	>
		{#snippet header()}{/snippet}
		<SqlExportPreviewPane
			{preview}
			{loading}
			{paginate}
			{page}
			{pageSize}
			isPopout={true}
			{onRunPreview}
			{onPageChange}
			{onPageSizeChange}
			{onTogglePaginate}
			onClosePopout={() => (popoutOpen = false)}
		/>
	</Modal>
{/if}