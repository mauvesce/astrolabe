<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		ExportFormat,
		ExportQueryDefinition,
		ExportZipConfig,
		ExportZipDecompression,
		ExportZipDuplicateMode,
		ExportZipDuplicateRule,
		ExportZipMatchOperator,
		ExportZipNullMode
	} from '$lib/types/workspace';
	import {
		isZipConfigReady,
		resolveZipEntryPath,
		serializeZipCellContent
	} from '$lib/utils/zip-export';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		Checkbox,
		Field,
		Input,
		Modal,
		SegmentedControl,
		Select,
		StatusNotice,
		Tabs,
		ToggleChip,
		type SelectOption
	} from './ui';
	import { fade } from 'svelte/transition';
	import { easeCriticallyDamped, subtleShift } from './ui/transitions';

	interface Props {
		store: WorkspaceStore;
		query: ExportQueryDefinition;
		initialView?: 'confirm' | 'settings';
		promptZipExport?: boolean;
		sourceContext?: string;
		scopeLabel?: string;
		isSavedQuery?: boolean;
		previewColumns?: string[];
		sampleRow?: Record<string, unknown>;
		columnScope?: {
			mode: 'visible' | 'all';
			visibleCount: number;
			totalCount: number;
		} | null;
		onChangeColumnScope?: (mode: 'visible' | 'all') => void;
		onPersist?: () => void;
		onClose: () => void;
		onConfirmExport?: (format: ExportFormat) => void;
		onExportZip?: () => void;
	}

	let {
		store,
		query,
		initialView = 'confirm',
		promptZipExport = false,
		sourceContext = '',
		scopeLabel = 'Full query',
		isSavedQuery = false,
		previewColumns: previewColumnsProp,
		sampleRow: sampleRowProp,
		columnScope = null,
		onChangeColumnScope,
		onPersist,
		onClose,
		onConfirmExport,
		onExportZip
	}: Props = $props();

	let view = $state<'confirm' | 'settings'>(
		untrack(() => (promptZipExport ? 'settings' : initialView))
	);
	let cameFromConfirm = $state<boolean>(
		untrack(() => initialView === 'confirm' && !promptZipExport)
	);
	let activeTab = $state<'general' | 'columns' | 'zip'>(
		untrack(() => (promptZipExport ? 'zip' : 'general'))
	);
	let sqlPreviewExpanded = $state<boolean>(false);
	let newColName = $state<string>('');
	let zipContentInputEl = $state<HTMLInputElement | null>(null);

	const formatSegmentItems: Array<{ id: ExportFormat; label: string }> = [
		{ id: 'xlsx', label: 'XLSX' },
		{ id: 'csv', label: 'CSV' },
		{ id: 'json', label: 'JSON' },
		{ id: 'zip', label: 'ZIP' }
	];

	const limitPresets: Array<{ value: number; label: string }> = [
		{ value: 1000, label: '1,000' },
		{ value: 10000, label: '10,000' },
		{ value: 50000, label: '50,000' },
		{ value: 0, label: 'Unlimited' }
	];

	const decompressionOptions: SelectOption[] = [
		{ value: 'none', label: 'None (no decompression)' },
		{ value: 'gzinflate', label: 'gzinflate (raw deflate)' },
		{ value: 'gzdecode', label: 'gzdecode (gzip)' },
		{ value: 'gzuncompress', label: 'gzuncompress (zlib)' },
		{ value: 'brotli', label: 'Brotli' },
		{ value: 'auto', label: 'Auto-detect (gzip / zlib / deflate / brotli)' }
	];

	const duplicateModeOptions: SelectOption[] = [
		{ value: 'suffix', label: 'Keep both (_2, _3)' },
		{ value: 'overwrite', label: 'Overwrite earlier file' },
		{ value: 'skip', label: 'Skip duplicate' }
	];

	const nullModeOptions: SelectOption[] = [
		{ value: 'skip', label: 'Skip row' },
		{ value: 'empty', label: 'Write empty file' }
	];

	const ruleOperatorOptions: SelectOption[] = [
		{ value: 'starts_with', label: 'Starts with' },
		{ value: 'ends_with', label: 'Ends with' },
		{ value: 'contains', label: 'Contains' },
		{ value: 'equals', label: 'Equals' }
	];

	const ruleActionOptions: SelectOption[] = [
		{ value: 'suffix', label: 'Keep both' },
		{ value: 'overwrite', label: 'Overwrite' },
		{ value: 'skip', label: 'Skip' }
	];

	function ensureZipConfig(): ExportZipConfig {
		if (!query.zipConfig) {
			query.zipConfig = {
				filenamePattern: '',
				contentColumn: '',
				autoDetectJsonXml: false,
				decompression: 'none',
				duplicateMode: 'suffix',
				duplicateRules: [],
				nullMode: 'skip'
			};
		}
		return query.zipConfig;
	}

	let zipCfg = $derived<ExportZipConfig>(
		query.zipConfig ?? {
			filenamePattern: '',
			contentColumn: '',
			autoDetectJsonXml: false,
			decompression: 'none',
			duplicateMode: 'suffix',
			duplicateRules: [],
			nullMode: 'skip'
		}
	);

	let duplicateRules = $derived<ExportZipDuplicateRule[]>(zipCfg.duplicateRules ?? []);
	let zipReady = $derived(isZipConfigReady(query.zipConfig));
	let activeFormat = $derived<ExportFormat>(query.format ?? 'xlsx');
	let needsZipSetup = $derived(activeFormat === 'zip' && !zipReady);

	let formatIcon = $derived.by(() => {
		if (activeFormat === 'csv') return 'file-csv';
		if (activeFormat === 'json') return 'brackets-curly';
		if (activeFormat === 'zip') return 'file-zip';
		return 'file-xls';
	});

	let resolvedFilename = $derived.by(() => {
		const raw = (query.defaultFilename || query.name || 'export')
			.trim()
			.replace(/\.(xlsx|csv|json|zip)$/i, '');
		const safe = raw || 'export';
		return `${safe}.${activeFormat}`;
	});

	let rowLimitSummary = $derived.by(() => {
		if (!query.limit || query.limit <= 0) {
			return 'All matching rows (no limit)';
		}
		return `Up to ${query.limit.toLocaleString('en-US')} rows`;
	});

	let timeoutSeconds = $derived(Math.max(1, Math.round((query.timeoutMs || 30000) / 1000)));

	let previewColumns = $derived.by(() => {
		if (previewColumnsProp && previewColumnsProp.length > 0) {
			return previewColumnsProp;
		}
		return [];
	});

	let sampleRow = $derived<Record<string, unknown>>(sampleRowProp ?? {});

	let sheetSplitActive = $derived.by(() => {
		if (activeFormat !== 'xlsx') return false;
		const field = (query.sheetField ?? 'sheet').trim();
		return Boolean(field && previewColumns.includes(field));
	});

	let sampleFilenamePreview = $derived.by(() => {
		if (!zipCfg.filenamePattern.trim()) return '';
		const hasSampleRow = Object.keys(sampleRow).length > 0;
		const rowForPreview: Record<string, unknown> = hasSampleRow
			? sampleRow
			: Object.fromEntries(previewColumns.map((c, idx) => [c, `sample_${idx + 1}`]));
		const rawCell = zipCfg.contentColumn.trim()
			? rowForPreview[zipCfg.contentColumn.trim()]
			: undefined;
		const { detectedKind } = serializeZipCellContent(
			rawCell,
			Boolean(zipCfg.autoDetectJsonXml)
		);
		return resolveZipEntryPath(zipCfg.filenamePattern, rowForPreview, 0, {
			autoDetectJsonXml: Boolean(zipCfg.autoDetectJsonXml),
			detectedKind
		});
	});

	let subtitleText = $derived(sourceContext || query.name || 'Untitled query');

	onMount(() => {
		if (promptZipExport) {
			view = 'settings';
			activeTab = 'zip';
			requestAnimationFrame(() => {
				if (!query.zipConfig?.contentColumn?.trim()) {
					zipContentInputEl?.focus();
				}
			});
		}
	});

	function persist() {
		if (onPersist) {
			onPersist();
			return;
		}
		store.debouncePersist(() => store.persistExportQuery(query));
	}

	function setFormat(fmt: ExportFormat) {
		query.format = fmt;
		persist();
	}

	function openAdvancedSettings(tab: 'general' | 'columns' | 'zip' = 'general') {
		cameFromConfirm = true;
		activeTab = tab;
		view = 'settings';
		if (tab === 'zip') {
			requestAnimationFrame(() => {
				if (!query.zipConfig?.contentColumn?.trim()) {
					zipContentInputEl?.focus();
				}
			});
		}
	}

	function triggerExport() {
		if (needsZipSetup) {
			openAdvancedSettings('zip');
			return;
		}
		persist();
		if (onConfirmExport) {
			onConfirmExport(activeFormat);
			return;
		}
		if (activeFormat === 'zip' && onExportZip) {
			onExportZip();
		}
	}

	function resetDefaults() {
		query.limit = 10000;
		query.timeoutMs = 30000;
		query.sheetField = 'sheet';
		query.sheetName = query.name || 'Sheet1';
		persist();
	}

	function updateZipConfig(patch: Partial<ExportZipConfig>) {
		const base = ensureZipConfig();
		query.zipConfig = { ...base, ...patch };
		persist();
	}

	function insertPatternToken(token: string) {
		const base = ensureZipConfig();
		query.zipConfig = {
			...base,
			filenamePattern: `${base.filenamePattern}${token}`
		};
		persist();
	}

	function addDuplicateRule() {
		const base = ensureZipConfig();
		const nextRule: ExportZipDuplicateRule = {
			id: `zrule_${uid()}`,
			operator: 'contains',
			pattern: '',
			action: 'overwrite'
		};
		query.zipConfig = {
			...base,
			duplicateRules: [...(base.duplicateRules ?? []), nextRule]
		};
		persist();
	}

	function updateDuplicateRule(ruleId: string, patch: Partial<ExportZipDuplicateRule>) {
		const base = ensureZipConfig();
		query.zipConfig = {
			...base,
			duplicateRules: (base.duplicateRules ?? []).map((r) =>
				r.id === ruleId ? { ...r, ...patch } : r
			)
		};
		persist();
	}

	function removeDuplicateRule(ruleId: string) {
		const base = ensureZipConfig();
		query.zipConfig = {
			...base,
			duplicateRules: (base.duplicateRules ?? []).filter((r) => r.id !== ruleId)
		};
		persist();
	}

	function addColumnWidth() {
		const clean = newColName.trim();
		if (!clean || query.columnWidths.some((c) => c.column === clean)) return;
		query.columnWidths.push({ column: clean, width: 18, wrap: false });
		newColName = '';
		persist();
	}

	function populateColumnsFromResult() {
		if (previewColumns.length === 0) return;
		let changed = false;
		for (const col of previewColumns) {
			if (!query.columnWidths.some((c) => c.column === col)) {
				const lower = col.toLowerCase();
				const isLong =
					lower.includes('note') ||
					lower.includes('desc') ||
					lower.includes('name') ||
					lower.includes('body') ||
					lower.includes('payload');
				query.columnWidths.push({
					column: col,
					width: isLong ? 34 : Math.max(14, col.length + 4),
					wrap: isLong
				});
				changed = true;
			}
		}
		if (changed) {
			persist();
		}
	}

	function removeColumnWidth(index: number) {
		query.columnWidths.splice(index, 1);
		persist();
	}

	let bodyInnerEl = $state<HTMLDivElement | null>(null);
	let bodyHeight = $state<number | null>(null);
	let bodyHeightAnimated = $state<boolean>(false);

	$effect(() => {
		const el = bodyInnerEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const measure = () => {
			const chrome = view === 'settings' ? 196 : 148;
			const maxH = Math.max(200, Math.round(window.innerHeight * 0.82 - chrome));
			const nextH = Math.min(Math.ceil(el.offsetHeight), maxH);
			if (nextH <= 0) return;
			if (bodyHeight !== null && nextH !== bodyHeight) {
				bodyHeightAnimated = true;
			}
			bodyHeight = nextH;
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		window.addEventListener('resize', measure);
		return () => {
			ro.disconnect();
			window.removeEventListener('resize', measure);
		};
	});
</script>

<Modal
	open={true}
	{onClose}
	align="top"
	size={view === 'confirm' ? 'sm' : 'md'}
	class="transition-[max-width] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] {view === 'confirm'
		? 'max-w-[460px]'
		: 'max-w-2xl'}"
	ariaLabel={view === 'confirm' ? 'Confirm export' : 'Export settings'}
