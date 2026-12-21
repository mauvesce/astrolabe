<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import * as m from '$lib/paraglide/messages';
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
		scopeLabel,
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

	let effectiveScopeLabel = $derived(scopeLabel ?? m.sql_export_scope_full_query());

	const formatSegmentItems: Array<{ id: ExportFormat; label: string }> = [
		{ id: 'xlsx', label: 'XLSX' },
		{ id: 'csv', label: 'CSV' },
		{ id: 'json', label: 'JSON' },
		{ id: 'zip', label: 'ZIP' }
	];

	let limitPresets = $derived<Array<{ value: number; label: string }>>([
		{ value: 1000, label: '1,000' },
		{ value: 10000, label: '10,000' },
		{ value: 50000, label: '50,000' },
		{ value: 0, label: m.sql_export_limit_unlimited() }
	]);

	let decompressionOptions = $derived<SelectOption[]>([
		{ value: 'none', label: m.sql_export_decomp_none() },
		{ value: 'gzinflate', label: m.sql_export_decomp_gzinflate() },
		{ value: 'gzdecode', label: m.sql_export_decomp_gzdecode() },
		{ value: 'gzuncompress', label: m.sql_export_decomp_gzuncompress() },
		{ value: 'brotli', label: m.sql_export_decomp_brotli() },
		{ value: 'auto', label: m.sql_export_decomp_auto() }
	]);

	let duplicateModeOptions = $derived<SelectOption[]>([
		{ value: 'suffix', label: m.sql_export_dup_suffix() },
		{ value: 'overwrite', label: m.sql_export_dup_overwrite() },
		{ value: 'skip', label: m.sql_export_dup_skip() }
	]);

	let nullModeOptions = $derived<SelectOption[]>([
		{ value: 'skip', label: m.sql_export_null_skip() },
		{ value: 'empty', label: m.sql_export_null_empty() }
	]);

	let ruleOperatorOptions = $derived<SelectOption[]>([
		{ value: 'starts_with', label: m.sql_export_op_starts_with() },
		{ value: 'ends_with', label: m.sql_export_op_ends_with() },
		{ value: 'contains', label: m.sql_export_op_contains() },
		{ value: 'equals', label: m.sql_export_op_equals() }
	]);

	let ruleActionOptions = $derived<SelectOption[]>([
		{ value: 'suffix', label: m.sql_export_action_suffix() },
		{ value: 'overwrite', label: m.sql_export_action_overwrite() },
		{ value: 'skip', label: m.sql_export_action_skip() }
	]);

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
			return m.sql_export_all_matching_rows();
		}
		return m.sql_export_up_to_rows({ count: query.limit.toLocaleString('en-US') });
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

	let subtitleText = $derived(sourceContext || query.name || m.sql_export_untitled_query());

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
	ariaLabel={view === 'confirm' ? m.sql_export_confirm_aria() : m.sql_export_settings_title()}
