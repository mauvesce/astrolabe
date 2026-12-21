<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import { CommandPalette, type CommandPaletteItem } from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let explorer = $derived(store.dbExplorer);
	let isOpen = $derived(store.paletteMode !== null);
	let isTableMode = $derived(store.paletteMode === 'tables');

	// Tables, Views & Custom FROMs in the active DB workspace (Mod+K)
	let tableItems = $derived.by((): CommandPaletteItem[] => {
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

		for (const sq of explorer.workspaceSavedQueries) {
			const connName = explorer.getConnection(sq.connectionId)?.name ?? sq.connectionId;
			list.push({
				id: `saved_query::${sq.id}`,
				label: sq.name,
				pathSegments: ['query', connName, sq.database, sq.name].filter(Boolean) as string[],
				category: 'Saved Query',
				icon: 'file-sql',
				meta: sq.database || connName,
				keywords: 'sql query saved console'
			});
		}

		return list;
	});

	// Actions, Navigation, Workspaces & Site Items (Mod+Shift+K)
	let commandItems = $derived.by((): CommandPaletteItem[] => {
		const list: CommandPaletteItem[] = [];
		const activeDbTab =
			store.mode === 'export' && store.dbTab === 'explorer' ? explorer.activeTab : undefined;

		// 1. Active DB Explorer tab actions (Export, DDL, Schema, Open in Console, etc.)
		if (activeDbTab) {
			list.push(
				{
					id: 'act::db.export',
					label: `Export Data · ${activeDbTab.kind === 'console' ? activeDbTab.title : activeDbTab.objectName}`,
					pathSegments: ['Database', 'Export Data'],
					category: 'Action',
					icon: 'export',
					keywords: 'export csv xlsx excel json zip download',
					isCommand: true
				},
				{
					id: 'act::db.exportSettings',
					label: `Export Settings · ${activeDbTab.kind === 'console' ? activeDbTab.title : activeDbTab.objectName}`,
					pathSegments: ['Database', 'Export Settings'],
					category: 'Action',
					icon: 'sliders-horizontal',
					keywords: 'export configure format limit zip columns',
					isCommand: true
				}
			);

			if (activeDbTab.kind === 'table') {
				list.push(
					{
						id: 'act::db.modifySchema',
						label: `Modify Schema · ${activeDbTab.objectName}`,
						pathSegments: ['Database', activeDbTab.objectName, 'Modify Schema'],
						category: 'Action',
						icon: 'pencil-simple-line',
						keywords: 'alter table columns indexes constraints schema',
						isCommand: true
					},
					{
						id: 'act::db.openInConsole',
						label: `Open ${activeDbTab.objectName} in SQL Console`,
						pathSegments: ['Database', activeDbTab.objectName, 'Open in Console'],
						category: 'Action',
						icon: 'terminal',
						keywords: 'sql select query console editor',
						isCommand: true
					}
				);
			}

			if (activeDbTab.kind !== 'console') {
				list.push(
					{
						id: 'act::db.viewDdl',
						label: `View DDL · ${activeDbTab.objectName}`,
						pathSegments: ['Database', activeDbTab.objectName, 'View DDL'],
						category: 'Action',
						icon: 'code',
						keywords: 'create table definition sql schema ddl',
						isCommand: true
					},
					{
						id: 'act::db.previewSql',
						label: `Preview SQL · ${activeDbTab.objectName}`,
						pathSegments: ['Database', activeDbTab.objectName, 'Preview SQL'],
						category: 'Action',
						icon: 'eye',
						keywords: 'executed staged sql query preview',
						isCommand: true
					},
					{
						id: 'act::db.toggleInspector',
						label: 'Toggle Record Inspector',
						pathSegments: ['Database', activeDbTab.objectName, 'Record Inspector'],
						category: 'Action',
						icon: 'sidebar-simple',
						keywords: 'inspect row cell json drawer detail',
						isCommand: true
					},
					{
						id: 'act::db.refreshTab',
						label: `Refresh ${activeDbTab.objectName}`,
						pathSegments: ['Database', activeDbTab.objectName, 'Refresh'],
						category: 'Action',
						icon: 'arrows-clockwise',
						keywords: 'reload query fetch data',
						isCommand: true
					}
				);
			}

			list.push(
				{
					id: 'act::db.newConsole',
					label: 'New SQL Console',
					pathSegments: ['Database', 'New SQL Console'],
					category: 'Action',
					icon: 'terminal',
					shortcut: store.formatKeybind('db.newConsole') || undefined,
					keywords: 'sql query console tab scratchpad',
					isCommand: true
				},
				{
					id: 'act::db.toggleHistory',
					label: 'Toggle Query History',
					pathSegments: ['Database', 'Toggle Query History'],
					category: 'Action',
					icon: 'clock-counter-clockwise',
					shortcut: store.formatKeybind('db.toggleHistory') || undefined,
					keywords: 'history log executed queries',
					isCommand: true
				},
				{
					id: 'act::db.newCustomFrom',
					label: 'New Custom From',
					pathSegments: ['Database', 'New Custom From'],
					category: 'Action',
					icon: 'git-merge',
					keywords: 'join virtual view custom from query',
					isCommand: true
				}
			);
		}

		// 2. Navigation (Modes & Sub-tabs)
		list.push(
			{
				id: 'nav::api.explorer',
				label: 'API Explorer',
				pathSegments: ['Mode', 'API', 'Explorer'],
				category: 'Navigation',
				icon: 'globe',
				shortcut: store.formatKeybind('nav.modeApi') || undefined,
				keywords: 'http rest request endpoints',
				isCommand: true
			},
			{
				id: 'nav::api.scenarios',
				label: 'API Scenarios',
				pathSegments: ['Mode', 'API', 'Scenarios'],
				category: 'Navigation',
				icon: 'flow-arrow',
				keywords: 'flows tests chains multi-step',
				isCommand: true
			},
			{
				id: 'nav::api.credentials',
				label: 'API Credentials',
				pathSegments: ['Mode', 'API', 'Credentials'],
				category: 'Navigation',
				icon: 'key',
				keywords: 'auth tokens oauth headers secrets',
				isCommand: true
			},
			{
				id: 'nav::command',
				label: 'Command Scripts',
				pathSegments: ['Mode', 'Command'],
				category: 'Navigation',
				icon: 'terminal-window',
				shortcut: store.formatKeybind('nav.modeCommand') || undefined,
				keywords: 'cli scripts runner node helpers',
				isCommand: true
			},
			{
				id: 'nav::sync',
				label: 'Directory Sync',
				pathSegments: ['Mode', 'Sync'],
				category: 'Navigation',
				icon: 'arrows-left-right',
				shortcut: store.formatKeybind('nav.modeSync') || undefined,
				keywords: 'diff sftp ssh files compare push pull',
				isCommand: true
			},
			{
				id: 'nav::db.explorer',
				label: 'Database Explorer',
				pathSegments: ['Mode', 'Database', 'Explorer'],
				category: 'Navigation',
				icon: 'database',
				shortcut: store.formatKeybind('nav.modeDatabase') || undefined,
				keywords: 'sql tables views postgres mysql mssql',
				isCommand: true
			},
			{
				id: 'nav::db.migration',
				label: m.palette_nav_db_migration(),
				pathSegments: ['Mode', m.nav_database(), m.ws_tab_migration()],
				category: 'Navigation',
				icon: 'git-diff',
				keywords: 'schema compare diff migrate',
				isCommand: true
			},
			{
				id: 'nav::db.importer',
				label: m.palette_nav_db_importer(),
				pathSegments: ['Mode', m.nav_database(), m.ws_tab_importer()],
				category: 'Navigation',
				icon: 'upload-simple',
				keywords: 'csv xlsx excel import insert bulk',
				isCommand: true
			}
		);

		// 3. Global Actions
		list.push(
			{
				id: 'act::openQuickJump',
				label: m.palette_act_quick_jump(),
				pathSegments: [m.nav_database(), 'Quick Jump'],
				category: 'Action',
				icon: 'table',
				shortcut: store.formatKeybind('global.quickJump') || undefined,
				keywords: 'search tables views database',
				isCommand: true
			},
			{
				id: 'act::openSettings',
				label: m.palette_act_open_settings(),
				pathSegments: [m.settings_title()],
				category: 'Action',
				icon: 'sliders-horizontal',
				shortcut: store.formatKeybind('global.openSettings') || undefined,
				keywords: 'preferences config options configuracion',
				isCommand: true
			},
			{
				id: 'act::openKeybinds',
				label: m.palette_act_keybinds(),
				pathSegments: [m.settings_title(), m.settings_nav_keybinds()],
				category: 'Action',
				icon: 'keyboard',
				keywords: 'shortcuts hotkeys bindings keymap atajos',
				isCommand: true
			},
			{
				id: 'act::openConnectionsSettings',
				label: m.palette_act_manage_conns(),
				pathSegments: [m.settings_title(), m.settings_nav_connections()],
				category: 'Action',
				icon: 'database',
				keywords: 'configure database ssh tunnels hosts conexiones',
				isCommand: true
			},
			{
				id: 'act::openActiveConnections',
				label: m.palette_act_active_conns(),
				pathSegments: [m.nav_active_connections()],
				category: 'Action',
				icon: 'plugs-connected',
				shortcut: store.formatKeybind('global.openConnections') || undefined,
				keywords: 'live sessions tunnels disconnect sesiones',
				isCommand: true
			},
			{
				id: 'act::openAiPrompts',
				label: m.palette_act_ai_prompts(),
				pathSegments: [m.nav_ai_prompts()],
				category: 'Action',
				icon: 'sparkle',
				shortcut: store.formatKeybind('global.openAiPrompts') || undefined,
				keywords: 'llm assistant context instructions',
				isCommand: true
			},
			{
				id: 'act::toggleSidebar',
				label: m.palette_act_toggle_sidebar(),
				pathSegments: ['View', m.palette_act_toggle_sidebar()],
				category: 'Action',
				icon: 'sidebar-simple',
				shortcut: store.formatKeybind('nav.toggleSidebar') || undefined,
				keywords: 'collapse expand panel hide show barra lateral',
				isCommand: true
			},
			{
				id: 'act::cycleTheme',
				label: m.palette_act_switch_theme({ name: store.activeTheme?.name ?? 'Matte Obsidian' }),
				pathSegments: [m.settings_title(), m.settings_theme_title()],
				category: 'Action',
				icon: 'moon',
				keywords: 'dark light obsidian appearance color scheme tema oscuro claro',
				isCommand: true
			},
			...store.themes.map((t) => ({
				id: `act::theme::${t.id}`,
				label: m.palette_act_theme_item({ name: t.name }),
				pathSegments: [m.settings_title(), m.settings_theme_title(), t.base === 'dark' ? m.common_dark() : m.common_light()],
				category: 'Action' as const,
				icon: 'palette',
				meta: store.activeTheme?.id === t.id ? m.common_active() : t.builtIn ? m.common_preset() : m.common_custom(),
				keywords: `theme color appearance tema ${t.base} ${t.author ?? ''} ${t.id}`,
				isCommand: true
			}))
		);

		// 4. Workspaces
		for (const api of store.data.apis) {
			list.push({
				id: `ws::api::${api.id}`,
				label: api.name,
				pathSegments: ['API Workspace', api.name],
				category: 'Workspace',
				icon: 'globe',
				meta: api.id === store.activeApi?.id ? 'active' : `${api.endpoints.length} endpoints`,
				keywords: 'api workspace'
			});
		}
		for (const ws of store.data.exportWorkspaces) {
			const connCount = ws.connectionIds?.length ?? 0;
			list.push({
				id: `ws::db::${ws.id}`,
				label: ws.name,
				pathSegments: ['DB Workspace', ws.name],
				category: 'Workspace',
				icon: 'database',
				meta: ws.id === store.activeExportWorkspace?.id ? 'active' : `${connCount} conns`,
				keywords: 'database explorer workspace'
			});
		}
		for (const sw of store.data.syncWorkspaces) {
			list.push({
				id: `ws::sync::${sw.id}`,
				label: sw.name,
				pathSegments: ['Sync Workspace', sw.name],
				category: 'Workspace',
				icon: 'arrows-left-right',
				meta: sw.id === store.activeSyncWorkspace?.id ? 'active' : undefined,
				keywords: 'sync directory workspace'
			});
		}

		// 5. Active API Endpoints & Scenarios
		const activeApi = store.activeApi;
		if (activeApi) {
			activeApi.endpoints.forEach((ep, idx) => {
				list.push({
					id: `ep::${idx}`,
					label: ep.name || ep.path,
					pathSegments: [activeApi.name, ep.method, ep.path],
					category: 'Endpoint',
					icon: 'paper-plane-tilt',
					meta: ep.method,
					keywords: `${ep.path} ${ep.method}`
				});
			});
		}
		for (const sc of store.apiScenarios) {
			list.push({
				id: `scenario::${sc.id}`,
				label: sc.name,
				pathSegments: [activeApi?.name ?? 'API', 'Scenario', sc.name],
				category: 'Scenario',
				icon: 'flow-arrow',
				meta: `${sc.steps.length} steps`,
				keywords: 'scenario flow'
			});
		}

		// 6. Command Scripts & Shared Helpers
		for (const cmd of store.data.commands) {
			list.push({
				id: `script::command::${cmd.filename}`,
				label: cmd.name || cmd.filename,
				pathSegments: ['Command', cmd.filename],
				category: 'Script',
				icon: 'terminal-window',
				keywords: cmd.filename
			});
		}
		for (const helper of store.data.sharedHelpers) {
			list.push({
				id: `script::shared::${helper.filename}`,
				label: helper.name || helper.filename,
				pathSegments: ['Shared Helper', helper.filename],
				category: 'Helper',
				icon: 'file-code',
				keywords: helper.filename
			});
		}

		return list;
	});

	function handleSelect(item: CommandPaletteItem) {
		const parts = item.id.split('::');
		const kind = parts[0];

		if (kind === 'nav') {
			const target = parts[1];
			if (target === 'api.explorer') {
				store.mode = 'api';
				store.tab = 'explorer';
			} else if (target === 'api.scenarios') {
				store.mode = 'api';
				store.tab = 'scenarios';
			} else if (target === 'api.credentials') {
				store.mode = 'api';
				store.tab = 'credentials';
			} else if (target === 'command') {
				store.mode = 'command';
			} else if (target === 'sync') {
				store.mode = 'sync';
			} else if (target === 'db.explorer') {
				store.mode = 'export';
				store.dbTab = 'explorer';
			} else if (target === 'db.migration') {
				store.mode = 'export';
				store.dbTab = 'migration';
			} else if (target === 'db.importer') {
				store.mode = 'export';
				store.dbTab = 'importer';
			}
			return;
		}

		if (kind === 'act') {
			const action = parts[1];
			const activeDbTab = explorer.activeTab;
			if (action === 'openQuickJump') {
				queueMicrotask(() => {
					store.paletteMode = 'tables';
				});
			} else if (action === 'openSettings') {
				store.modal = 'settings';
			} else if (action === 'openKeybinds') {
				store.settingsSection = 'keybinds';
				store.modal = 'settings';
			} else if (action === 'openConnectionsSettings') {
				store.settingsSection = 'connections';
				store.modal = 'settings';
			} else if (action === 'openActiveConnections') {
				store.modal = 'connections';
			} else if (action === 'openAiPrompts') {
				store.modal = 'ai-prompts';
			} else if (action === 'toggleSidebar') {
				store.toggleActiveSidebar();
			} else if (action === 'cycleTheme') {
				if (store.themes.length > 0) {
					const curId = store.activeTheme?.id;
					const idx = store.themes.findIndex((t) => t.id === curId);
					const next = store.themes[(idx + 1) % store.themes.length];
					if (next) void store.setCustomTheme(next.id);
				}
			} else if (action.startsWith('theme::')) {
				const themeId = action.slice('theme::'.length);
				void store.setCustomTheme(themeId);
			} else if (action === 'db.export' && activeDbTab) {
				store.pendingDbExportRequest = { tabId: activeDbTab.id, initialView: 'confirm' };
			} else if (action === 'db.exportSettings' && activeDbTab) {
				store.pendingDbExportRequest = { tabId: activeDbTab.id, initialView: 'settings' };
			} else if (action === 'db.newConsole') {
				store.mode = 'export';
				store.dbTab = 'explorer';
				explorer.openConsoleTab();
			} else if (action === 'db.toggleHistory') {
				store.mode = 'export';
				store.dbTab = 'explorer';
				explorer.historyOpen = !explorer.historyOpen;
			} else if (action === 'db.newCustomFrom') {
				store.mode = 'export';
				store.dbTab = 'explorer';
				explorer.openCreateCustomFromModal();
			} else if (action === 'db.modifySchema' && activeDbTab?.kind === 'table') {
				explorer.openSchemaModal(activeDbTab.connectionId, activeDbTab.database, activeDbTab.objectName);
			} else if (action === 'db.openInConsole' && activeDbTab?.kind === 'table') {
				explorer.openConsoleTab({
					connectionId: activeDbTab.connectionId,
					database: activeDbTab.database,
					sql: explorer.buildTablePreviewSql(activeDbTab.id)
				});
			} else if (action === 'db.viewDdl' && activeDbTab && activeDbTab.kind !== 'console') {
				explorer.openDdlForObject(
					activeDbTab.connectionId,
					activeDbTab.database,
					activeDbTab.kind === 'view'
						? 'view'
						: activeDbTab.kind === 'custom_from'
							? 'custom_from'
							: 'table',
					activeDbTab.objectName,
					activeDbTab.customFromId
				);
			} else if (action === 'db.previewSql' && activeDbTab) {
				explorer.openSqlPreviewModal(activeDbTab.id);
			} else if (action === 'db.toggleInspector' && activeDbTab) {
				if (explorer.inspector.open && explorer.inspector.tabId === activeDbTab.id) {
					explorer.inspector.open = false;
				} else if (activeDbTab.result && activeDbTab.result.rows.length > 0) {
					const rk = activeDbTab.selectedCell?.rowKey || activeDbTab.result.rows[0].__rowKey;
					const col = activeDbTab.selectedCell?.column || activeDbTab.result.columns[0]?.name;
					explorer.openInspector({
						tabId: activeDbTab.id,
						rowKey: rk,
						column: col,
						mode: activeDbTab.selectedCell ? 'field' : 'record'
					});
				}
			} else if (action === 'db.refreshTab' && activeDbTab) {
				void explorer.runTabQuery(activeDbTab.id, false);
			}
			return;
		}

		if (kind === 'ws') {
			const wsType = parts[1];
			const wsId = parts[2];
			if (wsType === 'api') {
				store.selectApi(wsId);
				store.mode = 'api';
			} else if (wsType === 'db') {
				store.selectExportWorkspace(wsId);
				store.mode = 'export';
			} else if (wsType === 'sync') {
				store.selectSyncWorkspace(wsId);
				store.mode = 'sync';
			}
			return;
		}

		if (kind === 'ep') {
			const idx = Number(parts[1]);
			if (!Number.isNaN(idx)) {
				store.epIndex = idx;
				store.mode = 'api';
				store.tab = 'explorer';
			}
			return;
		}

		if (kind === 'scenario') {
			store.scSel = parts[1];
			store.mode = 'api';
			store.tab = 'scenarios';
			return;
		}

		if (kind === 'script') {
			store.activeScriptKind = parts[1] === 'shared' ? 'shared' : 'command';
			store.activeScriptFilename = parts[2];
			store.mode = 'command';
			return;
		}

		if (kind === 'table') {
			store.mode = 'export';
			store.dbTab = 'explorer';
			void explorer.openTableTab(parts[1], parts[2], parts[3]);
		} else if (kind === 'view') {
			store.mode = 'export';
			store.dbTab = 'explorer';
			void explorer.openViewTab(parts[1], parts[2], parts[3]);
		} else if (kind === 'custom_from') {
			store.mode = 'export';
			store.dbTab = 'explorer';
			void explorer.openCustomFromTab(parts[1]);
		} else if (kind === 'saved_query') {
			const sq = explorer.workspaceSavedQueries.find((q) => q.id === parts[1]);
			if (sq) {
				store.mode = 'export';
				store.dbTab = 'explorer';
				explorer.openConsoleTab({ savedQuery: sq });
			}
		}
	}
</script>

<CommandPalette
	open={isOpen}
	items={isTableMode ? tableItems : commandItems}
	placeholder={isTableMode
		? 'Jump to table, view, custom from, or saved query…'
		: 'Search actions, modes, workspaces, endpoints…'}
	emptyText={isTableMode ? 'No matching tables or views.' : 'No matching actions or destinations.'}
	hintText={isTableMode
		? 'conn.db.table'
		: `${store.formatKeybind('global.quickJump') || '⌘K'} for tables`}
	ariaLabel={isTableMode ? 'Quick jump to table or view' : 'Command palette'}
	onSelect={handleSelect}
	onClose={() => (store.paletteMode = null)}
/>