>
	{#snippet header()}
		<div class="flex flex-none items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex min-w-0 items-center gap-2">
				{#if view === 'settings' && cameFromConfirm}
					<Button
						variant="ghost"
						size="sm"
						iconOnly
						aria-label="Back to export summary"
						tooltip="Back to summary"
						class="shrink-0"
						onclick={() => (view = 'confirm')}
					>
						<PhIcon name="arrow-left" size={14} />
					</Button>
				{/if}
				<div class="min-w-0">
					<h2 class="truncate text-balance text-base font-semibold tracking-tight text-ink">
						{view === 'confirm' ? 'Export data' : 'Export settings'}
					</h2>
					<div class="mt-0.5 truncate text-pretty text-xs text-ink-muted">
						{subtitleText}
					</div>
				</div>
			</div>
			<Button
				variant="ghost"
				iconOnly
				aria-label="Close"
				tooltip="Close"
				onclick={onClose}
			>
				<PhIcon name="x" />
			</Button>
		</div>
	{/snippet}

	{#if view === 'settings'}
		<Tabs
			class="flex-none px-5 pt-2"
			items={[
				{ id: 'general', label: 'General' },
				{ id: 'columns', label: 'Columns', count: query.columnWidths.length },
				{ id: 'zip', label: 'ZIP archive' }
			]}
			value={activeTab}
			onChange={(id) => (activeTab = id as typeof activeTab)}
		/>
	{/if}

	<div
		class="modal-body-resize min-h-0 overflow-y-auto"
		data-animated={bodyHeightAnimated ? '' : undefined}
		style:height={bodyHeight !== null ? `${bodyHeight}px` : undefined}
	>
	<div bind:this={bodyInnerEl} class="flex flex-col">
	{#if view === 'confirm'}
		<!-- Lightweight Confirmation Summary -->
		<div
			in:subtleShift={{ y: 4, duration: 140 }}
			class="space-y-4 p-5"
		>
			<!-- Quick Format Switcher -->
			<div class="flex items-center justify-between gap-3">
				<span class="text-xs font-medium text-ink-muted">Format</span>
				<SegmentedControl
					items={formatSegmentItems}
					value={activeFormat}
					size="sm"
					onChange={(id) => setFormat(id as ExportFormat)}
				/>
			</div>

			{#if columnScope && onChangeColumnScope}
				<div class="flex items-center justify-between gap-3">
					<span class="text-xs font-medium text-ink-muted">Columns</span>
					<SegmentedControl
						items={[
							{ id: 'visible', label: `Visible (${columnScope.visibleCount}/${columnScope.totalCount})` },
							{ id: 'all', label: `All (${columnScope.totalCount})` }
						]}
						value={columnScope.mode}
						size="sm"
						onChange={(id) => onChangeColumnScope(id as 'visible' | 'all')}
					/>
				</div>
			{/if}

			<!-- Scannable Export Summary -->
			<dl class="divide-y divide-line rounded-r2 bg-field px-3.5 text-xs">
				<div class="flex items-center justify-between gap-4 py-2.5">
					<dt class="shrink-0 text-ink-muted">Scope</dt>
					<dd class="min-w-0 truncate text-right font-medium text-ink">
						{scopeLabel}
						{#if query.params.length > 0}
							<span class="font-normal text-ink-muted">
								({query.params.length} {query.params.length === 1 ? 'param' : 'params'})
							</span>
						{/if}
					</dd>
				</div>

				<div class="flex items-center justify-between gap-4 py-2.5">
					<dt class="shrink-0 text-ink-muted">Destination</dt>
					<dd class="min-w-0 truncate text-right font-medium text-ink">
						{resolvedFilename}
					</dd>
				</div>

				<div class="flex items-center justify-between gap-4 py-2.5">
					<dt class="shrink-0 text-ink-muted">Records</dt>
					<dd class="font-semibold text-ink tabular-nums">
						{rowLimitSummary}
					</dd>
				</div>
			</dl>

			{#if needsZipSetup}
				<StatusNotice tone="warning" class="rounded-r2">
					ZIP export needs a content column and filename pattern before downloading.
				</StatusNotice>
			{:else if sheetSplitActive}
				<StatusNotice class="rounded-r2">
					Rows will be split into separate worksheets using the
					<code class="font-mono text-ink">{query.sheetField?.trim() || 'sheet'}</code> column.
				</StatusNotice>
			{/if}

			{#if query.sql.trim()}
				<div>
					<button
						type="button"
						class="inline-flex items-center gap-1 text-xs font-medium text-ink-muted transition-colors duration-100 ease-ui hover:text-ink"
						aria-expanded={sqlPreviewExpanded}
						onclick={() => (sqlPreviewExpanded = !sqlPreviewExpanded)}
					>
						<PhIcon
							name="caret-right"
							size={11}
							class="transition-transform duration-150 ease-ui {sqlPreviewExpanded ? 'rotate-90' : ''}"
						/>
						<span>{sqlPreviewExpanded ? 'Hide SQL' : 'Inspect SQL'}</span>
					</button>
					<div class="export-collapse" data-open={sqlPreviewExpanded ? '' : undefined} inert={!sqlPreviewExpanded}>
						<div class="min-h-0 overflow-hidden">
							<pre
								class="export-collapse-body mt-1.5 max-h-28 overflow-auto rounded-r2 bg-field p-2.5 font-mono text-[11px] leading-relaxed text-ink"
								data-open={sqlPreviewExpanded ? '' : undefined}
							>{query.sql.trim()}</pre>
						</div>
					</div>
				</div>
			{/if}
		</div>
	{:else}
		<!-- Advanced Export Settings -->
		<div class="p-5">
			{#key activeTab}
			<div in:fade={{ duration: 140, easing: easeCriticallyDamped }}>
			{#if activeTab === 'general'}
					<div class="space-y-5">
						<!-- Basic: Output -->
						<section class="space-y-3">
							<h3 class="text-xs font-semibold text-ink">Output</h3>

							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label="Format" class="sm:col-span-2">
									<SegmentedControl
										items={formatSegmentItems}
										value={activeFormat}
										size="sm"
										onChange={(id) => setFormat(id as ExportFormat)}
									/>
								</Field>

								<Field label="File name">
									<div class="flex items-center gap-1.5">
										<Input
											class="min-w-0 flex-1 text-xs"
											placeholder="export_output"
											value={query.defaultFilename}
											oninput={(e: Event) => {
												query.defaultFilename = (e.currentTarget as HTMLInputElement).value;
												persist();
											}}
										/>
										<span class="shrink-0 text-xs text-ink-muted">
											.{activeFormat}
										</span>
									</div>
								</Field>

								<Field label="Row limit" hint="Default: 10,000 (0 = unlimited)">
									<Input
										type="number"
										min="0"
										step="500"
										class="text-xs tabular-nums"
										value={query.limit}
										oninput={(e: Event) => {
											query.limit = Math.max(
												0,
												Number((e.currentTarget as HTMLInputElement).value) || 0
											);
											persist();
										}}
									/>
								</Field>
							</div>

							<div class="flex flex-wrap items-center gap-1.5">
								{#each limitPresets as preset (preset.value)}
									<ToggleChip
										label={preset.label}
										active={query.limit === preset.value}
										class="tabular-nums"
										onclick={() => {
											query.limit = preset.value;
											persist();
										}}
									/>
								{/each}
							</div>
						</section>

						<!-- Spreadsheet Layout (XLSX only) -->
						<div class="export-collapse" data-open={activeFormat === 'xlsx' ? '' : undefined} inert={activeFormat !== 'xlsx'}>
							<div class="min-h-0 overflow-hidden">
								<section
									class="export-collapse-body space-y-3 border-t border-line pt-4"
									data-open={activeFormat === 'xlsx' ? '' : undefined}
								>
									<h3 class="text-xs font-semibold text-ink">Excel worksheets</h3>

									<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
										<Field label="Default sheet name">
											<Input
												class="text-xs"
												placeholder={query.name || 'Sheet1'}
												value={query.sheetName ?? ''}
												oninput={(e: Event) => {
													query.sheetName = (e.currentTarget as HTMLInputElement).value;
													persist();
												}}
											/>
										</Field>

										<Field
											label="Split sheets by column"
											hint="Group rows into tabs"
										>
											<Input
												class="text-xs"
												placeholder="sheet"
												value={query.sheetField ?? 'sheet'}
												oninput={(e: Event) => {
													query.sheetField = (e.currentTarget as HTMLInputElement).value;
													persist();
												}}
											/>
										</Field>
									</div>
								</section>
							</div>
						</div>

						<!-- Advanced: Execution -->
						<section class="space-y-3 border-t border-line pt-4">
							<h3 class="text-xs font-semibold text-ink">Execution</h3>

							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label="Query timeout (seconds)" hint="Default: 30s">
									<Input
										type="number"
										min="1"
										max="600"
										step="5"
										class="text-xs tabular-nums"
										value={timeoutSeconds}
										oninput={(e: Event) => {
											const secs = Math.max(
												1,
												Number((e.currentTarget as HTMLInputElement).value) || 30
											);
											query.timeoutMs = secs * 1000;
											persist();
										}}
									/>
								</Field>

								{#if isSavedQuery}
									<Field label="Saved query label">
										<Input
											class="text-xs font-medium"
											placeholder="Untitled query"
											value={query.name}
											oninput={(e: Event) => {
												query.name = (e.currentTarget as HTMLInputElement).value;
												persist();
											}}
										/>
									</Field>
								{/if}
							</div>
						</section>
					</div>
				{:else if activeTab === 'columns'}
					<div class="space-y-3.5">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<h3 class="text-xs font-semibold text-ink">Spreadsheet column widths</h3>
							{#if previewColumns.length > 0}
								<Button size="sm" onclick={populateColumnsFromResult}>
									<PhIcon name="arrows-clockwise" size={12} />
									<span>Populate from result</span>
								</Button>
							{/if}
						</div>

						<div class="flex items-center gap-1.5">
							<Input
								class="flex-1 text-xs"
								placeholder="column_name"
								aria-label="New column name"
								bind:value={newColName}
								onkeydown={(e: KeyboardEvent) => {
									if (e.key === 'Enter') {
										e.preventDefault();
										addColumnWidth();
									}
								}}
							/>
							<Button size="sm" onclick={addColumnWidth}>
								<PhIcon name="plus" size={13} />
								<span>Add column</span>
							</Button>
						</div>

						{#if query.columnWidths.length === 0}
							<p class="py-2 text-xs text-ink-muted">
								Columns auto-fit to content by default.
							</p>
						{:else}
							<div class="space-y-1.5">
								{#each query.columnWidths as cw, ci (ci)}
									<div class="flex items-center gap-2 rounded-r2 bg-field px-3 py-2">
										<Input
											size="sm"
											class="min-w-0 flex-1"
											aria-label="Column name"
											value={cw.column}
											oninput={(e: Event) => {
												cw.column = (e.currentTarget as HTMLInputElement).value;
												persist();
											}}
										/>
										<label class="flex items-center gap-1.5 text-xs text-ink-muted">
											<span>Width</span>
											<Input
												size="sm"
												type="number"
												min="6"
												max="120"
												class="w-20 tabular-nums"
												value={cw.width}
												oninput={(e: Event) => {
													cw.width = Math.max(
														6,
														Number((e.currentTarget as HTMLInputElement).value) || 12
													);
													persist();
												}}
											/>
										</label>
										<Checkbox
											label="Wrap"
											class="px-1 text-xs text-ink"
											checked={Boolean(cw.wrap)}
											onchange={(e: Event) => {
												cw.wrap = (e.currentTarget as HTMLInputElement).checked;
												persist();
											}}
										/>
										<Button
											variant="ghost"
											size="sm"
											iconOnly
											class="shrink-0 text-ink-muted hover:text-danger"
											aria-label="Remove {cw.column}"
											onclick={() => removeColumnWidth(ci)}
										>
											<PhIcon name="x" size={13} />
										</Button>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				{:else}
					<!-- ZIP Archive Tab -->
					<div class="space-y-5">
						{#if needsZipSetup}
							<StatusNotice tone="warning" class="rounded-r2 font-medium">
								Set both a content column and a filename pattern to export rows as individual files in a ZIP archive.
							</StatusNotice>
						{/if}

						<section class="space-y-3">
							<h3 class="text-xs font-semibold text-ink">File mapping</h3>

							<Field label="Content column" hint="Column written as each file's body">
								<Input
									bind:el={zipContentInputEl}
									class="text-xs"
									placeholder="e.g. payload, body, xml_content"
									value={zipCfg.contentColumn}
									oninput={(e: Event) =>
										updateZipConfig({
											contentColumn: (e.currentTarget as HTMLInputElement).value
										})}
								/>
							</Field>

							{#if previewColumns.length > 0}
								<div class="flex flex-wrap items-center gap-1">
									{#each previewColumns as col (col)}
										<ToggleChip
											label={col}
											active={zipCfg.contentColumn === col}
											class="font-mono"
											onclick={() => updateZipConfig({ contentColumn: col })}
										/>
									{/each}
								</div>
							{/if}

							<Field label="Filename pattern" hint="Use {'{column}'} tokens and / for folders">
								<Input
									mono
									class="text-xs"
									placeholder={zipCfg.autoDetectJsonXml
										? 'e.g. payloads/{id}'
										: 'e.g. payloads/{country}/{id}.txt'}
									value={zipCfg.filenamePattern}
									oninput={(e: Event) =>
										updateZipConfig({
											filenamePattern: (e.currentTarget as HTMLInputElement).value
										})}
								/>
							</Field>

							<div class="flex flex-wrap items-center gap-1">
								{#each previewColumns as col (col)}
									<ToggleChip
										label="+{'{'}{col}{'}'}"
										class="font-mono"
										onclick={() => insertPatternToken(`{${col}}`)}
									/>
								{/each}
								<ToggleChip
									label="+{'{row_number}'}"
									class="font-mono"
									onclick={() => insertPatternToken('{row_number}')}
								/>
								{#if zipCfg.autoDetectJsonXml}
									<ToggleChip
										label="+.{'{ext}'}"
										class="font-mono"
										onclick={() => insertPatternToken('.{ext}')}
									/>
								{/if}
							</div>

							{#if sampleFilenamePreview}
								<div class="flex items-center gap-1.5 rounded-r1 bg-field px-2.5 py-1.5 text-xs">
									<span class="shrink-0 text-ink-muted">Sample path:</span>
									<code class="truncate font-mono text-ink">{sampleFilenamePreview}</code>
								</div>
							{/if}
						</section>

						<section class="space-y-3 border-t border-line pt-4">
							<h3 class="text-xs font-semibold text-ink">Formatting & collisions</h3>

							<Field label="Compression" hint="Decompress before packing">
								<Select
									class="text-xs"
									aria-label="Content column decompression"
									options={decompressionOptions}
									value={zipCfg.decompression ?? 'none'}
									onChange={(val) =>
										updateZipConfig({
											decompression: val as ExportZipDecompression
										})}
								/>
							</Field>

							<button
								type="button"
								aria-pressed={Boolean(zipCfg.autoDetectJsonXml)}
								class="flex w-full items-start gap-2.5 rounded-r2 px-3 py-2.5 text-left transition-[background-color,color,box-shadow,transform] duration-150 ease-ui active:scale-[0.99] {zipCfg.autoDetectJsonXml
									? 'bg-acc-soft text-ink shadow-elev-s'
									: 'bg-field text-ink-muted hover:bg-hover hover:text-ink'}"
								onclick={() =>
									updateZipConfig({
										autoDetectJsonXml: !zipCfg.autoDetectJsonXml
									})}
							>
								<PhIcon
									name="square"
									activeName="check-square"
									active={Boolean(zipCfg.autoDetectJsonXml)}
									size={16}
									class="mt-0.5 shrink-0 {zipCfg.autoDetectJsonXml ? 'text-acc' : 'text-ink-muted'}"
								/>
								<span class="min-w-0 flex-1">
									<span class="block text-xs font-semibold text-ink">Auto-detect JSON / XML</span>
									<span class="block text-pretty text-xs text-ink-muted">
										Inspect each cell and save with a .json or .xml extension automatically.
									</span>
								</span>
							</button>

							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label="Duplicate filenames">
									<Select
										class="text-xs"
										aria-label="Duplicate filenames"
										options={duplicateModeOptions}
										value={zipCfg.duplicateMode ?? 'suffix'}
										onChange={(val) =>
											updateZipConfig({
												duplicateMode: val as ExportZipDuplicateMode
											})}
									/>
								</Field>

								<Field label="Empty or null cells">
									<Select
										class="text-xs"
										aria-label="Empty or null cells"
										options={nullModeOptions}
										value={zipCfg.nullMode ?? 'skip'}
										onChange={(val) =>
											updateZipConfig({
												nullMode: val as ExportZipNullMode
											})}
									/>
								</Field>
							</div>

							<div class="space-y-2 rounded-r2 bg-field p-2.5">
								<div class="flex items-center justify-between gap-2">
									<div class="text-xs font-semibold text-ink">Path collision rules</div>
									<Button size="sm" class="shrink-0" onclick={addDuplicateRule}>
										<PhIcon name="plus" size={12} />
										<span>Add rule</span>
									</Button>
								</div>

								{#if duplicateRules.length > 0}
									<div class="space-y-1.5">
										{#each duplicateRules as rule (rule.id)}
											<div class="flex flex-wrap items-center gap-1.5 rounded-r1 bg-sheet p-1.5 shadow-elev-s sm:flex-nowrap">
												<Select
													size="sm"
													class="w-28 shrink-0"
													aria-label="Filename match condition"
													options={ruleOperatorOptions}
													value={rule.operator}
													onChange={(val) =>
														updateDuplicateRule(rule.id, {
															operator: val as ExportZipMatchOperator
														})}
												/>

												<Input
													size="sm"
													mono
													class="min-w-28 flex-1"
													placeholder="e.g. .xml, summary.json, logs/"
													aria-label="Filename match text"
													value={rule.pattern}
													oninput={(e: Event) =>
														updateDuplicateRule(rule.id, {
															pattern: (e.currentTarget as HTMLInputElement).value
														})}
												/>

												<Select
													size="sm"
													class="w-32 shrink-0"
													aria-label="Action when duplicate"
													options={ruleActionOptions}
													value={rule.action}
													onChange={(val) =>
														updateDuplicateRule(rule.id, {
															action: val as ExportZipDuplicateMode
														})}
												/>

												<Button
													variant="ghost"
													size="sm"
													iconOnly
													class="shrink-0 text-ink-muted hover:text-danger"
													aria-label="Remove duplicate rule"
													tooltip="Remove rule"
													onclick={() => removeDuplicateRule(rule.id)}
												>
													<PhIcon name="x" size={13} />
												</Button>
											</div>
										{/each}
									</div>
								{/if}
							</div>
						</section>
					</div>
				{/if}
			</div>
			{/key}
		</div>
	{/if}
	</div>
	</div>

	{#snippet footer()}
		<div class="flex w-full items-center justify-between gap-2">
			<div>
				{#if view === 'confirm'}
					<Button
						variant="ghost"
						onclick={() => openAdvancedSettings(needsZipSetup ? 'zip' : 'general')}
					>
						<PhIcon name="sliders-horizontal" size={14} />
						<span>Advanced settings</span>
					</Button>
				{:else}
					<Button
						variant="ghost"
						onclick={resetDefaults}
					>
						<PhIcon name="arrow-counter-clockwise" size={14} />
						<span>Reset defaults</span>
					</Button>
				{/if}
			</div>

			<div class="flex items-center gap-2">
				<Button variant="ghost" onclick={onClose}>
					{view === 'confirm' ? 'Cancel' : 'Done'}
				</Button>
				{#if onConfirmExport || (activeFormat === 'zip' && onExportZip)}
					<Button
						variant="primary"
						disabled={store.exportRunning || (view === 'settings' && needsZipSetup)}
						onclick={triggerExport}
					>
						<PhIcon name={needsZipSetup && view === 'confirm' ? 'sliders-horizontal' : formatIcon} size={14} />
						<span>
							{needsZipSetup && view === 'confirm'
								? 'Configure ZIP…'
								: `Export .${activeFormat}`}
						</span>
					</Button>
				{/if}
			</div>
		</div>
	{/snippet}
</Modal>

<style>
	.modal-body-resize[data-animated] {
		transition: height 220ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.export-collapse {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows 180ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.export-collapse[data-open] {
		grid-template-rows: 1fr;
	}

	.export-collapse-body {
		opacity: 0;
		transition: opacity 150ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.export-collapse-body[data-open] {
		opacity: 1;
	}

	@media (prefers-reduced-motion: reduce) {
		.modal-body-resize[data-animated],
		.export-collapse {
			transition-duration: 0ms;
		}
		.export-collapse-body {
			transition: opacity 100ms ease;
		}
	}
</style>
