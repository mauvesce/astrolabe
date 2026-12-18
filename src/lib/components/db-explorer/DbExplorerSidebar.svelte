<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		DbExplorerCachedCatalogEntry,
		DbExplorerConnection,
		DbExplorerCustomFrom,
		DbExplorerDatabase,
		DbExplorerRoutineDef,
		DbExplorerTable,
		DbExplorerViewDef
	} from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import WorkspaceSidebarHeader from '../WorkspaceSidebarHeader.svelte';
	import { Button, Input, PopoverMenu, ResizableContainer, Sidebar } from '../ui';

	interface Props {
		store: WorkspaceStore;
		explorer: DbExplorerStore;
		collapsed?: boolean;
		onToggleCollapse?: () => void;
		onConfigureWorkspace?: () => void;
	}

	let {
		store,
		explorer,
		collapsed = false,
		onToggleCollapse,
		onConfigureWorkspace
	}: Props = $props();

	let search = $state<string>('');
	let menuOpenKey = $state<string | null>(null);
	let menuPos = $state<{ top: number; left: number }>({ top: 0, left: 0 });
	let sidebarWidth = $derived<number | null>(store.data.settings.sidebarWidths?.dbExplorer ?? null);

	function openContextMenu(e: MouseEvent, key: string) {
		e.stopPropagation();
		if (menuOpenKey === key) {
			menuOpenKey = null;
			return;
		}
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menuPos = {
			top: Math.min(rect.bottom + 4, window.innerHeight - 240),
			left: Math.min(rect.left, window.innerWidth - 210)
		};
		menuOpenKey = key;
	}

	function closeMenu() {
		menuOpenKey = null;
	}

	let q = $derived(search.trim().toLowerCase());

	let cachedCatalogMap = $derived.by(() => {
		const map = new Map<string, DbExplorerCachedCatalogEntry>();
		for (const entry of explorer.cachedCatalog) {
			map.set(`${entry.connectionId}::${entry.database}`, entry);
		}
		return map;
	});

	function getCachedEntry(connId: string, dbName: string): DbExplorerCachedCatalogEntry | undefined {
		return cachedCatalogMap.get(`${connId}::${dbName}`);
	}

	function visibleDatabases(conn: DbExplorerConnection): DbExplorerDatabase[] {
		const vis = new Set(conn.visibleDatabases);
		const dbs = conn.databases.filter((d) => vis.size === 0 || vis.has(d.name));
		if (!q) return dbs;
		return dbs.filter((d) => {
			if (d.name.toLowerCase().includes(q)) return true;
			if (
				d.tables.some(
					(t) =>
						t.name.toLowerCase().includes(q) ||
						t.columns.some((c) => c.name.toLowerCase().includes(q))
				)
			) {
				return true;
			}
			if (d.views.some((v) => v.name.toLowerCase().includes(q))) return true;
			if (d.routines.some((r) => r.name.toLowerCase().includes(q))) return true;
			if (!d.objectsLoaded) {
				const cached = getCachedEntry(conn.id, d.name);
				if (cached) {
					if (
						cached.tables.some(
							(t) =>
								t.name.toLowerCase().includes(q) ||
								(t.columnNames?.some((c) => c.toLowerCase().includes(q)) ?? false)
						)
					) {
						return true;
					}
					if (cached.views.some((v) => v.name.toLowerCase().includes(q))) {
						return true;
					}
				}
			}
			return false;
		});
	}

	function filterTables(tables: DbExplorerTable[]): DbExplorerTable[] {
		if (!q) return tables;
		return tables.filter(
			(t) =>
				t.name.toLowerCase().includes(q) ||
				t.columns.some((c) => c.name.toLowerCase().includes(q))
		);
	}

	function filterViews(views: DbExplorerViewDef[]): DbExplorerViewDef[] {
		if (!q) return views;
		return views.filter((v) => v.name.toLowerCase().includes(q));
	}

	function filterRoutines(routines: DbExplorerRoutineDef[]): DbExplorerRoutineDef[] {
		if (!q) return routines;
		return routines.filter((r) => r.name.toLowerCase().includes(q));
	}

	let filteredCustomFroms = $derived.by((): DbExplorerCustomFrom[] => {
		if (!q) return explorer.workspaceCustomFroms;
		return explorer.workspaceCustomFroms.filter(
			(cf) =>
				cf.name.toLowerCase().includes(q) ||
				cf.database.toLowerCase().includes(q) ||
				cf.description.toLowerCase().includes(q)
		);
	});

	let filteredSavedQueries = $derived.by(() => {
		if (!q) return explorer.workspaceSavedQueries;
		return explorer.workspaceSavedQueries.filter(
			(sq) => sq.name.toLowerCase().includes(q) || sq.sql.toLowerCase().includes(q)
		);
	});

	function isExpanded(key: string): boolean {
		return Boolean(q) || explorer.isNodeExpanded(key);
	}
