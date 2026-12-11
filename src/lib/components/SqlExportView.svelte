<script lang="ts">
	import { onMount } from 'svelte';
	import type { EditorView } from 'codemirror';
	import {
		buildSqlSchemaCatalog,
		createSqlIntelligenceExtension,
		engineToSqlDialect,
		setSqlSchemaEffect
	} from '$lib/codemirror/sql';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { ExportFormat, ExportQueryParam } from '$lib/types/workspace';
	import { isZipConfigReady } from '$lib/utils/zip-export';
	import PhIcon from './PhIcon.svelte';
	import SqlExportPreviewPane from './SqlExportPreviewPane.svelte';
	import SqlExportSettingsModal from './SqlExportSettingsModal.svelte';
	import {
		Button,
		CodeMirror,
		EmptyState,
		Input,
		PopoverMenu,
		PromptModal,
		Select,
		Sheet,
		Sidebar,
		SidebarItem,
		Toolbar,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let queryFilter = $state<string>('');
	let newArgName = $state<string>('');
	let addArgOpen = $state<boolean>(false);
	let openTypeMenuParam = $state<string | null>(null);
	let typeMenuPos = $state<{ top: number; left: number }>({ top: 0, left: 0 });
	let savePromptOpen = $state<boolean>(false);
	let saveQueryName = $state<string>('');

	const paramTypeOptions: Array<{ value: ExportQueryParam['type']; label: string; icon: string }> = [
		{ value: 'text', label: 'Text', icon: 'text-t' },
		{ value: 'number', label: 'Number', icon: 'hash' },
		{ value: 'date', label: 'Date', icon: 'calendar-blank' }
	];

	function paramTypeMeta(type: ExportQueryParam['type']) {
		return paramTypeOptions.find((o) => o.value === type) ?? paramTypeOptions[0];
	}

	function toggleParamTypeMenu(paramName: string, btn: HTMLElement) {
		if (openTypeMenuParam === paramName) {
			openTypeMenuParam = null;
			return;
		}
		const rect = btn.getBoundingClientRect();
		const menuHeight = 112;
		const openUpward = rect.bottom + menuHeight > window.innerHeight - 8;
		typeMenuPos = {
			left: Math.max(8, Math.min(rect.left, window.innerWidth - 144)),
			top: openUpward ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4
		};
		openTypeMenuParam = paramName;
	}

	let activeWorkspace = $derived(store.activeExportWorkspace);
	let workspaceQueries = $derived(store.workspaceExportQueries);
	let activeQuery = $derived(store.activeExportQuery);
	let isScratch = $derived(store.isScratchExportQuery(activeQuery));

	let sqlEditorView = $state<EditorView | null>(null);
	let activeExportConn = $derived(
		store.dbConnections.find((db) => db.id === activeQuery?.connectionId)
	);
	let sqlDialect = $derived(engineToSqlDialect(activeExportConn?.engine));
	let sqlExtensions = $derived(
		createSqlIntelligenceExtension({ dialect: sqlDialect, databases: {} })
	);
	let sqlCatalog = $derived(
		buildSqlSchemaCatalog({
			explorer: store.dbExplorer,
			connectionId: activeQuery?.connectionId,
			fallbackConnection: activeExportConn
		})
	);
	let exportTargetDb = $derived(activeExportConn?.database?.trim() || '');
	let exportCachedEntry = $derived(
		store.dbExplorer.getSqlCatalogEntry(activeQuery?.connectionId || '', exportTargetDb)
	);
	let exportIntrospecting = $derived(
		store.dbExplorer.isIntrospectingCatalog(activeQuery?.connectionId || '', exportTargetDb)
	);

	$effect(() => {
		const view = sqlEditorView;
		const catalog = sqlCatalog;
		if (!view) return;
		view.dispatch({ effects: setSqlSchemaEffect.of(catalog) });
	});

	let filteredQueries = $derived.by(() => {
		const q = queryFilter.trim().toLowerCase();
		if (!q) return workspaceQueries;
		return workspaceQueries.filter((item) => item.name.toLowerCase().includes(q));
	});

	let effectiveExportFormat = $derived<ExportFormat>(
		store.exportBundle.length > 1 ? 'xlsx' : activeQuery?.format ?? 'xlsx'
	);

	let dbConnectionOptions = $derived.by<SelectOption[]>(() => {
		const scoped = store.workspaceDbConnections;
		const list = [...scoped];
		const activeConnId = activeQuery?.connectionId;
		if (activeConnId && !list.some((db) => db.id === activeConnId)) {
			const existing = store.dbConnections.find((db) => db.id === activeConnId);
			if (existing) list.unshift(existing);
		}
		return [
			{ value: '', label: 'Select DB…' },
			...list.map((db) => ({
				value: db.id,
				label: db.name,
				meta: db.engine,
				keywords: `${db.name} ${db.engine}`
			}))
		];
	});

	const exportFormatOptions: SelectOption[] = [
		{ value: 'xlsx', label: 'XLSX' },
		{ value: 'csv', label: 'CSV' },
		{ value: 'json', label: 'JSON' },
		{ value: 'zip', label: 'ZIP' }
	];

	let typeMenuOpen = $derived(openTypeMenuParam !== null);

	onMount(() => {
		store.loadExportSheetTipPreference();
	});

	function persistActive() {
		if (!activeQuery) return;
		store.debouncePersist(() => store.persistExportQuery(activeQuery));
	}

	function openSavePrompt() {
		if (!activeQuery) return;
		saveQueryName = isScratch
			? `Query ${workspaceQueries.length + 1}`
			: `${activeQuery.name} Copy`;
		savePromptOpen = true;
	}

	async function confirmSaveQuery(name: string) {
		if (!name) return;
		savePromptOpen = false;
		await store.saveScratchExportQuery(name);
	}

	function detectParamsFromSql() {
		if (!activeQuery) return;
		const matches = activeQuery.sql.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g);
		let added = false;
		for (const m of matches) {
			const name = m[1];
			if (!activeQuery.params.some((p) => p.name === name)) {
				const inferredType: ExportQueryParam['type'] = name.includes('date')
					? 'date'
					: name.includes('id') || name.includes('count') || name.includes('limit')
						? 'number'
						: 'text';
				activeQuery.params.push({
					name,
					label: name.replace(/_/g, ' '),
					type: inferredType,
					defaultValue: ''
				});
				added = true;
			}
		}
		if (added) {
			void store.persistExportQuery(activeQuery);
		}
	}

	function addArgument() {
		if (!activeQuery) return;
		const clean = newArgName.trim().replace(/\W+/g, '_');
		if (!clean || activeQuery.params.some((p) => p.name === clean)) return;
		activeQuery.params.push({
			name: clean,
			label: clean.replace(/_/g, ' '),
			type: clean.includes('date') ? 'date' : 'text',
			defaultValue: ''
		});
		newArgName = '';
		addArgOpen = false;
		void store.persistExportQuery(activeQuery);
	}

	function removeArgument(index: number) {
		if (!activeQuery) return;
		activeQuery.params.splice(index, 1);
		openTypeMenuParam = null;
		void store.persistExportQuery(activeQuery);
	}

	function exportFormatIcon(fmt: ExportFormat): string {
		if (fmt === 'csv') return 'file-csv';
		if (fmt === 'json') return 'brackets-curly';
		if (fmt === 'zip') return 'file-zip';
		return 'file-xls';
	}

	function handleExportClick() {
		if (!activeQuery) return;
		if (effectiveExportFormat === 'zip' && !isZipConfigReady(activeQuery.zipConfig)) {
			store.openExportSettings({ promptZipExport: true });
			return;
		}
		void store.runSqlExport(effectiveExportFormat);
	}

	function handleMainKeydown(e: KeyboardEvent) {
		if (
			(e.metaKey || e.ctrlKey) &&
			e.key === 'Enter' &&
			!store.modal &&
			!store.exportProgressModalOpen &&
			!store.exportSettingsModalOpen &&
			!savePromptOpen
		) {
			e.preventDefault();
			void store.runExportPreview();
		}
	}
