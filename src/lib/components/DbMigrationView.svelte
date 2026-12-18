<script lang="ts">
	import type { EditorView } from 'codemirror';
	import {
		buildSqlSchemaCatalog,
		createSqlIntelligenceExtension,
		engineToSqlDialect,
		setSqlSchemaEffect,
		type SqlTableMeta
	} from '$lib/codemirror/sql';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		DbConnection,
		DbDataMigrationMode,
		DbSchemaDiffCategory,
		DbSchemaDiffKind
	} from '$lib/types/workspace';
	import { highlightLines } from '$lib/utils/code-diff';
	import PhIcon from './PhIcon.svelte';
	import WorkspaceSidebarHeader from './WorkspaceSidebarHeader.svelte';
	import {
		Button,
		Checkbox,
		CodeMirror,
		CodeViewer,
		CollapsibleDrawer,
		EmptyState,
		Field,
		Input,
		SegmentedControl,
		Select,
		Sheet,
		Sidebar,
		StatItem,
		StatusNotice,
		Tabs,
		ToggleChip,
		Toolbar,
		type SegmentedItem,
		type SelectOption,
		type TabItem
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	type DiffFilter = 'all' | 'changes' | 'column' | 'index_pk' | 'constraint';

	let diffFilter = $state<DiffFilter>('all');
	let sqlPanelOpen = $state<boolean>(false);
	let dataPaneTab = $state<'preview' | 'result'>('preview');
	let copiedSql = $state<boolean>(false);

	let dbConnections = $derived(store.workspaceDbConnections);

	let sourceConn = $derived(store.dbConnections.find((c) => c.id === store.migSourceConnId));
	let targetConn = $derived(store.dbConnections.find((c) => c.id === store.migTargetConnId));
	let isMysqlUpsert = $derived(targetConn?.engine === 'mysql' && store.migDataMode === 'upsert');

	let whereEditorView = $state<EditorView | null>(null);
	let migSqlDialect = $derived(engineToSqlDialect(sourceConn?.engine));
	let migSqlExtensions = $derived(
		createSqlIntelligenceExtension({ dialect: migSqlDialect, databases: {} })
	);
	let migSqlCatalog = $derived.by(() => {
		const extraTables: Record<string, SqlTableMeta> = {};
		const srcCols = store.migComparison?.sourceTable?.columns;
		if (store.migSourceTable && srcCols && srcCols.length > 0) {
			extraTables[store.migSourceTable] = {
				columns: srcCols.map((c) => ({
					name: c.name,
					type: c.dataType || '',
					nullable: c.nullable,
					isPrimaryKey: c.isPrimaryKey,
					hasDefault: Boolean(c.defaultValue !== null && c.defaultValue !== undefined)
				}))
			};
		}
		return buildSqlSchemaCatalog({
			explorer: store.dbExplorer,
			connectionId: store.migSourceConnId,
			defaultDatabase: store.migSourceDb,
			fallbackConnection: sourceConn,
			extraTables
		});
	});

	$effect(() => {
		const view = whereEditorView;
		const catalog = migSqlCatalog;
		if (!view) return;
		view.dispatch({ effects: setSqlSchemaEffect.of(catalog) });
	});

	let filteredDiffs = $derived.by(() => {
		const diffs = store.migComparison?.diffs ?? [];
		if (diffFilter === 'all') return diffs;
		if (diffFilter === 'changes') return diffs.filter((d) => d.kind !== 'matched');
		if (diffFilter === 'column') return diffs.filter((d) => d.category === 'column');
		if (diffFilter === 'index_pk') {
			return diffs.filter((d) => d.category === 'index' || d.category === 'primary_key');
		}
		return diffs.filter((d) => d.category === 'constraint');
	});

	let selectedDiffCount = $derived(
		(store.migComparison?.diffs ?? []).filter((d) => d.selected && d.kind !== 'matched').length
	);

	let changeCount = $derived(
		(store.migComparison?.summary.added ?? 0) +
			(store.migComparison?.summary.modified ?? 0) +
			(store.migComparison?.summary.removed ?? 0)
	);

	let sqlLines = $derived.by(() => {
		const sql = store.migComparison?.sqlScript;
		return sql ? highlightLines(sql, 'sql') : [];
	});

	let dbConnectionOptions = $derived.by<SelectOption[]>(() => {
		const list = [...dbConnections];
		for (const selId of [store.migSourceConnId, store.migTargetConnId]) {
			if (selId && !list.some((c) => c.id === selId)) {
				const existing = store.dbConnections.find((c) => c.id === selId);
				if (existing) list.unshift(existing);
			}
		}
		return [
			{ value: '', label: '— Connection —' },
			...list.map((conn) => ({
				value: conn.id,
				label: conn.name,
				meta: conn.engine,
				keywords: `${conn.name} ${conn.engine}`
			}))
		];
	});

	let sourceDbOptions = $derived<SelectOption[]>([
		{ value: '', label: '— Database —' },
		...store.migSourceDatabases.map((dbName) => ({ value: dbName, label: dbName }))
	]);

	let sourceTableOptions = $derived<SelectOption[]>([
		{ value: '', label: '— Table —' },
		...store.migSourceTables.map((tbl) => ({
			value: tbl.name,
			label: tbl.name,
			mono: true
		}))
	]);

	let targetDbOptions = $derived<SelectOption[]>([
		{ value: '', label: '— Database —' },
		...store.migTargetDatabases.map((dbName) => ({ value: dbName, label: dbName }))
	]);

	let targetTableOptions = $derived<SelectOption[]>([
		{ value: '', label: '— Table —' },
		...store.migTargetTables.map((tbl) => ({
			value: tbl.name,
			label: tbl.name,
			mono: true
		}))
	]);

	let canCompare = $derived(
		Boolean(
			store.migSourceConnId &&
				store.migTargetConnId &&
				store.migSourceTable &&
				store.migTargetTable
		)
	);

	function kindDotClass(kind: DbSchemaDiffKind): string {
		if (kind === 'added') return 'bg-method-get';
		if (kind === 'modified') return 'bg-method-put';
		if (kind === 'removed') return 'bg-danger';
		return 'bg-ink-muted';
	}

	function kindLabel(kind: DbSchemaDiffKind): string {
		if (kind === 'added') return 'Added';
		if (kind === 'modified') return 'Modified';
		if (kind === 'removed') return 'Removed';
		return 'Match';
	}

	function categoryLabel(cat: DbSchemaDiffCategory): string {
		if (cat === 'primary_key') return 'pk';
		if (cat === 'index') return 'idx';
		if (cat === 'constraint') return 'const';
		return 'col';
	}

	function toggleDataColumn(col: string) {
		if (store.migDataColumns.includes(col)) {
			store.migDataColumns = store.migDataColumns.filter((c) => c !== col);
		} else {
			store.migDataColumns = [...store.migDataColumns, col];
		}
	}

	function toggleKeyColumn(col: string) {
		if (store.migKeyColumns.includes(col)) {
			store.migKeyColumns = store.migKeyColumns.filter((c) => c !== col);
		} else {
			store.migKeyColumns = [...store.migKeyColumns, col];
		}
	}

	function toggleConflictUpdateColumn(col: string) {
		if (store.migUpdateOnConflictCols.includes(col)) {
			store.migUpdateOnConflictCols = store.migUpdateOnConflictCols.filter((c) => c !== col);
		} else {
			store.migUpdateOnConflictCols = [...store.migUpdateOnConflictCols, col];
		}
	}

	async function copySqlScript() {
		const sql = store.migComparison?.sqlScript;
		if (!sql) return;
		try {
			await navigator.clipboard.writeText(sql);
			copiedSql = true;
			setTimeout(() => {
				copiedSql = false;
			}, 1600);
		} catch {
			// clipboard unavailable
		}
	}

	async function handleRunDataMigration() {
		dataPaneTab = 'result';
		await store.runDataMigration();
	}

	const availableColumns = $derived(
		store.migComparison?.sourceTable.columns.map((c) => c.name) ?? []
	);

	const sections: SegmentedItem[] = [
		{ id: 'schema', label: 'Schema' },
		{ id: 'data', label: 'Data' }
	];

	let diffTabItems = $derived<TabItem[]>([
		{ id: 'all', label: 'All', count: store.migComparison?.diffs.length ?? 0 },
		{ id: 'changes', label: 'Changes', count: changeCount },
		{ id: 'column', label: 'Columns' },
		{ id: 'index_pk', label: 'PK & Indexes' },
		{ id: 'constraint', label: 'Constraints' }
	]);

	let dataPaneTabItems = $derived<TabItem[]>([
		{
			id: 'preview',
			label: 'Preview',
			badge: store.migDataPreview ? `${store.migDataPreview.rows.length} sample` : undefined
		},
		{ id: 'result', label: 'Result' }
	]);

	const transferModes: SegmentedItem[] = [
		{ id: 'insert', label: 'Insert' },
		{ id: 'update', label: 'Update' },
		{ id: 'upsert', label: 'Upsert' }
	];

	const th =
		'sticky top-0 z-10 whitespace-nowrap border-b border-line bg-table-header px-3 py-2 text-left text-[12px] font-medium text-ink-muted';
	const td = 'border-b border-line-subtle px-3 py-2';
</script>

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 transition-[grid-template-columns] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none {store.sidebarCollapsed.migration
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Left Sidebar: Workspace Switcher + Source & Target Pickers -->
	<Sidebar
		collapsed={store.sidebarCollapsed.migration}
		onToggleCollapse={() => store.toggleSidebar('migration')}
		expandLabel="Expand migration sidebar"
		collapseLabel="Collapse sidebar"
		title="Source & Target"
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} />
		{/snippet}

		<div class="flex flex-col gap-3 p-1">
			{#if dbConnections.length === 0}
				<StatusNotice tone="warning" compact>
					<div class="flex flex-col gap-2">
						<span>No database connections configured.</span>
						<Button
							size="xs"
							onclick={() => {
								store.settingsSection = 'connections';
								store.modal = 'settings';
							}}
						>
							<PhIcon name="sliders-horizontal" size={13} />
							<span>Configure connections</span>
						</Button>
					</div>
				</StatusNotice>
			{/if}

			<!-- Source -->
			<div class="flex flex-col gap-2">
				<div class="flex items-center justify-between px-0.5">
					<span class="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
						Source
					</span>
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						disabled={!store.migSourceConnId}
						aria-label="Refresh source catalog"
						tooltip="Refresh source databases, tables & cached schemas"
						onclick={() => store.loadMigrationMetadata('source', true)}
					>
						<PhIcon name="arrows-clockwise" size={13} />
					</Button>
				</div>

				<Select
					size="sm"
					searchable
					searchPlaceholder="Search connections…"
					placeholder="— Connection —"
					aria-label="Source database connection"
					class="w-full bg-field font-medium"
					disabled={dbConnections.length === 0}
					options={dbConnectionOptions}
					value={store.migSourceConnId}
					onChange={(val) => {
						store.migSourceConnId = val;
						void store.loadMigrationMetadata('source');
					}}
				/>

				<Select
					size="sm"
					searchable
					searchPlaceholder="Search databases…"
					placeholder="— Database —"
					aria-label="Source database"
					class="w-full bg-field"
					disabled={!store.migSourceConnId || store.migSourceDatabases.length === 0}
					options={sourceDbOptions}
					value={store.migSourceDb}
					onChange={(val) => {
						store.migSourceDb = val;
						void store.loadMigrationTables('source');
					}}
				/>

				<Select
					size="sm"
					mono
					searchable
					searchPlaceholder="Search tables…"
					placeholder="— Table —"
					aria-label="Source table"
					class="w-full bg-field font-medium"
					disabled={!store.migSourceConnId || !store.migSourceDb || store.migSourceTables.length === 0}
					options={sourceTableOptions}
					value={store.migSourceTable}
					onChange={(val) => {
						store.migSourceTable = val;
						store.migComparison = null;
						store.migApplyResult = null;
						store.migDataPreview = null;
						store.migDataResult = null;
						if (val && store.migTargetTable) {
							void store.compareMigrationSchemas();
						}
					}}
				/>
			</div>

			<!-- Swap divider -->
			<div class="flex items-center gap-2 py-0.5">
				<div class="h-px flex-1 bg-line"></div>
				<Button
					variant="ghost"
					size="xs"
					aria-label="Swap source and target"
					tooltip="Swap source and target"
					onclick={() => store.swapMigrationSides()}
				>
					<PhIcon name="arrows-down-up" size={13} />
					<span>Swap</span>
				</Button>
				<div class="h-px flex-1 bg-line"></div>
			</div>

			<!-- Target -->
			<div class="flex flex-col gap-2">
				<div class="flex items-center justify-between px-0.5">
					<span class="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
						Target
					</span>
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						disabled={!store.migTargetConnId}
						aria-label="Refresh target catalog"
						tooltip="Refresh target databases, tables & cached schemas"
						onclick={() => store.loadMigrationMetadata('target', true)}
					>
						<PhIcon name="arrows-clockwise" size={13} />
					</Button>
				</div>

				<Select
					size="sm"
					searchable
					searchPlaceholder="Search connections…"
					placeholder="— Connection —"
					aria-label="Target database connection"
					class="w-full bg-field font-medium"
					disabled={dbConnections.length === 0}
					options={dbConnectionOptions}
					value={store.migTargetConnId}
					onChange={(val) => {
						store.migTargetConnId = val;
						void store.loadMigrationMetadata('target');
					}}
				/>

				<Select
					size="sm"
					searchable
					searchPlaceholder="Search databases…"
					placeholder="— Database —"
					aria-label="Target database"
					class="w-full bg-field"
					disabled={!store.migTargetConnId || store.migTargetDatabases.length === 0}
					options={targetDbOptions}
					value={store.migTargetDb}
					onChange={(val) => {
						store.migTargetDb = val;
						void store.loadMigrationTables('target');
					}}
				/>

				<Select
					size="sm"
					mono
					searchable
					searchPlaceholder="Search tables…"
					placeholder="— Table —"
					aria-label="Target table"
					class="w-full bg-field font-medium"
					disabled={!store.migTargetConnId || !store.migTargetDb || store.migTargetTables.length === 0}
					options={targetTableOptions}
					value={store.migTargetTable}
					onChange={(val) => {
						store.migTargetTable = val;
						store.migComparison = null;
						store.migApplyResult = null;
						store.migDataResult = null;
						if (val && store.migSourceTable) {
							void store.compareMigrationSchemas();
						}
					}}
				/>
			</div>
		</div>
	</Sidebar>

	<!-- Right Main Sheet: Normal-sized Toolbar + Schema Diff / Data Migration -->
	<Sheet minHeight={false} class="flex-1">
		<Toolbar borderBottom class="min-h-12 flex-wrap gap-2">
			<SegmentedControl
				items={sections}
				bind:value={store.migSection}
				ariaLabel="Migration sections"
			/>

			<div class="ml-auto flex flex-wrap items-center gap-2">
				{#if store.migSection === 'schema'}
					<Button
						variant="accent"
						disabled={store.migComparing || !canCompare}
						onclick={() => store.compareMigrationSchemas()}
					>
						<PhIcon name="arrows-clockwise" size={15} class={store.migComparing ? 'animate-spin' : ''} />
						<span>{store.migComparing ? 'Comparing…' : 'Compare'}</span>
					</Button>
				{:else}
					<Button
						variant="ghost"
						disabled={store.migDataPreviewLoading || !store.migSourceConnId || !store.migSourceTable}
						onclick={() => {
							dataPaneTab = 'preview';
							void store.previewMigrationData();
						}}
					>
						<PhIcon name="eye" size={15} />
						<span>{store.migDataPreviewLoading ? 'Loading…' : 'Preview rows'}</span>
					</Button>
					<Button
						variant="primary"
						disabled={store.migDataRunning || !canCompare || store.migDataColumns.length === 0}
						onclick={() => handleRunDataMigration()}
					>
						<PhIcon name="play" size={15} class="translate-x-[0.5px]" />
						<span>{store.migDataRunning ? 'Migrating…' : 'Run migration'}</span>
					</Button>
				{/if}
			</div>
		</Toolbar>

		{#if store.migError}
			<div class="px-3 pt-2">
				<StatusNotice tone="error" compact>{store.migError}</StatusNotice>
			</div>
		{/if}

		<!-- Body -->
		{#if store.migSection === 'schema'}
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				<!-- Top: schema diff comparison -->
				<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
					<Tabs
						items={diffTabItems}
						bind:value={diffFilter}
						variant="underline"
						size="sm"
						ariaLabel="Diff filter"
						class="px-3 pt-1"
					>
						{#snippet right()}
							<div class="flex items-center gap-1 pb-1">
								<Button variant="ghost" size="xs" onclick={() => store.setAllMigrationDiffs(true)}>
									Select safe
								</Button>
								<Button variant="ghost" size="xs" onclick={() => store.setAllMigrationDiffs(false)}>
									Clear
								</Button>
							</div>
						{/snippet}
					</Tabs>

					<div class="min-h-0 flex-1 overflow-auto">
						{#if !store.migComparison}
							<EmptyState
								compact
								description="Compare the source and target tables to see differences."
								class="h-full"
							/>
						{:else}
							<table class="w-full border-separate border-spacing-0 text-xs">
								<thead>
									<tr>
										<th scope="col" class="{th} w-9"><span class="sr-only">Apply</span></th>
										<th scope="col" class={th}>Object</th>
										<th scope="col" class={th}>Status</th>
										<th scope="col" class={th}>Source</th>
										<th scope="col" class={th}>Target</th>
									</tr>
								</thead>
								<tbody class="[&>tr:last-child>td]:border-b-0">
									{#each filteredDiffs as diff (diff.id)}
										<tr class="align-top transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
											<td class={td}>
												{#if diff.kind !== 'matched'}
													<Checkbox
														checked={diff.selected}
														aria-label="Include {diff.name} in migration"
														class="mt-px"
														onchange={() => store.toggleMigrationDiff(diff.id)}
													/>
												{:else}
													<span class="inline-block pl-0.5 text-ink-muted">
														<PhIcon name="check" size={12} />
													</span>
												{/if}
											</td>
											<td class={td}>
												<div class="flex items-baseline gap-2">
													<span class="w-8 shrink-0 font-mono text-ink-muted">{categoryLabel(diff.category)}</span>
													<span class="font-mono font-medium text-ink">{diff.name}</span>
												</div>
												{#each diff.kind !== 'matched' ? diff.changeSummary : [] as note, idx (`${diff.id}-note-${idx}`)}
													<div class="pl-10 text-ink-muted">{note}</div>
												{/each}
											</td>
											<td class="{td} whitespace-nowrap">
												<span
													class="inline-flex h-[22px] items-center rounded-[6px] px-2 text-[11.5px] font-medium {diff.kind === 'added'
														? 'bg-acc-soft text-acc'
														: diff.kind === 'modified'
															? 'bg-warn-soft text-warn'
															: diff.kind === 'removed'
																? 'bg-danger-soft text-danger'
																: 'bg-hover text-ink-muted'}"
												>
													{kindLabel(diff.kind)}
												</span>
											</td>
											<td class="{td} break-words font-mono text-code-ui">
												{#if diff.sourceValue}
													<span class="text-ink">{diff.sourceValue}</span>
												{:else}
													<span class="text-ink-muted">—</span>
												{/if}
											</td>
											<td class="{td} break-words font-mono text-code-ui">
												{#if diff.targetValue}
													<span class={diff.kind === 'removed' ? 'text-danger' : 'text-ink-muted'}>
														{diff.targetValue}
													</span>
												{:else}
													<span class="text-ink-muted">—</span>
												{/if}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						{/if}
					</div>

					{#if store.migComparison}
						<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-panel px-3 py-1.5 text-[12px] tabular-nums text-ink-muted">
							<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
								<span class="text-acc">{store.migComparison.summary.added} added</span>
								<span class="text-warn">{store.migComparison.summary.modified} modified</span>
								<span class="text-danger">{store.migComparison.summary.removed} removed</span>
								<span class="text-ink-subtle">{store.migComparison.summary.matched} matched</span>
							</div>
							<span>{selectedDiffCount} selected</span>
						</div>
					{/if}
				</div>

				<!-- Bottom: collapsible Migration SQL drawer -->
				<CollapsibleDrawer
					bind:open={sqlPanelOpen}
					title="Migration SQL"
					icon="code"
					toggleViewLabel={['View SQL', 'Hide SQL']}
				>
					{#snippet headerMeta()}
						<span class="font-mono uppercase text-ink-muted">{targetConn?.engine || 'sql'}</span>
						<span class="font-mono tabular-nums text-ink-muted">
							· {selectedDiffCount} {selectedDiffCount === 1 ? 'change' : 'changes'}
						</span>
						{#if store.migComparison?.warnings.length}
							<span class="inline-flex items-center gap-1 text-method-put tabular-nums">
								<PhIcon name="warning" size={12} />
								{store.migComparison.warnings.length}
							</span>
						{/if}
						{#if store.migApplyResult && !sqlPanelOpen}
							<span class="inline-flex items-center gap-1 text-method-get">
								<PhIcon name="check-circle" size={12} />
								Applied
							</span>
						{/if}
					{/snippet}

					{#snippet headerActions()}
						<Button
							variant="ghost"
							size="sm"
							class="!px-2"
							disabled={!store.migComparison?.sqlScript}
							onclick={() => copySqlScript()}
						>
							<PhIcon name={copiedSql ? 'check' : 'copy'} size={13} />
							<span>{copiedSql ? 'Copied' : 'Copy'}</span>
						</Button>
						<Button
							variant="primary"
							size="sm"
							disabled={store.migApplyingSchema || selectedDiffCount === 0}
							onclick={() => {
								sqlPanelOpen = true;
								void store.applyMigrationSchema();
							}}
						>
							<PhIcon name="play" size={13} class="translate-x-[0.5px]" />
							<span>{store.migApplyingSchema ? 'Applying…' : `Apply (${selectedDiffCount})`}</span>
						</Button>
					{/snippet}

					{#if store.migComparison?.warnings.length}
						<div class="space-y-1 bg-field px-3 py-1.5 text-xs text-ink shadow-inset-line">
							{#each store.migComparison.warnings as warn, idx (`warn-${idx}`)}
								<div class="flex items-start gap-1.5">
									<PhIcon name="warning" size={14} class="mt-px shrink-0 text-method-put" />
									<span>{warn}</span>
								</div>
							{/each}
						</div>
					{/if}

					{#if store.migApplyResult}
						<StatusNotice tone="success" compact class="rounded-none diff-row-add shadow-inset-line">
							<div class="flex items-center justify-between gap-2">
								<span class="font-medium">{store.migApplyResult.message}</span>
								<span class="font-mono tabular-nums text-ink-muted">
									{store.migApplyResult.statementsExecuted} stmts · {store.migApplyResult.durationMs} ms
								</span>
							</div>
						</StatusNotice>
					{/if}

					<CodeViewer
						tokenLines={sqlLines}
						emptyText="The script appears here after a comparison."
					/>
				</CollapsibleDrawer>
			</div>
		{:else}
			<!-- Data migration: top config + bottom wide preview/result -->
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				<div class="flex flex-none flex-col shadow-inset-line">
					<div class="grid max-h-64 grid-cols-1 gap-4 overflow-auto p-3 md:grid-cols-2">
						<div class="space-y-3">
							<div>
								<div class="mb-1.5 flex items-center justify-between">
									<span class="text-xs font-medium text-ink-muted">Columns ({store.migDataColumns.length})</span>
									<div class="flex items-center gap-1">
										<Button
											variant="ghost"
											size="xs"
											onclick={() => (store.migDataColumns = [...availableColumns])}
										>
											Select all
										</Button>
										<Button
											variant="ghost"
											size="xs"
											onclick={() => (store.migDataColumns = [])}
										>
											Clear
										</Button>
									</div>
								</div>
								<div class="flex flex-wrap gap-1">
									{#each availableColumns as col (col)}
										{@const isSel = store.migDataColumns.includes(col)}
										<ToggleChip
											active={isSel}
											icon={isSel ? 'check' : undefined}
											class="font-mono"
											onclick={() => toggleDataColumn(col)}
										>
											{col}
										</ToggleChip>
									{:else}
										<span class="text-xs text-ink-muted">Select source and target tables to load columns.</span>
									{/each}
								</div>
							</div>

							<Field label="Filter (WHERE)" for="mig-where-input">
								<CodeMirror
									id="mig-where-input"
									bind:view={whereEditorView}
									language="text"
									extensions={migSqlExtensions}
									surface="field"
									compact
									lineNumbers={false}
									lineWrapping
									ariaLabel="Filter WHERE clause"
									bind:value={store.migWhereClause}
									placeholder="Optional, e.g. status = 'paid' AND updated_at >= '2026-01-01'"
									class="min-h-14 max-h-28"
								/>
							</Field>
						</div>

						<div class="space-y-3">
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<Field label="Write strategy">
									<SegmentedControl
										items={transferModes}
										value={store.migDataMode}
										size="sm"
										fill
										ariaLabel="Write strategy"
										onChange={(id) => (store.migDataMode = id as DbDataMigrationMode)}
									/>
								</Field>

								<Field label="Batch size" for="mig-batch-size">
									<Input
										id="mig-batch-size"
										type="number"
										min={50}
										max={10000}
										step={50}
										mono
										bind:value={store.migBatchSize}
										class="tabular-nums"
									/>
								</Field>
							</div>

							{#if store.migDataMode === 'update' || store.migDataMode === 'upsert'}
								{#if !isMysqlUpsert}
									<Field label="Key columns">
										<div class="flex flex-wrap gap-1">
											{#each availableColumns as col (col)}
												{@const isKey = store.migKeyColumns.includes(col)}
												<ToggleChip
													active={isKey}
													icon={isKey ? 'check' : undefined}
													class="font-mono"
													onclick={() => toggleKeyColumn(col)}
												>
													{col}
												</ToggleChip>
											{:else}
												<span class="text-xs text-ink-muted">Compare tables to pick key columns.</span>
											{/each}
										</div>
									</Field>
								{/if}

								{#if store.migDataMode === 'upsert'}
									<Field label="Update on conflict">
										<div class="flex flex-wrap gap-1">
											{#each isMysqlUpsert ? availableColumns : availableColumns.filter((c) => !store.migKeyColumns.includes(c)) as col (col)}
												{@const isUpd = store.migUpdateOnConflictCols.includes(col)}
												<ToggleChip
													active={isUpd}
													icon={isUpd ? 'check' : undefined}
													class="font-mono"
													onclick={() => toggleConflictUpdateColumn(col)}
												>
													{col}
												</ToggleChip>
											{/each}
										</div>
									</Field>
								{/if}
							{:else}
								<Checkbox
									bind:checked={store.migTruncateTarget}
									label="Truncate target table first"
									class="pt-1 text-xs text-ink"
								/>
							{/if}
						</div>
					</div>
				</div>

				<!-- Bottom: wide preview / result -->
				<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
					<Tabs
						items={dataPaneTabItems}
						bind:value={dataPaneTab}
						variant="underline"
						size="sm"
						ariaLabel="Data migration panes"
						class="px-3 pt-1"
					>
						{#snippet right()}
							<div class="flex min-w-0 items-center gap-3 pb-1 text-xs text-ink-muted">
								{#if store.migDataPreview?.matchedWhereClause && dataPaneTab === 'preview'}
									<span class="min-w-0 max-w-md truncate font-mono" data-tip={store.migDataPreview.matchedWhereClause}>
										WHERE {store.migDataPreview.matchedWhereClause}
									</span>
								{/if}
								<span class="shrink-0 font-mono text-ink">
									{targetConn?.name || 'Target'}{store.migTargetTable ? `.${store.migTargetTable}` : ''}
								</span>
							</div>
						{/snippet}
					</Tabs>

					<div class="min-h-0 flex-1 overflow-auto">
						{#if dataPaneTab === 'preview'}
							{#if !store.migDataPreview}
								<EmptyState
									compact
									description="Preview source rows before transferring."
									class="h-full"
								/>
							{:else}
								<table class="w-full border-separate border-spacing-0 text-code-ui">
									<thead>
										<tr>
											{#each store.migDataPreview.columns as col (col)}
												<th scope="col" class={th}>{col}</th>
											{/each}
										</tr>
									</thead>
									<tbody class="[&>tr:last-child>td]:border-b-0">
										{#each store.migDataPreview.rows as row, idx (`mig-row-${idx}`)}
											<tr class="transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
												{#each store.migDataPreview.columns as col (col)}
													<td class="{td} max-w-xs truncate whitespace-nowrap font-mono text-ink">
														{row[col] ?? ''}
													</td>
												{/each}
											</tr>
										{/each}
									</tbody>
								</table>
							{/if}
						{:else if store.migDataRunning}
							<div class="space-y-2 px-3 py-3 text-xs" aria-live="polite">
								<div class="text-ink-muted">
									Migrating from {sourceConn?.name || 'source'} to {targetConn?.name || 'target'}…
								</div>
								<progress class="bench-progress w-full" max={100}></progress>
							</div>
						{:else if !store.migDataResult}
							<EmptyState
								compact
								description="Results appear here after a migration run."
								class="h-full"
							/>
						{:else}
							<StatusNotice
								tone={store.migDataResult.ok ? 'success' : 'warning'}
								compact
								class="rounded-none shadow-inset-line {store.migDataResult.ok ? 'diff-row-add' : ''}"
							>
								<div class="flex items-center justify-between gap-2">
									<span class="font-medium text-ink">{store.migDataResult.message}</span>
									<span class="font-mono tabular-nums text-ink-muted">{store.migDataResult.durationMs} ms</span>
								</div>
							</StatusNotice>

							<div class="flex flex-wrap items-center gap-x-6 gap-y-1 px-3 py-2 text-xs shadow-inset-line">
								<div class="flex items-center gap-1.5">
									<span class="text-ink-muted">Source ({sourceConn?.name || 'source'}.{store.migSourceTable}):</span>
									<span class="font-mono font-semibold tabular-nums text-ink">
										{store.migDataResult.sourceRecordCount.toLocaleString()} records
									</span>
								</div>
								<div class="flex items-center gap-1.5">
									<span class="text-ink-muted">Target ({targetConn?.name || 'target'}.{store.migTargetTable}):</span>
									<span class="font-mono tabular-nums text-ink-muted">
										{store.migDataResult.targetRecordCountBefore.toLocaleString()} →
									</span>
									<span class="font-mono font-semibold tabular-nums text-ink">
										{store.migDataResult.targetRecordCountAfter.toLocaleString()} records
									</span>
								</div>
							</div>

							<dl class="flex flex-wrap gap-x-8 gap-y-2 px-3 py-3 shadow-inset-line">
								<StatItem label="Processed" value={store.migDataResult.totalProcessed.toLocaleString()} />
								<StatItem label="Inserted" value={store.migDataResult.inserted.toLocaleString()} tone="success" />
								<StatItem label="Updated" value={store.migDataResult.updated.toLocaleString()} tone="accent" />
								<StatItem label="Skipped" value={store.migDataResult.skipped.toLocaleString()} />
								<StatItem label="Failed" value={store.migDataResult.failed.toLocaleString()} tone="danger" />
							</dl>

							{#if store.migDataResult.errors.length > 0}
								<div class="px-3 pb-2 pt-2.5 text-sm font-bold text-ink">
									Row errors
									<span class="ml-1 font-mono text-xs font-normal tabular-nums text-ink-muted">
										{store.migDataResult.errors.length}
									</span>
								</div>
								<table class="w-full border-separate border-spacing-0 text-xs">
									<thead>
										<tr>
											<th scope="col" class={th}>Row</th>
											<th scope="col" class={th}>Key</th>
											<th scope="col" class={th}>Error</th>
										</tr>
									</thead>
									<tbody class="[&>tr:last-child>td]:border-b-0">
										{#each store.migDataResult.errors as err, idx (`mig-err-${idx}`)}
											<tr class="align-top transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
												<td class="{td} font-mono tabular-nums text-ink-muted">{err.rowIndex}</td>
												<td class="{td} font-mono text-ink">{err.keyValue || '—'}</td>
												<td class="{td} text-danger">{err.error}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							{/if}
						{/if}
					</div>
				</div>
			</div>
		{/if}
	</Sheet>
</main>