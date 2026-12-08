<script lang="ts">
	import { onMount } from 'svelte';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		ExportQueryDefinition,
		ExportZipConfig,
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
		Select,
		StatusNotice,
		Tabs,
		ToggleChip,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
		query: ExportQueryDefinition;
		promptZipExport?: boolean;
		onClose: () => void;
		onExportZip?: () => void;
	}

	let {
		store,
		query,
		promptZipExport = false,
		onClose,
		onExportZip
	}: Props = $props();

	let activeTab = $state<'options' | 'columns' | 'zip'>('options');
	let newColName = $state<string>('');
	let zipContentInputEl = $state<HTMLInputElement | null>(null);

	const duplicateModeOptions: SelectOption[] = [
		{ value: 'suffix', label: 'Allow duplicates (_2, _3)' },
		{ value: 'overwrite', label: 'Overwrite existing' },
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
		{ value: 'suffix', label: 'Allow duplicates' },
		{ value: 'overwrite', label: 'Overwrite' },
		{ value: 'skip', label: 'Skip' }
	];

	function ensureZipConfig(): ExportZipConfig {
		if (!query.zipConfig) {
			query.zipConfig = {
				filenamePattern: '',
				contentColumn: '',
				autoDetectJsonXml: false,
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
			duplicateMode: 'suffix',
			duplicateRules: [],
			nullMode: 'skip'
		}
	);

	let duplicateRules = $derived<ExportZipDuplicateRule[]>(zipCfg.duplicateRules ?? []);
	let zipReady = $derived(isZipConfigReady(query.zipConfig));

	let previewColumns = $derived.by(() => {
		const cols: string[] = [];
		for (const sheet of store.exportPreview?.sheets ?? []) {
			for (const c of sheet.columns) {
				if (!cols.includes(c)) cols.push(c);
			}
		}
		return cols;
	});

	let sampleRow = $derived<Record<string, unknown>>(
		store.exportPreview?.sheets[0]?.rows[0] ?? {}
	);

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

	onMount(() => {
		if (promptZipExport) {
			activeTab = 'zip';
			requestAnimationFrame(() => {
				if (!query.zipConfig?.contentColumn?.trim()) {
					zipContentInputEl?.focus();
				}
			});
		}
	});

	function persist() {
		store.debouncePersist(() => store.persistExportQuery(query));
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
		void store.persistExportQuery(query);
	}

	function syncColumnsFromPreview() {
		const firstSheet = store.exportPreview?.sheets[0];
		if (!firstSheet) return;
		let changed = false;
		for (const col of firstSheet.columns) {
			if (!query.columnWidths.some((c) => c.column === col)) {
				const isLong = col.includes('note') || col.includes('desc') || col.includes('name');
				query.columnWidths.push({
					column: col,
					width: isLong ? 34 : Math.max(14, col.length + 4),
					wrap: isLong
				});
				changed = true;
			}
		}
		if (changed) {
			void store.persistExportQuery(query);
		}
	}

	function removeColumnWidth(index: number) {
		query.columnWidths.splice(index, 1);
		void store.persistExportQuery(query);
	}
</script>

<Modal
	open={true}
	{onClose}
	title="Export Settings"
	subtitle={query.name || 'Untitled Query'}
	size="md"
	class="max-w-2xl"
	ariaLabel="Export settings"
>
	<!-- Tabs (API Explorer underline style) -->
	<Tabs
		class="flex-none px-5 pt-2"
		items={[
			{ id: 'options', label: 'Export Options' },
			{ id: 'columns', label: 'Column Widths', count: query.columnWidths.length },
			{ id: 'zip', label: 'ZIP Archive' }
		]}
		value={activeTab}
		onChange={(id) => (activeTab = id as typeof activeTab)}
	/>

	<!-- Body -->
	<div class="min-h-0 flex-1 overflow-auto p-5">
		{#if activeTab === 'options'}
			<div class="space-y-4">
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Field label="Query name" class="sm:col-span-2">
						<Input
							class="text-xs font-medium"
							placeholder="Untitled Query"
							value={query.name}
							oninput={(e: Event) => {
								query.name = (e.currentTarget as HTMLInputElement).value;
								persist();
							}}
						/>
					</Field>

					<Field label="Default filename">
						<Input
							mono
							class="text-xs"
							placeholder="export_output"
							value={query.defaultFilename}
							oninput={(e: Event) => {
								query.defaultFilename = (e.currentTarget as HTMLInputElement).value;
								persist();
							}}
						/>
					</Field>

					<Field label="Sheet grouping field">
						<Input
							mono
							class="text-xs"
							placeholder="sheet"
							value={query.sheetField ?? 'sheet'}
							oninput={(e: Event) => {
								query.sheetField = (e.currentTarget as HTMLInputElement).value;
								persist();
							}}
						/>
					</Field>

					<Field label="Fallback sheet name">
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

					<Field label="Export row limit (0 = unlimited)">
						<Input
							type="number"
							min="0"
							step="500"
							mono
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

					<Field label="Query timeout (ms)" class="sm:col-span-2">
						<Input
							type="number"
							min="1000"
							step="1000"
							mono
							class="text-xs tabular-nums"
							value={query.timeoutMs}
							oninput={(e: Event) => {
								query.timeoutMs = Math.max(
									1000,
									Number((e.currentTarget as HTMLInputElement).value) || 30000
								);
								persist();
							}}
						/>
					</Field>
				</div>

				<StatusNotice class="rounded-r2">
					When query results include the <code class="font-mono text-ink">{query.sheetField?.trim() || 'sheet'}</code> column, XLSX exports split rows into separate worksheets using that column's value.
				</StatusNotice>
			</div>
		{:else if activeTab === 'columns'}
			<div class="space-y-3">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<span class="text-xs text-ink-muted">
						Set column widths and wrapping for spreadsheet exports.
					</span>
					{#if store.exportPreview?.sheets[0]}
						<Button size="sm" onclick={syncColumnsFromPreview}>
							<PhIcon name="arrows-clockwise" size={12} />
							<span>Populate from preview</span>
						</Button>
					{/if}
				</div>

				<div class="flex items-center gap-1.5">
					<Input
						mono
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
					<Button class="text-xs" onclick={addColumnWidth}>
						<PhIcon name="plus" size={13} />
						<span>Add column</span>
					</Button>
				</div>

				{#if query.columnWidths.length === 0}
					<StatusNotice class="rounded-r2 py-4">
						No explicit column widths configured. Columns auto-fit to header and cell content.
					</StatusNotice>
				{:else}
					<div class="space-y-1.5">
						{#each query.columnWidths as cw, ci (ci)}
							<div class="flex items-center gap-2 rounded-r2 bg-field px-3 py-2">
								<Input
									size="sm"
									mono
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
										mono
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
										void store.persistExportQuery(query);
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
			<div class="space-y-4">
				{#if promptZipExport && !zipReady}
					<StatusNotice tone="warning" class="rounded-r2 font-medium">
						Set both Content column and Filename pattern below to export as ZIP.
					</StatusNotice>
				{/if}

				<div class="space-y-2.5">
					<Field label="Content column *" hint="Column saved as each file's body">
						<Input
							bind:el={zipContentInputEl}
							mono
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

					<Field label="Filename pattern *" hint="Use {'{column}'} placeholders & / folders">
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
				</div>

				<!-- JSON/XML Auto-Detect Rule -->
				<button
					type="button"
					aria-pressed={Boolean(zipCfg.autoDetectJsonXml)}
					class="flex w-full items-start gap-2.5 rounded-r2 px-3 py-2.5 text-left transition-[background-color,color,box-shadow] duration-150 ease-ui {zipCfg.autoDetectJsonXml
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
						<span class="block text-xs font-semibold text-ink">JSON/XML</span>
						<span class="block text-pretty text-xs text-ink-muted">
							Auto-detect whether content is JSON or XML and save each file as .json or .xml accordingly.
						</span>
					</span>
				</button>

				<!-- Default Duplicate & Empty Handling -->
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Field label="Default duplicate filenames">
						<Select
							class="text-xs"
							aria-label="Default duplicate filenames"
							options={duplicateModeOptions}
							value={zipCfg.duplicateMode ?? 'suffix'}
							onChange={(val) =>
								updateZipConfig({
									duplicateMode: val as ExportZipDuplicateMode
								})}
						/>
					</Field>

					<Field label="Empty / null values">
						<Select
							class="text-xs"
							aria-label="Empty or null values"
							options={nullModeOptions}
							value={zipCfg.nullMode ?? 'skip'}
							onChange={(val) =>
								updateZipConfig({
									nullMode: val as ExportZipNullMode
								})}
						/>
					</Field>
				</div>

				<!-- Duplicate Filename Match Rules -->
				<div class="space-y-2 rounded-r3 bg-field p-2">
					<div class="flex items-center justify-between gap-2">
						<div>
							<div class="text-xs font-semibold text-ink">Duplicate filename rules</div>
							<div class="text-xs text-ink-muted">
								Case-insensitive overrides evaluated top-to-bottom before the default behavior.
							</div>
						</div>
						<Button size="sm" class="shrink-0" onclick={addDuplicateRule}>
							<PhIcon name="plus" size={12} />
							<span>Add rule</span>
						</Button>
					</div>

					{#if duplicateRules.length === 0}
						<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
							No filename rules added. All files use the default duplicate setting above.
						</div>
					{:else}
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
										class="w-36 shrink-0"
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
			</div>
		{/if}
	</div>

	{#snippet footer()}
		{#if promptZipExport}
			<Button variant="ghost" class="text-xs" onclick={onClose}>Close</Button>
			{#if zipReady && onExportZip}
				<Button
					variant="primary"
					class="gap-1.5 px-4 text-xs"
					onclick={() => {
						void store.persistExportQuery(query);
						onExportZip();
					}}
				>
					<PhIcon name="file-zip" size={14} />
					<span>Export ZIP</span>
				</Button>
			{/if}
		{:else}
			<Button variant="primary" class="px-4 text-xs" onclick={onClose}>Done</Button>
		{/if}
	{/snippet}
</Modal>
