<script lang="ts">
	import { onMount } from 'svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import type { DbConnection } from '$lib/types/workspace';
	import PhIcon from '../PhIcon.svelte';
	import { NOTICE_IN, NOTICE_OUT, subtleShift } from '../ui/transitions';
	import {
		Button,
		CollapsibleDrawer,
		CommandPalette,
		EmptyState,
		SearchInput,
		Select,
		Sheet,
		SqlClauseInput,
		type CommandPaletteItem,
		type SelectOption,
		type SqlSuggestion
	} from '../ui';
	import DbExplorerCopyControls from './DbExplorerCopyControls.svelte';
	import DbExplorerDataGrid from './DbExplorerDataGrid.svelte';
	import DbExplorerInspectorDrawer from './DbExplorerInspectorDrawer.svelte';
	import DbExplorerModals from './DbExplorerModals.svelte';
	import DbExplorerSidebar from './DbExplorerSidebar.svelte';
	import DbExplorerSqlConsole from './DbExplorerSqlConsole.svelte';
	import DbExplorerTxControls from './DbExplorerTxControls.svelte';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let explorer = $derived(store.dbExplorer);
	let activeTab = $derived(explorer.activeTab);

	onMount(() => {
		const workspaceDbConns = store.data.connections.filter((c): c is DbConnection => c.type === 'db');
		void explorer.ensureInitialized(workspaceDbConns);
	});

	$effect(() => {
		if (!explorer.initialized) return;
		explorer.persistTabsToStorage();
	});

	const pageSizeOptions: SelectOption[] = [25, 50, 100, 250].map((n) => ({
		value: n,
		label: `${n} rows`,
		mono: true
	}));

	// Schema-driven autocomplete suggestions for WHERE / GROUP BY / ORDER BY
	let activeColumns = $derived.by(() => {
		if (!activeTab) return [];
		if (activeTab.kind === 'table') {
			return (
				explorer.getTable(activeTab.connectionId, activeTab.database, activeTab.objectName)?.columns ??
				activeTab.result?.columns ??
				[]
			);
		}
		return activeTab.result?.columns ?? [];
	});

	let whereSuggestions = $derived.by((): SqlSuggestion[] => {
		const colSugs: SqlSuggestion[] = activeColumns.map((c) => ({
			label: c.name,
			meta: c.type,
			kind: 'column'
		}));
		const opSugs: SqlSuggestion[] = [
			{ label: 'AND', kind: 'keyword', meta: 'logical' },
			{ label: 'OR', kind: 'keyword', meta: 'logical' },
			{ label: 'IN ()', insertText: 'IN (', kind: 'operator', meta: 'list' },
			{ label: 'LIKE', kind: 'operator', meta: 'pattern' },
			{ label: 'ILIKE', kind: 'operator', meta: 'case-insensitive' },
			{ label: 'IS NULL', kind: 'operator', meta: 'null check' },
			{ label: 'IS NOT NULL', kind: 'operator', meta: 'null check' }
		];
		return [...colSugs, ...opSugs];
	});

	let orderBySuggestions = $derived.by((): SqlSuggestion[] => {
		const colSugs: SqlSuggestion[] = activeColumns.map((c) => ({
			label: c.name,
			meta: c.type,
			kind: 'column'
		}));
		const dirSugs: SqlSuggestion[] = [
			{ label: 'ASC', kind: 'keyword', meta: 'ascending' },
			{ label: 'DESC', kind: 'keyword', meta: 'descending' }
		];
		return [...colSugs, ...dirSugs];
	});

	// Cmd+K Quick Jump items scoped to active Explorer Workspace
	let paletteItems = $derived.by((): CommandPaletteItem[] => {
		const list: CommandPaletteItem[] = [];
		const seenIds = new Set<string>();
		const loadedDbs = new Set<string>();
		const workspaceConnById = new Map<string, (typeof explorer.workspaceConnections)[number]>();

		for (const conn of explorer.workspaceConnections) {
			workspaceConnById.set(conn.id, conn);
			const vis = new Set(conn.visibleDatabases);
			for (const db of conn.databases) {
				if (vis.size > 0 && !vis.has(db.name)) continue;
				if (db.objectsLoaded) {
					loadedDbs.add(`${conn.id}::${db.name}`);
				}
				for (const tbl of db.tables) {
					const id = `table::${conn.id}::${db.name}::${tbl.name}`;
					seenIds.add(id);
					list.push({
						id,
						label: tbl.name,
						pathSegments: [conn.name, db.name, tbl.name],
						category: 'Table',
						icon: 'table',
						meta: tbl.schemaLoaded ? `${tbl.columns.length} cols` : tbl.sizeLabel || 'table',
						keywords: `${conn.engine} ${tbl.columns.map((c) => c.name).join(' ')}`
					});
				}
				for (const vw of db.views) {
					const id = `view::${conn.id}::${db.name}::${vw.name}`;
					seenIds.add(id);
					list.push({
						id,
						label: vw.name,
						pathSegments: [conn.name, db.name, vw.name],
						category: 'View',
						icon: 'eyeglasses',
						meta: vw.columns.length > 0 ? `${vw.columns.length} cols` : 'view',
						keywords: conn.engine
					});
				}
			}
		}

		// Include cached tables/views even when connections/databases have not been expanded yet
		for (const entry of explorer.cachedCatalog) {
			const conn = workspaceConnById.get(entry.connectionId);
			if (!conn) continue;
			if (conn.visibleDatabases.length > 0 && !conn.visibleDatabases.includes(entry.database)) {
				continue;
			}
			if (loadedDbs.has(`${conn.id}::${entry.database}`)) continue;

			for (const tbl of entry.tables) {
				const id = `table::${conn.id}::${entry.database}::${tbl.name}`;
				if (seenIds.has(id)) continue;
				seenIds.add(id);
				list.push({
					id,
					label: tbl.name,
					pathSegments: [conn.name, entry.database, tbl.name],
					category: 'Table',
					icon: 'table',
					meta:
						tbl.columnCount && tbl.columnCount > 0
							? `${tbl.columnCount} cols`
							: tbl.sizeLabel || 'cached',
					keywords: `${conn.engine} ${tbl.columnNames?.join(' ') ?? ''}`.trim()
				});
			}

			for (const vw of entry.views) {
				const id = `view::${conn.id}::${entry.database}::${vw.name}`;
				if (seenIds.has(id)) continue;
				seenIds.add(id);
				list.push({
					id,
					label: vw.name,
					pathSegments: [conn.name, entry.database, vw.name],
					category: 'View',
					icon: 'eyeglasses',
					meta: vw.columnCount && vw.columnCount > 0 ? `${vw.columnCount} cols` : 'view',
					keywords: conn.engine
				});
			}
		}

		for (const cf of explorer.workspaceCustomFroms) {
			const connName = explorer.getConnection(cf.connectionId)?.name ?? cf.connectionId;
			list.push({
				id: `custom_from::${cf.id}`,
				label: cf.name,
				pathSegments: ['custom', connName, cf.database, cf.name],
				category: 'Custom From',
				icon: 'git-merge',
				meta: cf.database,
				keywords: cf.description
			});
		}
		return list;
	});

	function handlePaletteSelect(item: CommandPaletteItem) {
		const parts = item.id.split('::');
		if (parts[0] === 'table') {
			void explorer.openTableTab(parts[1], parts[2], parts[3]);
		} else if (parts[0] === 'view') {
			void explorer.openViewTab(parts[1], parts[2], parts[3]);
		} else if (parts[0] === 'custom_from') {
			void explorer.openCustomFromTab(parts[1]);
		}
	}

	function handleSortFromGrid(tab: DbExplorerTab, colName: string, dir: 'ASC' | 'DESC' | null) {
		tab.orderByClause = dir ? `${colName} ${dir}` : '';
		void explorer.runTabQuery(tab.id, true);
	}

	function handleAppendWhere(tab: DbExplorerTab, expr: string) {
		tab.whereClause = tab.whereClause.trim() ? `(${tab.whereClause.trim()}) AND ${expr}` : expr;
		void explorer.runTabQuery(tab.id, true);
	}

	function openTabInExporter(tabId: string) {
		const payload = explorer.buildExportQueryForTab(tabId);
		if (!payload) {
			explorer.showToast('No SQL query available to export', 'error');
			return;
		}
		store.openQueryInExporter(payload);
	}

	function tabIcon(kind: DbExplorerTab['kind']): string {
		if (kind === 'view') return 'eyeglasses';
		if (kind === 'custom_from') return 'git-merge';
		if (kind === 'console') return 'terminal';
		return 'table';
	}

	function tabContextTooltip(tab: DbExplorerTab): string {
		const connName = explorer.getConnection(tab.connectionId)?.name ?? tab.connectionId;
		return `${connName} · ${tab.database} · ${tab.objectName}`;
	}

	function isDataTab(tab?: DbExplorerTab): boolean {
		return Boolean(tab && (tab.kind === 'table' || tab.kind === 'view' || tab.kind === 'custom_from'));
	}

	let filteredHistory = $derived.by(() => {
		const q = explorer.historyFilter.trim().toLowerCase();
		if (!q) return explorer.history;
		return explorer.history.filter(
			(h) =>
				h.sql.toLowerCase().includes(q) ||
				h.database.toLowerCase().includes(q) ||
				h.connectionName.toLowerCase().includes(q)
		);
	});

	let activePendingCount = $derived(activeTab ? explorer.getPendingCount(activeTab) : 0);

	function handleGlobalKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			explorer.commandPaletteOpen = !explorer.commandPaletteOpen;
		}
	}
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2 px-2 pb-2 {store.sidebarCollapsed.dbExplorer
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Left Sidebar: Saved Connections, Databases, Tables, Views, Routines, Custom Froms -->
	<DbExplorerSidebar
		{explorer}
		collapsed={store.sidebarCollapsed.dbExplorer}
		onToggleCollapse={() => store.toggleSidebar('dbExplorer')}
		onConfigureWorkspace={() => store.openEditDbWorkspaceModal()}
	/>

	<!-- Primary Workspace Sheet -->
	<Sheet minHeight={false} class="relative">
		<!-- ROW 1: Tabs -->
		<div class="flex flex-none items-center gap-1 overflow-x-auto bg-sheet px-2 pt-1.5 shadow-inset-line">
			<div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist" aria-label="Open database tabs">
				{#each explorer.tabs as tab (tab.id)}
					{@const isActive = activeTab?.id === tab.id}
					{@const dirty = explorer.hasUnsavedChanges(tab)}
					<div
						class="group flex h-8 max-w-52 shrink-0 items-center gap-1.5 rounded-t-r1 px-2.5 text-xs transition-colors duration-100 ease-ui {isActive
							? 'bg-field font-medium text-ink shadow-inset-tab'
							: 'text-ink-muted hover:bg-hover hover:text-ink'}"
						data-tip={tabContextTooltip(tab)}
					>
						<button
							type="button"
							role="tab"
							aria-selected={isActive}
							class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
							onclick={() => explorer.selectTab(tab.id)}
						>
							<PhIcon
								name={tabIcon(tab.kind)}
								active={isActive}
								size={13}
								class="shrink-0 {isActive ? 'text-acc' : 'text-ink-muted'}"
							/>
							<span class="truncate font-mono">{tab.title}</span>
							{#if dirty}
								<span
									class="h-1.5 w-1.5 shrink-0 rounded-full bg-method-put"
									title="Uncommitted changes"
								></span>
							{/if}
						</button>
						<button
							type="button"
							class="relative flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted opacity-70 transition-[background-color,color,opacity,transform] duration-150 ease-ui hover:bg-sel hover:text-ink hover:opacity-100 active:scale-[0.98] after:absolute after:-inset-1.5"
							aria-label={`Close ${tab.title}`}
							onclick={(e) => {
								e.stopPropagation();
								explorer.closeTab(tab.id);
							}}
						>
							<PhIcon name="x" size={11} />
						</button>
					</div>
				{/each}

				<Button
					variant="ghost"
					size="xs"
					iconOnly
					class="mb-1 shrink-0"
					aria-label="New SQL console tab"
					tooltip="New SQL console"
					onclick={() => explorer.openConsoleTab()}
				>
					<PhIcon name="plus" size={13} />
				</Button>
			</div>

			<div class="mb-1 flex shrink-0 items-center gap-1 pl-1">
				<Button
					variant="ghost"
					size="xs"
					class="gap-1.5 font-mono text-ink-muted"
					aria-label="Quick jump (Cmd+K)"
					tooltip="Jump to any table, view, or custom from (⌘K)"
					onclick={() => (explorer.commandPaletteOpen = true)}
				>
					<PhIcon name="magnifying-glass" size={12} />
					<span class="hidden sm:inline">⌘K</span>
				</Button>
			</div>
		</div>

		{#if !activeTab}
			<div class="flex min-h-0 flex-1 flex-col">
				<EmptyState
					description="Select a table, view, or custom from in the sidebar, or press Cmd+K to jump directly."
				>
					<div class="flex flex-wrap items-center justify-center gap-2">
						<Button variant="primary" onclick={() => (explorer.commandPaletteOpen = true)}>
							<PhIcon name="magnifying-glass" size={14} />
							<span>Quick jump (⌘K)</span>
						</Button>
						<Button onclick={() => explorer.openConsoleTab()}>
							<PhIcon name="terminal" size={14} />
							<span>New SQL console</span>
						</Button>
						<Button onclick={() => explorer.openCreateCustomFromModal()}>
							<PhIcon name="git-merge" size={14} />
							<span>New custom from</span>
						</Button>
					</div>
				</EmptyState>
			</div>
		{:else if isDataTab(activeTab)}
			{@const tab = activeTab}
			{@const res = tab.result}
			{@const editable = Boolean(res?.editable)}

			{@const rangeLabel = res
				? res.totalRows === 0
					? '0 rows'
					: `${(res.page - 1) * res.pageSize + 1}–${Math.min(res.page * res.pageSize, res.totalRows)} of ${res.totalRows}`
				: '—'}

			<!-- ROW 2: Pagination controls (merged range + page size), query controls, transaction mode, SQL preview & DDL -->
			<div class="flex flex-none flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 shadow-inset-line">
				<div class="flex flex-wrap items-center gap-1">
					<!-- Pagination controls -->
					<div class="flex items-center gap-0.5">
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							disabled={!res || tab.page <= 1 || tab.loading}
							aria-label="First page"
							tooltip="First page"
							onclick={() => {
								tab.page = 1;
								void explorer.runTabQuery(tab.id);
							}}
						>
							<PhIcon name="caret-double-left" size={13} />
						</Button>
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							disabled={!res || tab.page <= 1 || tab.loading}
							aria-label="Previous page"
							tooltip="Previous page"
							onclick={() => {
								tab.page = Math.max(1, tab.page - 1);
								void explorer.runTabQuery(tab.id);
							}}
						>
							<PhIcon name="caret-left" size={13} />
						</Button>
						<Select
							variant="ghost"
							size="sm"
							mono
							class="w-auto min-w-20"
							aria-label="Rows per page"
							triggerLabel={rangeLabel}
							options={pageSizeOptions}
							value={tab.pageSize}
							onChange={(val) => {
								tab.pageSize = Number(val);
								void explorer.runTabQuery(tab.id, true);
							}}
						/>
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							disabled={!res || tab.page >= res.totalPages || tab.loading}
							aria-label="Next page"
							tooltip="Next page"
							onclick={() => {
								if (res) {
									tab.page = Math.min(res.totalPages, tab.page + 1);
									void explorer.runTabQuery(tab.id);
								}
							}}
						>
							<PhIcon name="caret-right" size={13} />
						</Button>
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							disabled={!res || tab.page >= res.totalPages || tab.loading}
							aria-label="Last page"
							tooltip="Last page"
							onclick={() => {
								if (res) {
									tab.page = res.totalPages;
									void explorer.runTabQuery(tab.id);
								}
							}}
						>
							<PhIcon name="caret-double-right" size={13} />
						</Button>
					</div>

					<span class="mx-1 h-4 w-px bg-line"></span>

					<!-- Query & Row Controls (icon-only) -->
					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={tab.loading}
						aria-label="Run query"
						tooltip="Apply clauses & run query"
						onclick={() => explorer.runTabQuery(tab.id, true)}
					>
						<PhIcon name="play" size={14} class="translate-x-[1px] text-acc" />
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={!tab.loading}
						aria-label="Stop query"
						tooltip="Stop query"
						onclick={() => explorer.stopTabQuery(tab.id)}
					>
						<PhIcon name="stop" size={14} class={tab.loading ? 'text-danger' : ''} />
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={tab.loading}
						aria-label="Reload data"
						tooltip="Reload current page"
						onclick={() => explorer.runTabQuery(tab.id)}
					>
						<PhIcon name="arrows-clockwise" size={14} />
					</Button>

					<span class="mx-1 h-4 w-px bg-line"></span>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={!editable}
						aria-label="Add row"
						tooltip={editable ? 'Insert new row' : res?.readOnlyReason || 'Read-only'}
						onclick={() => explorer.addBlankRow(tab.id)}
					>
						<PhIcon name="plus" size={14} />
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						danger={tab.selectedRowKeys.length > 0 || Boolean(tab.selectedCell)}
						disabled={!editable}
						aria-label="Delete selected rows"
						tooltip={editable ? 'Delete selected row(s)' : res?.readOnlyReason || 'Read-only'}
						onclick={() => explorer.toggleDeleteSelectedRows(tab.id)}
					>
						<PhIcon name="trash" size={14} />
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={activePendingCount === 0 && !tab.inTransaction}
						aria-label="Rollback / revert changes"
						tooltip={tab.inTransaction ? 'Rollback transaction & discard edits' : 'Revert pending edits'}
						onclick={() => explorer.revertTabChanges(tab.id)}
					>
						<PhIcon name="arrow-u-up-left" size={14} />
					</Button>

					<Button
						variant={activePendingCount > 0 ? 'primary' : 'ghost'}
						size="sm"
						iconOnly={activePendingCount === 0}
						disabled={activePendingCount === 0 && !tab.inTransaction}
						aria-label="Save / commit changes"
						tooltip={
							tab.inTransaction
								? `Commit transaction (${activePendingCount + tab.txStatementsCount} pending)`
								: `Save ${activePendingCount} pending edit(s)`
						}
						onclick={() =>
							tab.inTransaction
								? explorer.commitTransaction(tab.id)
								: explorer.commitTabChanges(tab.id)}
					>
						<PhIcon name="floppy-disk" size={14} />
						{#if activePendingCount > 0}
							<span class="font-mono text-method tabular-nums">{activePendingCount}</span>
						{/if}
					</Button>

					<span class="mx-1 h-4 w-px bg-line"></span>

					<!-- Transaction mode toggle + Begin / Commit / Rollback -->
					<DbExplorerTxControls {explorer} {tab} />
				</div>

				<!-- Right side: context metadata + View DDL + Modify Schema + Record Inspector -->
				<div class="flex items-center gap-1">
					{#if tab.kind === 'table'}
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							aria-label="Modify table schema"
							tooltip="Modify table schema"
							onclick={() => explorer.openSchemaModal(tab.connectionId, tab.database, tab.objectName)}
						>
							<PhIcon name="pencil-simple-line" size={14} />
						</Button>
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							aria-label="Open in console"
							tooltip="Open in console"
							onclick={() => explorer.openConsoleTab({
								connectionId: tab.connectionId,
								database: tab.database,
								sql: explorer.buildTablePreviewSql(tab.id)
							})}
						>
							<PhIcon name="terminal" size={14} />
						</Button>
					{:else if tab.kind === 'custom_from' && tab.customFromId}
						<Button
							variant="ghost"
							size="sm"
							iconOnly
							aria-label="Edit custom from SQL"
							tooltip="Edit custom from query"
							onclick={() => tab.customFromId && explorer.openEditCustomFromModal(tab.customFromId)}
						>
							<PhIcon name="pencil-simple" size={14} />
						</Button>
					{/if}

					<Button
						variant="ghost"
						size="sm"
						aria-label="Export"
						tooltip="Open current query in Exporter"
						onclick={() => openTabInExporter(tab.id)}
					>
						<PhIcon name="export" size={14} />
						<span>Export</span>
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						aria-label="Preview SQL"
						tooltip="Preview executed & staged SQL"
						onclick={() => explorer.openSqlPreviewModal(tab.id)}
					>
						<PhIcon name="eye" size={14} />
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						aria-label="View DDL"
						tooltip="View DDL / object definition"
						onclick={() =>
							explorer.openDdlForObject(
								tab.connectionId,
								tab.database,
								tab.kind === 'view' ? 'view' : tab.kind === 'custom_from' ? 'custom_from' : 'table',
								tab.objectName,
								tab.customFromId
							)}
					>
						<PhIcon name="code" size={14} />
					</Button>

					<Button
						variant="ghost"
						size="sm"
						iconOnly
						active={explorer.inspector.open && explorer.inspector.tabId === tab.id}
						disabled={!res || res.rows.length === 0}
						aria-label="Toggle record inspector drawer"
						tooltip="Inspect selected cell / row"
						onclick={() => {
							if (explorer.inspector.open && explorer.inspector.tabId === tab.id) {
								explorer.inspector.open = false;
							} else if (res && res.rows.length > 0) {
								const rk = tab.selectedCell?.rowKey || res.rows[0].__rowKey;
								const col = tab.selectedCell?.column || res.columns[0]?.name;
								explorer.openInspector({
									tabId: tab.id,
									rowKey: rk,
									column: col,
									mode: tab.selectedCell ? 'field' : 'record'
								});
							}
						}}
					>
						<PhIcon name="sidebar-simple" size={14} class="rotate-180" />
					</Button>
				</div>
			</div>

			<!-- ROW 3: WHERE, ORDER BY, Copy Options (flush transparent 3-column bar separated by hairline dividers) -->
			<div class="grid flex-none grid-cols-1 divide-y divide-line shadow-inset-line md:grid-cols-[2fr_1fr_auto] md:divide-x md:divide-y-0">
				<SqlClauseInput
					variant="flush"
					prefix="WHERE"
					dialect={explorer.getConnection(tab.connectionId)?.engine ?? 'standard'}
					bind:value={tab.whereClause}
					placeholder="status = 'paid' AND total_amount > 250"
					suggestions={whereSuggestions}
					onApply={() => void explorer.runTabQuery(tab.id, true)}
				/>
				<SqlClauseInput
					variant="flush"
					prefix="ORDER BY"
					dialect={explorer.getConnection(tab.connectionId)?.engine ?? 'standard'}
					bind:value={tab.orderByClause}
					placeholder="created_at DESC"
					suggestions={orderBySuggestions}
					onApply={() => void explorer.runTabQuery(tab.id, true)}
				/>
				<DbExplorerCopyControls {explorer} {tab} />
			</div>

			<!-- ROW 4: Data Table (+ optional right-docked Field/Record Inspector Drawer) -->
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
				<DbExplorerDataGrid
					{explorer}
					{tab}
					onApplyFilterClause={(expr) => handleAppendWhere(tab, expr)}
					onSortColumn={(col, dir) => handleSortFromGrid(tab, col, dir)}
				/>
				<DbExplorerInspectorDrawer {explorer} />
			</div>
		{:else if activeTab.kind === 'console'}
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
				<DbExplorerSqlConsole
					{explorer}
					tab={activeTab}
					onOpenInExporter={() => openTabInExporter(activeTab.id)}
				/>
				<DbExplorerInspectorDrawer {explorer} />
			</div>
		{/if}

		<!-- ROW 5: Collapsible Query History -->
		<CollapsibleDrawer
			bind:open={explorer.historyOpen}
			bind:popoutOpen={explorer.historyPopoutOpen}
			title="Query history"
			icon="clock-counter-clockwise"
			canPopout
			popoutTitle="Database Query History"
			heightClass="h-52 min-h-40"
		>
			{#snippet headerMeta()}
				<span class="font-mono text-method font-normal tabular-nums text-ink-muted">
					· {explorer.history.length}
				</span>
			{/snippet}

			{#snippet headerActions()}
				{#if explorer.historyOpen}
					<SearchInput
						bind:value={explorer.historyFilter}
						size="sm"
						class="w-44"
						placeholder="Filter history…"
						ariaLabel="Filter query history"
					/>
					<Button
						variant="ghost"
						size="sm"
						iconOnly
						aria-label="Clear query history"
						tooltip="Clear history"
						onclick={() => {
							explorer.history = [];
							explorer.showToast('Cleared query history', 'info');
						}}
					>
						<PhIcon name="trash" size={13} />
					</Button>
				{/if}
			{/snippet}

			<div class="min-h-0 flex-1 divide-y divide-line overflow-auto font-mono text-xs">
				{#if filteredHistory.length === 0}
					<div class="px-4 py-6 text-center font-sans text-xs text-ink-muted">
						No executed queries match.
					</div>
				{:else}
					{#each filteredHistory as entry (entry.id)}
						<div class="row-reveal flex items-start gap-2.5 px-3 py-1.5 hover:bg-hover/60">
							<span class="w-16 shrink-0 tabular-nums text-ink-muted">{entry.timestamp}</span>
							<span
								class="w-12 shrink-0 font-semibold uppercase {entry.status === 'ok'
									? 'text-method-get'
									: entry.status === 'aborted'
										? 'text-method-put'
										: 'text-danger'}"
							>
								{entry.status}
							</span>
							<span class="w-36 shrink-0 truncate text-ink-muted">
								{entry.connectionName}/{entry.database}
							</span>
							<div class="min-w-0 flex-1">
								<div class="truncate text-ink" title={entry.sql}>{entry.sql}</div>
								{#if entry.error}
									<div class="mt-0.5 text-method text-danger">{entry.error}</div>
								{/if}
							</div>
							<span class="shrink-0 tabular-nums text-ink-muted">
								{entry.durationMs} ms · {entry.rowCount}r
								{#if entry.inTransaction}
									· TX
								{/if}
							</span>
							<div class="row-action flex shrink-0 items-center gap-0.5">
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									aria-label="Open SQL in console"
									tooltip="Open in SQL console"
									onclick={() =>
										explorer.openConsoleTab({
											connectionId: entry.connectionId,
											database: entry.database,
											sql: entry.sql
										})}
								>
									<PhIcon name="terminal" size={12} />
								</Button>
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									aria-label="Copy SQL"
									tooltip="Copy SQL"
									onclick={async () => {
										await navigator.clipboard?.writeText(entry.sql);
										explorer.showToast('Copied SQL', 'info');
									}}
								>
									<PhIcon name="copy" size={12} />
								</Button>
							</div>
						</div>
					{/each}
				{/if}
			</div>
		</CollapsibleDrawer>

		<!-- Subtle Floating Feedback Toast -->
		{#if explorer.toast}
			<div
				in:subtleShift={NOTICE_IN}
				out:subtleShift={NOTICE_OUT}
				class="pointer-events-none absolute bottom-12 right-4 z-30 flex items-center gap-2 rounded-r2 bg-sheet px-3 py-1.5 text-xs font-medium shadow-pop"
			>
				<PhIcon
					name={explorer.toast.tone === 'error'
						? 'warning-circle'
						: explorer.toast.tone === 'success'
							? 'check-circle'
							: 'info'}
					weight="fill"
					size={14}
					class={explorer.toast.tone === 'error'
						? 'text-danger'
						: explorer.toast.tone === 'success'
							? 'text-method-get'
							: 'text-acc'}
				/>
				<span class="text-ink">{explorer.toast.text}</span>
			</div>
		{/if}
	</Sheet>
</main>

<!-- Cmd+K Smart Dot-Notation Quick Jump Palette -->
<CommandPalette
	bind:open={explorer.commandPaletteOpen}
	items={paletteItems}
	placeholder="Jump to table, view, or custom from… (e.g. prod.orders, stg.ship, v_rev)"
	hintText="Dot notation matches connection.database.table partially"
	onSelect={handlePaletteSelect}
/>

<!-- Modals & Confirmation Dialogs -->
<DbExplorerModals {explorer} />