</script>

<ResizableContainer
	direction="horizontal"
	bind:size={sidebarWidth}
	disabled={collapsed}
	disabledClass="lg:flex-none lg:w-9"
	defaultSize={240}
	minSize={180}
	maxSize={560}
	maxRatio={0.45}
	responsive="lg"
	handleVariant="gutter"
	handleLabel="Resize database sidebar"
	onSizeCommit={(next) => store.setSidebarWidth('dbExplorer', next)}
	class="flex max-h-60 min-h-0 flex-col lg:max-h-none"
>
	<Sidebar
		class="min-h-0 flex-1"
		{collapsed}
		{onToggleCollapse}
		expandLabel="Expand database explorer"
		collapseLabel="Collapse sidebar"
		title="Databases"
		bind:search
		searchPlaceholder="Filter connections, tables…"
		searchAriaLabel="Filter database objects"
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} />
		{/snippet}
	{#snippet headerActions()}
		<Button
			variant="ghost"
			iconOnly
			size="sm"
			aria-label="Quick jump to table"
			tooltip={`Quick jump (${store.formatKeybind('global.quickJump') || '⌘K'})`}
			onclick={() => (store.paletteMode = 'tables')}
		>
			<PhIcon name="magnifying-glass" size={14} />
		</Button>
		<Button
			variant="ghost"
			iconOnly
			size="sm"
			aria-label="New SQL console"
			tooltip="New SQL console"
			onclick={() => explorer.openConsoleTab()}
		>
			<PhIcon name="terminal" size={14} />
		</Button>
		<Button
			variant="ghost"
			iconOnly
			size="sm"
			aria-label="Refresh schemas"
			tooltip="Refresh loaded schemas"
			onclick={() => void explorer.refreshCatalog()}
		>
			<PhIcon name="arrows-clockwise" size={14} />
		</Button>
	{/snippet}

	<div class="space-y-1 px-1 pb-4 text-xs">
		<!-- Connections tree (scoped to active explorer workspace) -->
		{#if explorer.connections.length === 0}
			<div class="space-y-1.5 rounded-r1 bg-field/60 px-2.5 py-3 text-center text-ink-muted">
				<p>No database connections configured yet.</p>
				<p class="text-method">Add a PostgreSQL or MySQL connection in Connections.</p>
			</div>
		{:else if explorer.workspaceConnections.length === 0}
			<div class="space-y-2 rounded-r1 bg-field/60 px-2.5 py-3 text-center text-ink-muted">
				<p>No connections in "{explorer.activeWorkspaceName}".</p>
				<Button size="xs" variant="ghost" onclick={() => onConfigureWorkspace?.()}>
					<PhIcon name="sliders" size={12} />
					<span>Select connections</span>
				</Button>
			</div>
		{/if}
		{#each explorer.workspaceConnections as conn (conn.id)}
			{@const connKey = `conn:${conn.id}`}
			{@const connOpen = isExpanded(connKey)}
			{@const dbs = visibleDatabases(conn)}
			{@const isIntrospectingConn = explorer.isIntrospectingConnection(conn.id)}
			<div>
				<div
					class="row-reveal flex items-center gap-1 rounded-r1 px-1.5 py-1 transition-colors hover:bg-hover"
				>
					<button
						type="button"
						class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
						onclick={() => explorer.toggleConnectionNode(conn.id)}
					>
						<PhIcon
							name="caret-right"
							size={11}
							class="shrink-0 text-ink-muted transition-transform duration-150 ease-ui {connOpen ? 'rotate-90' : ''}"
						/>
						<PhIcon
							name="database"
							active={conn.connected}
							size={14}
							class="shrink-0 {conn.connected ? 'text-acc' : 'text-ink-muted'}"
						/>
						<span class="min-w-0 flex-1 truncate font-medium text-ink">{conn.name}</span>
					</button>

					<Button
						variant="ghost"
						size="xs"
						iconOnly
						disabled={isIntrospectingConn}
						class="{isIntrospectingConn ? '' : 'row-action'} shrink-0"
						aria-label={`Introspect visible databases on ${conn.name}`}
						tooltip={isIntrospectingConn
							? `Introspecting visible databases on ${conn.name}…`
							: 'Introspect all visible databases for SQL autocomplete'}
						onclick={(e) => {
							e.stopPropagation();
							void explorer.introspectVisibleDatabases(conn.id, true);
						}}
					>
						<PhIcon
							name="arrows-clockwise"
							size={13}
							class={isIntrospectingConn ? 'animate-spin text-acc' : ''}
						/>
					</Button>

					<Button
						variant="ghost"
						size="xs"
						iconOnly
						class="row-action shrink-0"
						aria-label="Connection options"
						tooltip="Connection options"
						onclick={(e) => openContextMenu(e, `menu-conn:${conn.id}`)}
					>
						<PhIcon name="dots-three" size={14} />
					</Button>
				</div>

				{#if menuOpenKey === `menu-conn:${conn.id}`}
					<PopoverMenu open={true} position={menuPos} widthClass="w-48" ariaLabel="Connection options">
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								closeMenu();
								explorer.openConsoleTab({ connectionId: conn.id });
							}}
						>
							<PhIcon name="terminal" size={14} class="text-ink-muted" />
							<span>New SQL console</span>
						</button>
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								closeMenu();
								explorer.openCreateDatabaseModal(conn.id);
							}}
						>
							<PhIcon name="plus" size={14} class="text-ink-muted" />
							<span>New database…</span>
						</button>
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								closeMenu();
								explorer.openVisibleDbModal(conn.id);
							}}
						>
							<PhIcon name="funnel-simple" size={14} class="text-ink-muted" />
							<span>Visible databases…</span>
						</button>
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								closeMenu();
								explorer.expandedNodes[connKey] = true;
								void explorer.loadDatabases(conn.id, true);
							}}
						>
							<PhIcon name="arrows-clockwise" size={14} class="text-ink-muted" />
							<span>Refresh databases</span>
						</button>
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								closeMenu();
								void explorer.introspectVisibleDatabases(conn.id, true);
							}}
						>
							<PhIcon name="lightning" size={14} class="text-ink-muted" />
							<span>Introspect visible DBs</span>
						</button>
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
							onclick={() => {
								closeMenu();
								if (conn.connected) {
									explorer.disconnectConnection(conn.id);
								} else {
									explorer.expandedNodes[connKey] = true;
									void explorer.loadDatabases(conn.id);
								}
							}}
						>
							<PhIcon name={conn.connected ? 'plug' : 'plugs-connected'} size={14} class="text-ink-muted" />
							<span>{conn.connected ? 'Disconnect' : 'Connect'}</span>
						</button>
					</PopoverMenu>
				{/if}

				{#if connOpen}
					<div class="ml-3 pl-1 shadow-inset-right-none">
						{#if conn.loadingDatabases}
							<div class="px-2 py-1 text-ink-muted">Loading databases…</div>
						{:else if dbs.length === 0}
							<div class="px-2 py-1 text-ink-muted">
								{conn.databasesLoaded ? 'No visible databases' : 'Click to load databases'}
							</div>
						{:else}
							{#each dbs as db (db.name)}
								{@const dbKey = `db:${conn.id}:${db.name}`}
								{@const dbOpen = isExpanded(dbKey)}
								{@const tablesKey = `folder:${conn.id}:${db.name}:tables`}
								{@const viewsKey = `folder:${conn.id}:${db.name}:views`}
								{@const routinesKey = `folder:${conn.id}:${db.name}:routines`}
								{@const matchedTables = filterTables(db.tables)}
								{@const matchedViews = filterViews(db.views)}
								{@const matchedRoutines = filterRoutines(db.routines)}
								{@const cachedEntry = !db.objectsLoaded && q ? getCachedEntry(conn.id, db.name) : undefined}
								{@const matchedCachedTables = cachedEntry
									? cachedEntry.tables.filter(
											(t) =>
												t.name.toLowerCase().includes(q) ||
												(t.columnNames?.some((c) => c.toLowerCase().includes(q)) ?? false)
										)
									: []}
								{@const matchedCachedViews = cachedEntry
									? cachedEntry.views.filter((v) => v.name.toLowerCase().includes(q))
									: []}
								<div>
									<div
										class="row-reveal flex items-center gap-1 rounded-r1 px-1.5 py-1 transition-colors hover:bg-hover"
									>
										<button
											type="button"
											class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
											onclick={() => explorer.toggleDatabaseNode(conn.id, db.name)}
											data-tip={db.name}
											data-position="right"
										>
											<PhIcon
												name="caret-right"
												size={10}
												class="shrink-0 text-ink-muted transition-transform duration-150 ease-ui {dbOpen ? 'rotate-90' : ''}"
											/>
											<span class="min-w-0 flex-1 truncate text-ink">{db.name}</span>
										</button>
										<Button
											variant="ghost"
											size="xs"
											iconOnly
											class="row-action shrink-0"
											aria-label="Database options"
											tooltip="Database options"
											onclick={(e) => openContextMenu(e, `menu-db:${conn.id}:${db.name}`)}
										>
											<PhIcon name="dots-three" size={14} />
										</Button>
									</div>

									{#if menuOpenKey === `menu-db:${conn.id}:${db.name}`}
										<PopoverMenu open={true} position={menuPos} widthClass="w-48" ariaLabel="Database options">
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													explorer.openSchemaModal(conn.id, db.name);
												}}
											>
												<PhIcon name="table" size={14} class="text-ink-muted" />
												<span>New table…</span>
											</button>
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													explorer.openConsoleTab({ connectionId: conn.id, database: db.name });
												}}
											>
												<PhIcon name="terminal" size={14} class="text-ink-muted" />
												<span>New SQL console</span>
											</button>
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													explorer.openCreateCustomFromModal(conn.id, db.name);
												}}
											>
												<PhIcon name="git-merge" size={14} class="text-ink-muted" />
												<span>New custom from…</span>
											</button>
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													void explorer.introspectDatabaseCatalog(conn.id, db.name, true);
												}}
											>
												<PhIcon name="arrows-clockwise" size={14} class="text-ink-muted" />
												<span>Introspect schema cache</span>
											</button>
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													explorer.expandedNodes[dbKey] = true;
													void explorer.loadDatabaseObjects(conn.id, db.name, true);
												}}
											>
												<PhIcon name="arrows-clockwise" size={14} class="text-ink-muted" />
												<span>Refresh objects</span>
											</button>
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													explorer.openEditDatabaseModal(conn.id, db.name);
												}}
											>
												<PhIcon name="pencil-simple" size={14} class="text-ink-muted" />
												<span>Edit database…</span>
											</button>
											<div class="my-1 shadow-inset-line">&nbsp;</div>
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-colors duration-100 ease-ui hover:bg-hover"
												onclick={() => {
													closeMenu();
													explorer.requestDropDatabase(conn.id, db.name);
												}}
											>
												<PhIcon name="trash" size={14} />
												<span>Drop database</span>
											</button>
										</PopoverMenu>
									{/if}

									{#if dbOpen}
										<div class="ml-3 space-y-0.5">
											{#if db.loadingObjects}
												<div class="px-2 py-1 text-ink-muted">Loading tables & objects…</div>
											{:else if !db.objectsLoaded && q && (matchedCachedTables.length > 0 || matchedCachedViews.length > 0)}
												{#if matchedCachedTables.length > 0}
													<div class="space-y-0.5">
														{#each matchedCachedTables as ct (ct.name)}
															<button
																type="button"
																class="flex w-full items-center gap-1.5 rounded-r1 px-1.5 py-1 text-left transition-colors hover:bg-hover"
																onclick={() => explorer.openTableTab(conn.id, db.name, ct.name)}
																data-tip={ct.name}
																data-position="right"
															>
																<PhIcon name="table" size={13} class="shrink-0 text-ink-muted" />
																<span class="min-w-0 flex-1 truncate text-ink">{ct.name}</span>
															</button>
														{/each}
													</div>
												{/if}
												{#if matchedCachedViews.length > 0}
													<div class="space-y-0.5">
														{#each matchedCachedViews as cv (cv.name)}
															<button
																type="button"
																class="flex w-full items-center gap-1.5 rounded-r1 px-1.5 py-1 text-left transition-colors hover:bg-hover"
																onclick={() => explorer.openViewTab(conn.id, db.name, cv.name)}
																data-tip={cv.name}
																data-position="right"
															>
																<PhIcon name="eyeglasses" size={13} class="shrink-0 text-ink-muted" />
																<span class="min-w-0 flex-1 truncate font-mono text-ink">{cv.name}</span>
															</button>
														{/each}
													</div>
												{/if}
											{:else}
											<!-- Tables folder -->
											<div>
												<button
													type="button"
													class="flex w-full items-center gap-1.5 rounded-r1 px-1.5 py-0.5 text-left text-ink-muted hover:bg-hover hover:text-ink"
													onclick={() => explorer.toggleNode(tablesKey)}
												>
													<PhIcon
														name="caret-right"
														size={10}
														class="shrink-0 transition-transform duration-150 ease-ui {isExpanded(tablesKey) ? 'rotate-90' : ''}"
													/>
													<PhIcon name="folders" size={12} class="shrink-0" />
													<span class="flex-1 truncate">Tables</span>
													<span class="font-mono text-method tabular-nums">{matchedTables.length}</span>
												</button>

												{#if isExpanded(tablesKey)}
													<div class="ml-3 space-y-0.5">
														{#each matchedTables as tbl (tbl.name)}
															{@const tblKey = `tbl:${conn.id}:${db.name}:${tbl.name}`}
															{@const tblOpen = explorer.isNodeExpanded(tblKey)}
															{@const isActiveTab =
																explorer.activeTab?.kind === 'table' &&
																explorer.activeTab.connectionId === conn.id &&
																explorer.activeTab.database === db.name &&
																explorer.activeTab.objectName === tbl.name}
															<div>
																<div
																	class="row-reveal flex items-center gap-0.5 rounded-r1 px-1 py-0.5 transition-colors {isActiveTab
																		? 'bg-sel text-ink'
																		: 'hover:bg-hover'}"
																>
																	<button
																		type="button"
																		class="flex h-5 w-4 shrink-0 items-center justify-center text-ink-muted hover:text-ink"
																		aria-label="Expand table columns"
																		onclick={() => explorer.toggleTableNode(conn.id, db.name, tbl.name)}
																	>
																		<PhIcon
																			name="caret-right"
																			size={10}
																			class="transition-transform duration-150 ease-ui {tblOpen ? 'rotate-90' : ''}"
																		/>
																	</button>
																	<button
																		type="button"
																		class="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
																		onclick={() => explorer.openTableTab(conn.id, db.name, tbl.name)}
																		data-tip={tbl.name}
																		data-position="right"
																	>
																		<PhIcon
																			name="table"
																			active={isActiveTab}
																			size={13}
																			class="shrink-0 {isActiveTab ? 'text-acc' : 'text-ink-muted'}"
																		/>
																		<span class="min-w-0 flex-1 truncate text-ink">
																			{tbl.name}
																		</span>
																	</button>
																	<Button
																		variant="ghost"
																		size="xs"
																		iconOnly
																		class="row-action shrink-0"
																		aria-label="Table options"
																		tooltip="Table options"
																		onclick={(e) =>
																			openContextMenu(e, `menu-tbl:${conn.id}:${db.name}:${tbl.name}`)}
																	>
																		<PhIcon name="dots-three" size={14} />
																	</Button>
																</div>

																{#if menuOpenKey === `menu-tbl:${conn.id}:${db.name}:${tbl.name}`}
																	<PopoverMenu open={true} position={menuPos} widthClass="w-48" ariaLabel="Table options">
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				void explorer.openTableTab(conn.id, db.name, tbl.name);
																			}}
																		>
																			<PhIcon name="table" size={14} class="text-ink-muted" />
																			<span>Open data grid</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.openSchemaModal(conn.id, db.name, tbl.name);
																			}}
																		>
																			<PhIcon name="pencil-simple-line" size={14} class="text-ink-muted" />
																			<span>Modify schema…</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.openDdlForObject(conn.id, db.name, 'table', tbl.name);
																			}}
																		>
																			<PhIcon name="code" size={14} class="text-ink-muted" />
																			<span>View DDL</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.openConsoleTab({
																					connectionId: conn.id,
																					database: db.name,
																					sql: `SELECT *\nFROM ${tbl.name}\nLIMIT 50;`
																				});
																			}}
																		>
																			<PhIcon name="terminal" size={14} class="text-ink-muted" />
																			<span>Query in console</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				void explorer.loadTableDetail(conn.id, db.name, tbl.name, true);
																			}}
																		>
																			<PhIcon name="arrows-clockwise" size={14} class="text-ink-muted" />
																			<span>Refresh schema</span>
																		</button>
																		<div class="my-1 shadow-inset-line">&nbsp;</div>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.requestTruncateTable(conn.id, db.name, tbl.name);
																			}}
																		>
																			<PhIcon name="eraser" size={14} />
																			<span>Truncate table</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.requestDropTable(conn.id, db.name, tbl.name);
																			}}
																		>
																			<PhIcon name="trash" size={14} />
																			<span>Drop table</span>
																		</button>
																	</PopoverMenu>
																{/if}

																{#if tblOpen}
																	<div class="ml-4 space-y-0.5 py-0.5 text-method text-ink-muted">
																		{#if tbl.loadingSchema}
																			<div class="px-1 py-0.5">Loading columns…</div>
																		{:else if tbl.columns.length === 0}
																			<div class="px-1 py-0.5">No columns</div>
																		{/if}
																		{#each tbl.columns as c (c.id)}
																			<div class="flex items-center gap-1.5 px-1 py-0.5">
																				<PhIcon
																					name={c.primaryKey
																						? 'key'
																						: c.isForeignKey
																							? 'link-simple'
																							: 'columns'}
																					size={11}
																					class="shrink-0 {c.primaryKey
																						? 'text-method-put'
																						: c.isForeignKey
																							? 'text-acc'
																							: 'text-ink-muted'}"
																				/>
																				<span class="min-w-0 flex-1 truncate font-mono text-ink">
																					{c.name}
																				</span>
																				<span class="shrink-0 font-mono">
																					{c.type}{c.length ? `(${c.length})` : ''}
																				</span>
																			</div>
																		{/each}
																		{#if tbl.indexes.length > 0}
																			<div class="mt-0.5 px-1 pt-0.5 text-ink-muted">
																				Indexes ({tbl.indexes.length}):
																				<span class="font-mono">
																					{tbl.indexes.map((i) => i.name).join(', ')}
																				</span>
																			</div>
																		{/if}
																	</div>
																{/if}
															</div>
														{/each}
													</div>
												{/if}
											</div>

											<!-- Views folder -->
											{#if matchedViews.length > 0}
												<div>
													<button
														type="button"
														class="flex w-full items-center gap-1.5 rounded-r1 px-1.5 py-0.5 text-left text-ink-muted hover:bg-hover hover:text-ink"
														onclick={() => explorer.toggleNode(viewsKey)}
													>
														<PhIcon
															name="caret-right"
															size={10}
															class="shrink-0 transition-transform duration-150 ease-ui {isExpanded(viewsKey) ? 'rotate-90' : ''}"
														/>
														<PhIcon name="eye" size={12} class="shrink-0" />
														<span class="flex-1 truncate">Views</span>
														<span class="font-mono text-method tabular-nums">{matchedViews.length}</span>
													</button>

													{#if isExpanded(viewsKey)}
														<div class="ml-3 space-y-0.5">
															{#each matchedViews as vw (vw.name)}
																{@const isActiveView =
																	explorer.activeTab?.kind === 'view' &&
																	explorer.activeTab.connectionId === conn.id &&
																	explorer.activeTab.database === db.name &&
																	explorer.activeTab.objectName === vw.name}
																<div
																	class="row-reveal flex items-center gap-1 rounded-r1 px-1.5 py-0.5 transition-colors {isActiveView
																		? 'bg-sel text-ink'
																		: 'hover:bg-hover'}"
																>
																	<button
																		type="button"
																		class="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
																		onclick={() => explorer.openViewTab(conn.id, db.name, vw.name)}
																	>
																		<PhIcon name="eyeglasses" size={13} class="shrink-0 text-ink-muted" />
																		<span class="min-w-0 flex-1 truncate font-mono text-ink">
																			{vw.name}
																		</span>
																	</button>
																	<Button
																		variant="ghost"
																		size="xs"
																		iconOnly
																		class="row-action shrink-0"
																		aria-label="View options"
																		tooltip="View options"
																		onclick={(e) =>
																			openContextMenu(e, `menu-view:${conn.id}:${db.name}:${vw.name}`)}
																	>
																		<PhIcon name="dots-three" size={14} />
																	</Button>
																</div>

																{#if menuOpenKey === `menu-view:${conn.id}:${db.name}:${vw.name}`}
																	<PopoverMenu open={true} position={menuPos} widthClass="w-44" ariaLabel="View options">
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				void explorer.openViewTab(conn.id, db.name, vw.name);
																			}}
																		>
																			<PhIcon name="table" size={14} class="text-ink-muted" />
																			<span>Open view data</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.openDdlForObject(conn.id, db.name, 'view', vw.name);
																			}}
																		>
																			<PhIcon name="code" size={14} class="text-ink-muted" />
																			<span>View DDL</span>
																		</button>
																		<button
																			type="button"
																			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-colors duration-100 ease-ui hover:bg-hover"
																			onclick={() => {
																				closeMenu();
																				explorer.requestDropView(conn.id, db.name, vw.name);
																			}}
																		>
																			<PhIcon name="trash" size={14} />
																			<span>Drop view</span>
																		</button>
																	</PopoverMenu>
																{/if}
															{/each}
														</div>
													{/if}
												</div>
											{/if}

											<!-- Routines & Other Objects -->
											{#if matchedRoutines.length > 0}
												<div>
													<button
														type="button"
														class="flex w-full items-center gap-1.5 rounded-r1 px-1.5 py-0.5 text-left text-ink-muted hover:bg-hover hover:text-ink"
														onclick={() => explorer.toggleNode(routinesKey)}
													>
														<PhIcon
															name="caret-right"
															size={10}
															class="shrink-0 transition-transform duration-150 ease-ui {isExpanded(routinesKey) ? 'rotate-90' : ''}"
														/>
														<PhIcon name="function" size={12} class="shrink-0" />
														<span class="flex-1 truncate">Routines & Objects</span>
														<span class="font-mono text-method tabular-nums">{matchedRoutines.length}</span>
													</button>

													{#if isExpanded(routinesKey)}
														<div class="ml-3 space-y-0.5">
															{#each matchedRoutines as rt (rt.name)}
																<button
																	type="button"
																	class="flex w-full items-center gap-1.5 rounded-r1 px-1.5 py-1 text-left hover:bg-hover"
																	onclick={() =>
																		explorer.openDdlForObject(conn.id, db.name, 'routine', rt.name)}
																>
																	<PhIcon
																		name={rt.kind === 'trigger'
																			? 'lightning'
																			: rt.kind === 'sequence'
																				? 'list-numbers'
																				: 'function'}
																		size={12}
																		class="shrink-0 text-ink-muted"
																	/>
																	<span class="min-w-0 flex-1 truncate font-mono text-ink">
																		{rt.name}
																	</span>
																	<span class="shrink-0 text-method text-ink-muted">{rt.kind}</span>
																</button>
															{/each}
														</div>
													{/if}
												</div>
											{/if}
											{/if}
										</div>
									{/if}
								</div>
							{/each}
						{/if}
					</div>
				{/if}
			</div>
		{/each}

		<!-- Custom Local "Froms" (virtual joins/queries saved on FS) -->
		<div class="mt-2 pt-2 shadow-inset-top">
			<div class="flex items-center justify-between px-1.5 py-1">
				<button
					type="button"
					class="flex items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-ink"
					onclick={() => explorer.toggleNode('section:custom_froms')}
				>
					<PhIcon
						name="caret-right"
						size={10}
						class="transition-transform duration-150 ease-ui {isExpanded('section:custom_froms') ? 'rotate-90' : ''}"
					/>
					<span>Custom Froms</span>
					<span class="font-mono text-method font-normal tabular-nums">
						{filteredCustomFroms.length}
					</span>
				</button>
				<Button
					variant="ghost"
					size="xs"
					iconOnly
					aria-label="New custom from"
					tooltip="New local virtual join / query"
					onclick={() => explorer.openCreateCustomFromModal()}
				>
					<PhIcon name="plus" size={13} />
				</Button>
			</div>

			{#if isExpanded('section:custom_froms')}
				<div class="space-y-0.5">
					{#if filteredCustomFroms.length === 0}
						<div class="px-2 py-1.5 text-ink-muted">No custom froms yet.</div>
					{:else}
						{#each filteredCustomFroms as cf (cf.id)}
							{@const activeCf =
								explorer.activeTab?.kind === 'custom_from' &&
								explorer.activeTab.customFromId === cf.id}
							<div
								class="row-reveal flex items-center gap-1 rounded-r1 px-1.5 py-1 transition-colors {activeCf
									? 'bg-sel text-ink'
									: 'hover:bg-hover'}"
							>
								<button
									type="button"
									class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
									onclick={() => explorer.openCustomFromTab(cf.id)}
								>
									<PhIcon
										name="git-merge"
										size={13}
										class="shrink-0 {activeCf ? 'text-acc' : 'text-ink-muted'}"
									/>
									<div class="min-w-0 flex-1">
										<div class="truncate font-mono text-ink">{cf.name}</div>
										<div class="truncate text-method text-ink-muted">
											{explorer.getConnection(cf.connectionId)?.name ?? cf.connectionId} · {cf.database}
										</div>
									</div>
								</button>
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									class="row-action shrink-0"
									aria-label="Custom from options"
									tooltip="Options"
									onclick={(e) => openContextMenu(e, `menu-cf:${cf.id}`)}
								>
									<PhIcon name="dots-three" size={14} />
								</Button>
							</div>

							{#if menuOpenKey === `menu-cf:${cf.id}`}
								<PopoverMenu open={true} position={menuPos} widthClass="w-44" ariaLabel="Custom from options">
									<button
										type="button"
										class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
										onclick={() => {
											closeMenu();
											void explorer.openCustomFromTab(cf.id);
										}}
									>
										<PhIcon name="table" size={14} class="text-ink-muted" />
										<span>Open as table</span>
									</button>
									<button
										type="button"
										class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
										onclick={() => {
											closeMenu();
											explorer.openEditCustomFromModal(cf.id);
										}}
									>
										<PhIcon name="pencil-simple" size={14} class="text-ink-muted" />
										<span>Edit query…</span>
									</button>
									<button
										type="button"
										class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover"
										onclick={() => {
											closeMenu();
											explorer.openDdlForObject(cf.connectionId, cf.database, 'custom_from', cf.name, cf.id);
										}}
									>
										<PhIcon name="code" size={14} class="text-ink-muted" />
										<span>View SQL</span>
									</button>
									<button
										type="button"
										class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-danger transition-colors duration-100 ease-ui hover:bg-hover"
										onclick={() => {
											closeMenu();
											explorer.requestDeleteCustomFrom(cf.id);
										}}
									>
										<PhIcon name="trash" size={14} />
										<span>Delete</span>
									</button>
								</PopoverMenu>
							{/if}
						{/each}
					{/if}
				</div>
			{/if}
		</div>

		<!-- Saved SQL Queries -->
		<div class="mt-2 pt-2 shadow-inset-top">
			<div class="flex items-center justify-between px-1.5 py-1">
				<button
					type="button"
					class="flex items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-ink"
					onclick={() => explorer.toggleNode('section:saved_queries')}
				>
					<PhIcon
						name="caret-right"
						size={10}
						class="transition-transform duration-150 ease-ui {isExpanded('section:saved_queries') ? 'rotate-90' : ''}"
					/>
					<span>Saved Queries</span>
					<span class="font-mono text-method font-normal tabular-nums">
						{filteredSavedQueries.length}
					</span>
				</button>
				<Button
					variant="ghost"
					size="xs"
					iconOnly
					aria-label="New SQL console"
					tooltip="New SQL console"
					onclick={() => explorer.openConsoleTab()}
				>
					<PhIcon name="plus" size={13} />
				</Button>
			</div>

			{#if isExpanded('section:saved_queries')}
				<div class="space-y-0.5">
					{#each filteredSavedQueries as sq (sq.id)}
						{@const isQueued = store.isExportQueued(sq.id)}
						<div class="row-reveal flex items-center gap-1 rounded-r1 px-1.5 py-1 hover:bg-hover">
							<button
								type="button"
								class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
								onclick={() => explorer.openConsoleTab({ savedQuery: sq })}
							>
								<PhIcon name="file-sql" size={13} class="shrink-0 text-ink-muted" />
								<span class="min-w-0 flex-1 truncate text-ink">{sq.name}</span>
							</button>
							<Button
								variant="ghost"
								size="xs"
								iconOnly
								class="shrink-0 {isQueued ? 'text-acc opacity-100' : 'row-action text-ink-muted'}"
								aria-label={isQueued
									? `Remove ${sq.name} from XLSX workbook`
									: `Add ${sq.name} to XLSX workbook`}
								aria-pressed={isQueued}
								tooltip={isQueued ? 'Remove from XLSX workbook' : 'Add to XLSX workbook'}
								onclick={() => store.toggleExportBundleItem(sq)}
							>
								<PhIcon name="file-xls" activeName="check-square" active={isQueued} size={13} />
							</Button>
							<Button
								variant="ghost"
								size="xs"
								iconOnly
								class="row-action shrink-0 text-ink-muted"
								aria-label="Duplicate {sq.name}"
								tooltip="Duplicate query"
								onclick={() => void explorer.duplicateSavedQuery(sq.id)}
							>
								<PhIcon name="copy" size={12} />
							</Button>
							<Button
								variant="ghost"
								size="xs"
								iconOnly
								danger
								class="row-action shrink-0"
								aria-label="Delete saved query"
								tooltip="Delete saved query"
								onclick={() => {
									if (store.isExportQueued(sq.id)) {
										store.toggleExportBundleItem(sq);
									}
									void explorer.deleteSavedQuery(sq.id);
								}}
							>
								<PhIcon name="x" size={12} />
							</Button>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#snippet footer()}
		{#if store.exportBundle.length > 0}
			<div class="flex max-h-56 shrink-0 flex-col overflow-hidden shadow-inset-top">
				<div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
					<span class="font-semibold text-ink-muted tabular-nums">
						XLSX Workbook ({store.exportBundle.length})
					</span>
					<div class="flex items-center gap-1">
						<Button
							variant="ghost"
							size="xs"
							class="!px-1.5 text-ink-muted"
							onclick={() => store.clearExportBundle()}
						>
							Clear
						</Button>
						<Button
							variant="primary"
							size="xs"
							disabled={store.exportRunning}
							onclick={() => void store.runExplorerBundleExport()}
						>
							<PhIcon name="file-xls" size={12} />
							<span>{store.exportRunning ? 'Exporting…' : 'Export'}</span>
						</Button>
					</div>
				</div>
				<div class="min-h-0 flex-1 space-y-1.5 overflow-auto px-2 pb-2">
					{#each store.exportBundle as item (item.queryId)}
						{@const qItem = explorer.savedQueries.find((x) => x.id === item.queryId)}
						{#if qItem}
							<div class="rounded-r1 bg-sheet p-1.5 shadow-elev-s">
								<div class="mb-1 flex items-center justify-between gap-1 text-xs">
									<span class="truncate font-medium text-ink">{qItem.name}</span>
									<button
										type="button"
										class="relative grid h-5 w-5 shrink-0 place-items-center rounded text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.95] after:absolute after:-inset-1.5"
										aria-label="Remove {qItem.name}"
										onclick={() => store.toggleExportBundleItem(qItem)}
									>
										<PhIcon name="x" size={12} />
									</button>
								</div>
								<Input
									size="sm"
									aria-label="Sheet name for {qItem.name}"
									placeholder="Sheet name"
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
</ResizableContainer>