>
	{#snippet header()}
		<div class="flex flex-none items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex min-w-0 items-center gap-2">
				{#if view === 'settings' && cameFromConfirm}
					<Button
						variant="ghost"
						size="sm"
						iconOnly
						aria-label={m.sql_export_back_aria()}
						tooltip={m.sql_export_back_tip()}
						class="shrink-0"
						onclick={() => (view = 'confirm')}
					>
						<PhIcon name="arrow-left" size={14} />
					</Button>
				{/if}
				<div class="min-w-0">
					<h2 class="truncate text-balance text-base font-semibold tracking-tight text-ink">
						{view === 'confirm' ? m.sql_export_data_title() : m.sql_export_settings_title()}
					</h2>
					<div class="mt-0.5 truncate text-pretty text-xs text-ink-muted">
						{subtitleText}
					</div>
				</div>
			</div>
			<Button
				variant="ghost"
				iconOnly
				aria-label={m.common_close()}
				tooltip={m.common_close()}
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
				{ id: 'general', label: m.sql_export_tab_general() },
				{ id: 'columns', label: m.sql_export_tab_columns(), count: query.columnWidths.length },
				{ id: 'zip', label: m.sql_export_tab_zip() }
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
				<span class="text-xs font-medium text-ink-muted">{m.sql_export_format_label()}</span>
				<SegmentedControl
					items={formatSegmentItems}
					value={activeFormat}
					size="sm"
					onChange={(id) => setFormat(id as ExportFormat)}
				/>
			</div>

			{#if columnScope && onChangeColumnScope}
				<div class="flex items-center justify-between gap-3">
					<span class="text-xs font-medium text-ink-muted">{m.sql_export_columns_label()}</span>
					<SegmentedControl
						items={[
							{
								id: 'visible',
								label: m.sql_export_cols_visible({
									visible: String(columnScope.visibleCount),
									total: String(columnScope.totalCount)
								})
							},
							{
								id: 'all',
								label: m.sql_export_cols_all({ total: String(columnScope.totalCount) })
							}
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
					<dt class="shrink-0 text-ink-muted">{m.sql_export_scope_label()}</dt>
					<dd class="min-w-0 truncate text-right font-medium text-ink">
						{effectiveScopeLabel}
						{#if query.params.length > 0}
							<span class="font-normal text-ink-muted">
								{query.params.length === 1
									? m.sql_export_params_one()
									: m.sql_export_params_other({ count: String(query.params.length) })}
							</span>
						{/if}
					</dd>
				</div>

				<div class="flex items-center justify-between gap-4 py-2.5">
					<dt class="shrink-0 text-ink-muted">{m.sql_export_destination_label()}</dt>
					<dd class="min-w-0 truncate text-right font-medium text-ink">
						{resolvedFilename}
					</dd>
				</div>

				<div class="flex items-center justify-between gap-4 py-2.5">
					<dt class="shrink-0 text-ink-muted">{m.sql_export_records_label()}</dt>
					<dd class="font-semibold text-ink tabular-nums">
						{rowLimitSummary}
					</dd>
				</div>
			</dl>

			{#if needsZipSetup}
				<StatusNotice tone="warning" class="rounded-r2">
					{m.sql_export_zip_needs_setup()}
				</StatusNotice>
			{:else if sheetSplitActive}
				<StatusNotice class="rounded-r2">
					{m.sql_export_sheet_split_prefix()}<code class="font-mono text-ink">{query.sheetField?.trim() || 'sheet'}</code>{m.sql_export_sheet_split_suffix()}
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
						<span>{sqlPreviewExpanded ? m.sql_export_hide_sql() : m.sql_export_inspect_sql()}</span>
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
							<h3 class="text-xs font-semibold text-ink">{m.sql_export_section_output()}</h3>

							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label={m.sql_export_format_label()} class="sm:col-span-2">
									<SegmentedControl
										items={formatSegmentItems}
										value={activeFormat}
										size="sm"
										onChange={(id) => setFormat(id as ExportFormat)}
									/>
								</Field>

								<Field label={m.sql_export_file_name_label()}>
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

								<Field label={m.sql_export_row_limit_label()} hint={m.sql_export_row_limit_hint()}>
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
									<h3 class="text-xs font-semibold text-ink">{m.sql_export_section_worksheets()}</h3>

									<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
										<Field label={m.sql_export_default_sheet_label()}>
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
											label={m.sql_export_split_sheets_label()}
											hint={m.sql_export_split_sheets_hint()}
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
							<h3 class="text-xs font-semibold text-ink">{m.sql_export_section_execution()}</h3>

							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label={m.sql_export_timeout_label()} hint={m.sql_export_timeout_hint()}>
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
									<Field label={m.sql_export_saved_query_label()}>
										<Input
											class="text-xs font-medium"
											placeholder={m.sql_export_untitled_query()}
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
							<h3 class="text-xs font-semibold text-ink">{m.sql_export_col_widths_heading()}</h3>
							{#if previewColumns.length > 0}
								<Button size="sm" onclick={populateColumnsFromResult}>
									<PhIcon name="arrows-clockwise" size={12} />
									<span>{m.sql_export_populate_cols()}</span>
								</Button>
							{/if}
						</div>

						<div class="flex items-center gap-1.5">
							<Input
								class="flex-1 text-xs"
								placeholder="column_name"
								aria-label={m.sql_export_new_col_aria()}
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
								<span>{m.sql_export_add_col()}</span>
							</Button>
						</div>

						{#if query.columnWidths.length === 0}
							<p class="py-2 text-xs text-ink-muted">
								{m.sql_export_cols_autofit()}
							</p>
						{:else}
							<div class="space-y-1.5">
								{#each query.columnWidths as cw, ci (ci)}
									<div class="flex items-center gap-2 rounded-r2 bg-field px-3 py-2">
										<Input
											size="sm"
											class="min-w-0 flex-1"
											aria-label={m.sql_export_col_name_aria()}
											value={cw.column}
											oninput={(e: Event) => {
												cw.column = (e.currentTarget as HTMLInputElement).value;
												persist();
											}}
										/>
										<label class="flex items-center gap-1.5 text-xs text-ink-muted">
											<span>{m.sql_export_col_width()}</span>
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
											label={m.sql_export_col_wrap()}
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
											aria-label={m.sql_export_remove_col_aria({ column: cw.column })}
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
								{m.sql_export_zip_setup_notice()}
							</StatusNotice>
						{/if}

						<section class="space-y-3">
							<h3 class="text-xs font-semibold text-ink">{m.sql_export_zip_file_mapping()}</h3>

							<Field label={m.sql_export_zip_content_col()} hint={m.sql_export_zip_content_col_hint()}>
								<Input
									bind:el={zipContentInputEl}
									class="text-xs"
									placeholder={m.sql_export_zip_content_col_placeholder()}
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

							<Field
								label={m.sql_export_zip_pattern_label()}
								hint={m.sql_export_zip_pattern_hint({ token: '{column}' })}
							>
								<Input
									mono
									class="text-xs"
									placeholder={m.sql_export_zip_pattern_placeholder({
										example: zipCfg.autoDetectJsonXml
											? 'payloads/{id}'
											: 'payloads/{country}/{id}.txt'
									})}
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
									<span class="shrink-0 text-ink-muted">{m.sql_export_zip_sample_path()}</span>
									<code class="truncate font-mono text-ink">{sampleFilenamePreview}</code>
								</div>
							{/if}
						</section>

						<section class="space-y-3 border-t border-line pt-4">
							<h3 class="text-xs font-semibold text-ink">{m.sql_export_zip_formatting_heading()}</h3>

							<Field label={m.sql_export_zip_compression_label()} hint={m.sql_export_zip_compression_hint()}>
								<Select
									class="text-xs"
									aria-label={m.sql_export_zip_compression_aria()}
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
									<span class="block text-xs font-semibold text-ink">{m.sql_export_zip_autodetect_title()}</span>
									<span class="block text-pretty text-xs text-ink-muted">
										{m.sql_export_zip_autodetect_desc()}
									</span>
								</span>
							</button>

							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label={m.sql_export_zip_dup_label()}>
									<Select
										class="text-xs"
										aria-label={m.sql_export_zip_dup_label()}
										options={duplicateModeOptions}
										value={zipCfg.duplicateMode ?? 'suffix'}
										onChange={(val) =>
											updateZipConfig({
												duplicateMode: val as ExportZipDuplicateMode
											})}
									/>
								</Field>

								<Field label={m.sql_export_zip_null_label()}>
									<Select
										class="text-xs"
										aria-label={m.sql_export_zip_null_label()}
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
									<div class="text-xs font-semibold text-ink">{m.sql_export_zip_rules_heading()}</div>
									<Button size="sm" class="shrink-0" onclick={addDuplicateRule}>
										<PhIcon name="plus" size={12} />
										<span>{m.sql_export_zip_add_rule()}</span>
									</Button>
								</div>

								{#if duplicateRules.length > 0}
									<div class="space-y-1.5">
										{#each duplicateRules as rule (rule.id)}
											<div class="flex flex-wrap items-center gap-1.5 rounded-r1 bg-sheet p-1.5 shadow-elev-s sm:flex-nowrap">
												<Select
													size="sm"
													class="w-28 shrink-0"
													aria-label={m.sql_export_zip_rule_op_aria()}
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
													placeholder={m.sql_export_zip_rule_pattern_placeholder()}
													aria-label={m.sql_export_zip_rule_pattern_aria()}
													value={rule.pattern}
													oninput={(e: Event) =>
														updateDuplicateRule(rule.id, {
															pattern: (e.currentTarget as HTMLInputElement).value
														})}
												/>

												<Select
													size="sm"
													class="w-32 shrink-0"
													aria-label={m.sql_export_zip_rule_action_aria()}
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
													aria-label={m.sql_export_zip_rule_remove_aria()}
													tooltip={m.sql_export_zip_rule_remove_tip()}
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
						<span>{m.sql_export_advanced_settings()}</span>
					</Button>
				{:else}
					<Button
						variant="ghost"
						onclick={resetDefaults}
					>
						<PhIcon name="arrow-counter-clockwise" size={14} />
						<span>{m.sql_export_reset_defaults()}</span>
					</Button>
				{/if}
			</div>

			<div class="flex items-center gap-2">
				<Button variant="ghost" onclick={onClose}>
					{view === 'confirm' ? m.common_cancel() : m.sql_export_done()}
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
								? m.sql_export_configure_zip()
								: m.sql_export_export_format({ format: activeFormat })}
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