</script>

<svelte:window onkeydown={handleMainKeydown} />

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2 px-2 pb-2 {store.sidebarCollapsed.export
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Left Sidebar: Saved Export Queries & Multi-Query XLSX Bundle -->
	<Sidebar
		collapsed={store.sidebarCollapsed.export}
		onToggleCollapse={() => store.toggleSidebar('export')}
		expandLabel="Expand saved queries"
		collapseLabel="Collapse sidebar"
		bind:search={queryFilter}
		searchPlaceholder="Search queries…"
		searchAriaLabel="Search queries"
		showSearch={Boolean(activeWorkspace)}
		class="pb-1"
	>
		{#snippet titleSlot()}
			{#if activeWorkspace}
				<div class="flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-1 text-xs font-semibold text-ink-muted">
					<span class="flex-1">Queries</span>
					<Button
						variant="ghost"
						iconOnly
						aria-label="New quick query"
						tooltip="New quick query"
						onclick={() => store.startScratchExportQuery(true)}
					>
						<PhIcon name="plus" />
					</Button>
					<Button
						variant="ghost"
						iconOnly
						aria-label="Collapse sidebar"
						tooltip="Collapse sidebar"
						onclick={() => store.toggleSidebar('export')}
					>
						<PhIcon name="sidebar-simple" />
					</Button>
				</div>
			{/if}
		{/snippet}

		{#if activeWorkspace}
			<div class="px-0.5">
				{#if !queryFilter.trim() || 'quick query'.includes(queryFilter.trim().toLowerCase())}
					<SidebarItem
						active={isScratch}
						class="px-1.5"
						onclick={() => store.startScratchExportQuery(false)}
					>
						{#snippet leading()}
							<span class="grid h-6 w-6 shrink-0 place-items-center text-ink-muted">
								<PhIcon name="note-pencil" size={14} />
							</span>
						{/snippet}
						<div class="truncate text-ink">Quick Query</div>
					</SidebarItem>
				{/if}

				{#if filteredQueries.length === 0 && queryFilter.trim()}
					<EmptyState compact description="No matching queries." />
				{:else}
					{#each filteredQueries as eq (eq.id)}
						{@const isActive = !isScratch && activeQuery?.id === eq.id}
						{@const isQueued = store.isExportQueued(eq.id)}
						<div
							class="row-reveal flex min-h-8 items-center gap-1.5 rounded-r1 px-1.5 py-1 transition-colors duration-100 ease-ui {isActive
								? 'bg-sel font-medium'
								: 'hover:bg-hover'}"
						>
							<button
								type="button"
								class="relative grid h-6 w-6 shrink-0 place-items-center rounded transition-[opacity,color,transform] duration-150 ease-ui active:scale-[0.98] after:absolute after:-inset-1.5 {isQueued
									? 'text-acc opacity-100'
									: 'text-ink-muted opacity-40 hover:text-ink hover:opacity-100'}"
								aria-label={isQueued
									? `Remove ${eq.name} from XLSX workbook`
									: `Include ${eq.name} in multi-query XLSX`}
								aria-pressed={isQueued}
								data-tip={isQueued
									? 'Remove from multi-query XLSX'
									: 'Include in multi-query XLSX workbook'}
								onclick={() => store.toggleExportBundleItem(eq)}
							>
								<PhIcon name="square" activeName="check-square" active={isQueued} size={15} />
							</button>

							<button
								type="button"
								class="min-w-0 flex-1 border-0 bg-transparent p-0 text-left"
								onclick={() => store.selectExportQuery(eq.id)}
							>
								<div class="truncate text-ink">{eq.name}</div>
							</button>

							<Button
								variant="ghost"
								size="xs"
								iconOnly
								class="row-action shrink-0 text-ink-muted"
								aria-label="Duplicate {eq.name}"
								tooltip="Duplicate query"
								onclick={() => void store.duplicateExportQuery(eq.id)}
							>
								<PhIcon name="copy" size={13} />
							</Button>
						</div>
					{/each}
				{/if}
			</div>
		{:else}
			<div class="px-2.5 py-4 text-xs text-ink-muted">
				<p class="m-0 mb-2">No database workspaces yet.</p>
				<Button onclick={() => store.createExportWorkspace()}>
					<PhIcon name="plus" size={14} />
					<span>New database workspace</span>
				</Button>
			</div>
		{/if}

		{#snippet footer()}
			{#if activeWorkspace && store.exportBundle.length > 0}
				<div class="flex h-1/4 min-h-32 shrink-0 flex-col overflow-hidden shadow-inset-top">
					<div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
						<span class="font-semibold text-ink-muted tabular-nums">
							XLSX Workbook ({store.exportBundle.length})
						</span>
						<Button
							variant="ghost"
							size="xs"
							class="!px-1.5 text-ink-muted"
							onclick={() => store.clearExportBundle()}
						>
							Clear
						</Button>
					</div>
					<div class="min-h-0 flex-1 space-y-1.5 overflow-auto px-2 pb-2">
						{#each store.exportBundle as item (item.queryId)}
							{@const qItem = store.data.exportQueries.find((x) => x.id === item.queryId)}
							{#if qItem}
								<div class="rounded-r1 bg-sheet p-1.5 shadow-elev-s">
									<div class="mb-1 flex items-center justify-between gap-1 text-xs">
										<span class="truncate font-medium text-ink">{qItem.name}</span>
										<button
											type="button"
											class="relative grid h-5 w-5 shrink-0 place-items-center rounded text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.98] after:absolute after:-inset-1.5"
											aria-label="Remove {qItem.name}"
											onclick={() => store.toggleExportBundleItem(qItem)}
										>
											<PhIcon name="x" size={12} />
										</button>
									</div>
									<Input
										size="sm"
										aria-label="Sheet name for {qItem.name}"
										placeholder="Assigned sheet name"
										value={item.sheetName}
										oninput={(e: Event) =>
											store.updateExportBundleSheetName(
												item.queryId,
												(e.currentTarget as HTMLInputElement).value
											)}
									/>
								</div>
							{/if}
						{/each}
					</div>
				</div>
			{/if}
		{/snippet}
	</Sidebar>

	<!-- Top-Bottom Database Query Workspace -->
	{#if activeQuery}
		<div class="flex min-h-0 min-w-0 flex-col gap-2">
			<!-- Top Pane: Top Bar + Full-Bleed Query Editor Left / Flat Arguments Right Sidebar (if any) -->
			<Sheet minHeight={false} class="flex-none">
				<!-- Top Bar: Connection & Play on Left, Export Format / Export / Settings / Delete on Right -->
				<Toolbar borderBottom>
					<div class="flex items-center gap-1.5">
						<Select
							searchable
							searchPlaceholder="Search connections…"
							placeholder="Select DB…"
							class="w-52 text-xs"
							aria-label="Database connection"
							options={dbConnectionOptions}
							value={activeQuery.connectionId}
							onChange={(val) => {
								activeQuery.connectionId = val;
								void store.persistExportQuery(activeQuery);
							}}
						/>

						{#if activeQuery.connectionId && exportTargetDb}
							<Button
								size="sm"
								variant="ghost"
								iconOnly
								disabled={exportIntrospecting}
								aria-label="Introspect schema for SQL autocomplete"
								tooltip={exportCachedEntry
									? `Schema cached (${Object.keys(exportCachedEntry.tables).length} tables). Click to refresh autocomplete.`
									: `Introspect ${exportTargetDb} for SQL autocomplete`}
								onclick={() =>
									void store.dbExplorer.introspectDatabaseCatalog(
										activeQuery.connectionId,
										exportTargetDb,
										true
									)}
							>
								<PhIcon
									name="arrows-clockwise"
									size={14}
									class={exportIntrospecting
										? 'animate-spin text-acc'
										: exportCachedEntry
											? 'text-method-get'
											: 'text-ink-muted'}
								/>
							</Button>
						{/if}

						<Button
							iconOnly
							aria-label="Run preview"
							tooltip="Run SQL preview"
							disabled={store.exportPreviewLoading}
							onclick={() => void store.runExportPreview()}
						>
							<PhIcon
								name={store.exportPreviewLoading ? 'arrows-clockwise' : 'play'}
								size={14}
								class={store.exportPreviewLoading ? 'animate-spin' : ''}
							/>
						</Button>
					</div>

					<div class="flex flex-wrap items-center gap-1.5">
						<Select
							class="w-24 text-xs font-medium"
							aria-label="Export format"
							disabled={store.exportBundle.length > 1}
							tooltip={store.exportBundle.length > 1
								? 'Multi-query selection exports as XLSX'
								: 'Export format'}
							options={exportFormatOptions}
							value={effectiveExportFormat}
							onChange={(val) => {
								activeQuery.format = val as ExportFormat;
								void store.persistExportQuery(activeQuery);
							}}
						/>

						<Button
							variant="primary"
							class="text-xs"
							disabled={store.exportRunning}
							onclick={handleExportClick}
						>
							<PhIcon name={exportFormatIcon(effectiveExportFormat)} size={14} />
							<span>
								{store.exportRunning
									? 'Exporting…'
									: store.exportBundle.length > 1
										? `Export (${store.exportBundle.length})`
										: 'Export'}
							</span>
						</Button>

						<Button
							variant="ghost"
							iconOnly
							aria-label="Export settings"
							tooltip="Export options & column widths"
							onclick={() => store.openExportSettings()}
						>
							<PhIcon name="sliders-horizontal" size={15} />
						</Button>

						{#if isScratch}
							<Button
								variant="ghost"
								iconOnly
								aria-label="Save query"
								tooltip="Save query to workspace"
								disabled={!activeQuery.sql.trim()}
								onclick={openSavePrompt}
							>
								<PhIcon name="floppy-disk" size={15} />
							</Button>
						{:else}
							<Button
								variant="ghost"
								iconOnly
								danger
								aria-label="Delete saved query"
								tooltip="Delete query"
								onclick={() => void store.deleteExportQuery(activeQuery.id)}
							>
								<PhIcon name="trash" size={15} />
							</Button>
						{/if}
					</div>
				</Toolbar>

				<!-- Top Pane Split Body: Full-Size SQL Editor Left + Scrollable Single-Line Arguments Right (if any) -->
				<div class="flex min-h-0 flex-col md:h-56 md:flex-row">
					<div class="flex min-h-0 min-w-0 flex-1 flex-col">
						<CodeMirror
							bind:view={sqlEditorView}
							language="text"
							extensions={sqlExtensions}
							surface="transparent"
							class="min-h-32 flex-1"
							ariaLabel="Export SQL query"
							placeholder="SELECT …"
							value={activeQuery.sql}
							onChange={(val) => {
								activeQuery.sql = val;
								persistActive();
							}}
							onModEnter={() => void store.runExportPreview()}
						/>

						{#if !store.exportSheetTipDismissed || activeQuery.params.length === 0}
							<div class="flex flex-wrap items-center justify-between gap-2 px-3.5 pb-2 pt-0.5 text-xs text-ink-muted">
								<div class="flex items-center gap-1.5">
									{#if !store.exportSheetTipDismissed}
										<span>
											Column <code class="font-mono text-ink">{activeQuery.sheetField?.trim() || 'sheet'}</code> will be used as sheet name.
										</span>
										<Button
											variant="ghost"
											size="xs"
											iconOnly
											class="!h-5 !w-5 shrink-0 text-ink-muted"
											aria-label="Dismiss sheet column note"
											tooltip="Don't show again"
											onclick={() => store.dismissExportSheetTip()}
										>
											<PhIcon name="x" size={12} />
										</Button>
									{/if}
								</div>

								{#if activeQuery.params.length === 0}
									<div class="flex items-center gap-1">
										{#if addArgOpen}
											<Input
												size="xs"
												mono
												class="w-32"
												placeholder="arg_name"
												aria-label="New argument name"
												bind:value={newArgName}
												onkeydown={(e: KeyboardEvent) => {
													if (e.key === 'Enter') {
														e.preventDefault();
														addArgument();
													} else if (e.key === 'Escape') {
														addArgOpen = false;
													}
												}}
											/>
											<Button size="xs" onclick={addArgument}>Add</Button>
											<Button
												variant="ghost"
												size="xs"
												iconOnly
												aria-label="Cancel adding argument"
												onclick={() => (addArgOpen = false)}
											>
												<PhIcon name="x" size={12} />
											</Button>
										{:else}
											<Button
												variant="ghost"
												size="xs"
												class="text-ink-muted"
												tooltip="Scan SQL for :parameter placeholders"
												onclick={detectParamsFromSql}
											>
												<PhIcon name="magic-wand" size={12} />
												<span>Detect :args</span>
											</Button>
											<Button
												variant="ghost"
												size="xs"
												class="text-ink-muted"
												onclick={() => (addArgOpen = true)}
											>
												<PhIcon name="plus" size={12} />
												<span>Add arg</span>
											</Button>
										{/if}
									</div>
								{/if}
							</div>
						{/if}
					</div>

					<!-- Arguments Scrollable Right Sidebar (single-line rows, rendered when arguments exist) -->
					{#if activeQuery.params.length > 0}
						<aside
							class="flex max-h-56 min-h-0 w-full shrink-0 flex-col shadow-inset-top md:h-full md:max-h-none md:w-80 lg:w-96 md:border-l md:border-line md:shadow-none"
							aria-label="Query arguments"
						>
							<div class="flex shrink-0 items-center justify-between gap-1 px-3 py-1.5 shadow-inset-line">
								<span class="text-xs font-semibold text-ink-muted tabular-nums">
									Arguments ({activeQuery.params.length})
								</span>
								<div class="flex items-center gap-0.5">
									<Button
										variant="ghost"
										size="xs"
										class="!px-1.5 text-ink-muted"
										tooltip="Scan SQL for :parameter placeholders"
										onclick={detectParamsFromSql}
									>
										<PhIcon name="magic-wand" size={12} />
										<span>Detect</span>
									</Button>
									<Button
										variant="ghost"
										size="xs"
										iconOnly
										class="text-ink-muted"
										aria-label="Add argument"
										tooltip="Add argument"
										onclick={() => (addArgOpen = !addArgOpen)}
									>
										<PhIcon name={addArgOpen ? 'x' : 'plus'} size={12} />
									</Button>
								</div>
							</div>

							{#if addArgOpen}
								<div class="flex shrink-0 items-center gap-1 px-3 py-1.5 shadow-inset-line">
									<Input
										size="sm"
										mono
										class="min-w-0 flex-1"
										placeholder="arg_name"
										aria-label="New argument name"
										bind:value={newArgName}
										onkeydown={(e: KeyboardEvent) => {
											if (e.key === 'Enter') {
												e.preventDefault();
												addArgument();
											}
										}}
									/>
									<Button size="sm" onclick={addArgument}>Add</Button>
								</div>
							{/if}

							<div
								class="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-2.5"
								onscroll={() => (openTypeMenuParam = null)}
							>
								{#each activeQuery.params as param, pi (param.name)}
									{@const tMeta = paramTypeMeta(param.type)}
									<div class="flex items-center gap-1.5 py-1.5">
										<Button
											variant="ghost"
											size="sm"
											iconOnly
											data-arg-type-trigger
											class="shrink-0 text-ink-muted"
											aria-haspopup="listbox"
											aria-expanded={openTypeMenuParam === param.name}
											aria-label="Argument type for {param.name}: {tMeta.label}"
											tooltip="Type: {tMeta.label}"
											onclick={(e) => toggleParamTypeMenu(param.name, e.currentTarget as HTMLElement)}
										>
											<PhIcon name={tMeta.icon} size={14} />
										</Button>

										<span
											class="w-24 shrink-0 truncate font-mono text-xs text-ink"
											data-tip=":{param.name}"
										>
											:{param.name}
										</span>

										<Input
											type={param.type === 'date' ? 'date' : param.type === 'number' ? 'number' : 'text'}
											size="sm"
											mono
											class="min-w-0 flex-1 tabular-nums"
											placeholder={param.defaultValue || 'Value…'}
											aria-label="Extract value for {param.name}"
											value={store.getExportParamValue(activeQuery, param.name)}
											oninput={(e: Event) => {
												const val = (e.currentTarget as HTMLInputElement).value;
												store.setExportParamValue(activeQuery.id, param.name, val);
												param.defaultValue = val;
												persistActive();
											}}
										/>

										<Button
											variant="ghost"
											size="sm"
											iconOnly
											class="shrink-0 text-ink-muted hover:text-danger"
											aria-label="Remove argument {param.name}"
											tooltip="Remove argument"
											onclick={() => removeArgument(pi)}
										>
											<PhIcon name="x" size={12} />
										</Button>
									</div>
								{/each}
							</div>
						</aside>
					{/if}
				</div>
			</Sheet>

			<!-- Bottom Pane: Sheet Preview & SQL Preview with DataGrip Pagination & Status Bar -->
			<SqlExportPreviewPane
				preview={store.exportPreview}
				loading={store.exportPreviewLoading}
				paginate={store.exportPreviewPaginate}
				page={store.exportPreviewPage}
				pageSize={store.exportPreviewPageSize}
				onRunPreview={() => void store.runExportPreview()}
				onPageChange={(p) => store.setExportPreviewPage(p)}
				onPageSizeChange={(s) => store.setExportPreviewPageSize(s)}
				onTogglePaginate={(v) => store.setExportPreviewPaginate(v)}
			/>
		</div>
	{:else}
		<Sheet>
			<EmptyState description="Write a SQL query to run results and export directly, or save reusable queries.">
				<Button variant="primary" onclick={() => store.startScratchExportQuery(true)}>
					<PhIcon name="play" size={15} class="translate-x-[0.5px]" />
					<span>Start Quick Query</span>
				</Button>
			</EmptyState>
		</Sheet>
	{/if}
</main>

{#if store.exportSettingsModalOpen && activeQuery}
	<SqlExportSettingsModal
		{store}
		query={activeQuery}
		promptZipExport={store.exportSettingsPromptExport}
		onClose={() => store.closeExportSettings()}
		onExportZip={() => {
			store.closeExportSettings();
			void store.runSqlExport('zip');
		}}
	/>
{/if}

<PopoverMenu
	open={typeMenuOpen}
	position={typeMenuPos}
	widthClass="min-w-32"
	role="listbox"
	ariaLabel="Argument type"
	triggerAttr="data-arg-type-trigger"
>
	{#if openTypeMenuParam && activeQuery}
		{@const targetParam = activeQuery.params.find((p) => p.name === openTypeMenuParam)}
		{#if targetParam}
			{#each paramTypeOptions as opt (opt.value)}
				{@const isSelected = targetParam.type === opt.value}
				<button
					type="button"
					role="option"
					aria-selected={isSelected}
					class="flex h-8 w-full items-center gap-2 rounded-r1 px-2.5 text-left text-xs transition-colors duration-100 ease-ui {isSelected
						? 'bg-sel font-medium text-ink'
						: 'text-ink-muted hover:bg-hover hover:text-ink'}"
					onclick={() => {
						targetParam.type = opt.value;
						openTypeMenuParam = null;
						void store.persistExportQuery(activeQuery);
					}}
				>
					<PhIcon name={opt.icon} size={14} class="shrink-0" />
					<span class="flex-1">{opt.label}</span>
					{#if isSelected}
						<PhIcon name="check" size={13} class="shrink-0 text-acc" />
					{/if}
				</button>
			{/each}
		{/if}
	{/if}
</PopoverMenu>

<PromptModal
	open={savePromptOpen && Boolean(activeQuery)}
	title="Save Query"
	label="Query name"
	placeholder="e.g. Monthly Revenue"
	bind:value={saveQueryName}
	onCancel={() => (savePromptOpen = false)}
	onConfirm={(name) => void confirmSaveQuery(name)}
/>
