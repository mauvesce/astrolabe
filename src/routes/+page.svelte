<script lang="ts">
	import ActiveConnectionsModal from '$lib/components/ActiveConnectionsModal.svelte';
	import AiPromptsModal from '$lib/components/AiPromptsModal.svelte';
	import ApiImportModal from '$lib/components/ApiImportModal.svelte';
	import CommandModeView from '$lib/components/CommandModeView.svelte';
	import CredentialsView from '$lib/components/CredentialsView.svelte';
	import DbExplorerView from '$lib/components/db-explorer/DbExplorerView.svelte';
	import DbImporterView from '$lib/components/DbImporterView.svelte';
	import DbMigrationView from '$lib/components/DbMigrationView.svelte';
	import DbWorkspaceModal from '$lib/components/DbWorkspaceModal.svelte';
	import ExplorerView from '$lib/components/ExplorerView.svelte';
	import GlobalCommandPalette from '$lib/components/GlobalCommandPalette.svelte';
	import ImportModal from '$lib/components/ImportModal.svelte';
	import ScenariosView from '$lib/components/ScenariosView.svelte';
	import SettingsModal from '$lib/components/SettingsModal.svelte';
	import SqlExportProgressModal from '$lib/components/SqlExportProgressModal.svelte';
	import SyncProgressModal from '$lib/components/SyncProgressModal.svelte';
	import SyncView from '$lib/components/SyncView.svelte';
	import ThemeEditorDrawer from '$lib/components/ThemeEditorDrawer.svelte';
	import TooltipLayer from '$lib/components/TooltipLayer.svelte';
	import UpdateBanner from '$lib/components/UpdateBanner.svelte';
	import UpdateModal from '$lib/components/UpdateModal.svelte';
	import WorkspaceSetupModal from '$lib/components/WorkspaceSetupModal.svelte';
	import { NavRail, type NavRailItem } from '$lib/components/ui';
	import { m } from '$lib/paraglide/messages';
	import { getLocale, setLocale as setParaglideLocale } from '$lib/paraglide/runtime';
	import { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { ApiTab, AppMode, DbConnection, DbTab } from '$lib/types/workspace';
	import { buildFontFamilyValue, buildThemeStyleSheet } from '$lib/utils/themes';
	import { onMount, untrack } from 'svelte';
	import type { PageData } from './$types';

	function withHint(label: string, hint: string): string {
		return hint ? `${label} (${hint})` : label;
	}

	const apiTabOrder: ApiTab[] = ['explorer', 'scenarios', 'credentials'];
	const dbTabOrder: DbTab[] = ['explorer', 'migration', 'importer'];

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	const store = new WorkspaceStore();
	untrack(() => {
		store.init(data.workspace, data.uiState);
		store.initThemes(data.themes, data.themesDir);
		const savedLocale = data.workspace.settings.locale;
		if (savedLocale && getLocale() !== savedLocale) {
			setParaglideLocale(savedLocale, { reload: false });
		}
	});

	let activeThemeStyleTag = $derived.by(() => {
		const parts: string[] = [];
		const current = store.effectiveTheme;
		if (current) {
			const css = buildThemeStyleSheet(current, Boolean(store.previewTheme));
			if (css) parts.push(css);
		}
		const sansVal = buildFontFamilyValue(store.data.settings.fontSans, 'sans');
		const monoVal = buildFontFamilyValue(store.data.settings.fontMono, 'mono');
		if (sansVal || monoVal) {
			const decls = [
				sansVal ? `\t--font-sans: ${sansVal};` : '',
				monoVal ? `\t--font-mono: ${monoVal};` : ''
			]
				.filter(Boolean)
				.join('\n');
			parts.push(`:root[data-theme] {\n${decls}\n}`);
		}
		if (parts.length === 0) return '';
		return `<${'style'} id="astrolabe-custom-theme">${parts.join('\n')}</${'style'}>`;
	});

	let hashReady = $state<boolean>(false);
	let workspaceStorageReady = $state<boolean>(false);
	let syncingFromHash = false;

	onMount(() => {
		store.restoreLastWorkspacesFromStorage();
		if (window.location.hash) {
			syncingFromHash = true;
			store.applyHash(window.location.hash);
			syncingFromHash = false;
		}
		const initialHash = store.buildHash();
		if (!window.location.hash && initialHash) {
			window.history.replaceState(null, '', initialHash);
		}
		hashReady = true;
		workspaceStorageReady = true;

		const onHashChange = () => {
			syncingFromHash = true;
			store.applyHash(window.location.hash);
			syncingFromHash = false;
		};
		const onPaletteCapture = (ev: KeyboardEvent) => {
			if (ev.defaultPrevented) return;
			// Do not hijack while the user is actively recording a custom keybind in Settings
			if (store.modal === 'settings' && store.settingsSection === 'keybinds') return;

			if (
				store.matchesKeybind(ev, 'global.commandPalette') ||
				((ev.metaKey || ev.ctrlKey) && ev.shiftKey && !ev.altKey && ev.code === 'KeyK')
			) {
				ev.preventDefault();
				ev.stopPropagation();
				store.paletteMode = store.paletteMode === 'commands' ? null : 'commands';
				return;
			}
			if (
				store.matchesKeybind(ev, 'global.quickJump') ||
				((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.code === 'KeyP')
			) {
				ev.preventDefault();
				ev.stopPropagation();
				triggerModuleQuickJump();
			}
		};
		window.addEventListener('keydown', onPaletteCapture, true);
		window.addEventListener('hashchange', onHashChange);
		void store.refreshActiveConnections();
		const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
		const updateTimer = setTimeout(() => {
			void store.updater.check(true);
		}, 2500);
		const updateInterval = setInterval(() => {
			if (document.hidden) return;
			const phase = store.updater.state.phase;
			if (phase === 'idle' || phase === 'up-to-date' || phase === 'error') {
				void store.updater.check(true);
			}
		}, UPDATE_CHECK_INTERVAL_MS);
		return () => {
			clearTimeout(updateTimer);
			clearInterval(updateInterval);
			store.updater.destroy();
			window.removeEventListener('keydown', onPaletteCapture, true);
			window.removeEventListener('hashchange', onHashChange);
		};
	});

	$effect(() => {
		if (!workspaceStorageReady) return;
		store.persistLastWorkspacesToStorage();
	});

	$effect(() => {
		const nextHash = store.buildHash();
		if (!hashReady || syncingFromHash || !nextHash) return;
		if (window.location.hash !== nextHash) {
			window.location.hash = nextHash;
		}
	});

	$effect(() => {
		const mq = window.matchMedia('(prefers-color-scheme: dark)');
		const syncSystem = () => {
			store.systemPrefersDark = mq.matches;
		};
		syncSystem();
		mq.addEventListener('change', syncSystem);
		return () => mq.removeEventListener('change', syncSystem);
	});

	$effect(() => {
		const effective = store.effectiveTheme;
		const isPreview = Boolean(store.previewTheme);
		if (effective) {
			document.documentElement.dataset.theme = effective.base;
			if (isPreview || (effective.id !== 'obsidian' && effective.id !== 'obsidian-light')) {
				document.documentElement.dataset.customTheme = effective.id;
			} else {
				delete document.documentElement.dataset.customTheme;
			}
		} else {
			delete document.documentElement.dataset.customTheme;
			document.documentElement.dataset.theme = store.systemPrefersDark ? 'dark' : 'light';
		}
	});

	$effect(() => {
		if (store.mode === 'export') {
			const dbConns = store.data.connections
				.filter((c): c is DbConnection => c.type === 'db')
				.map((c) => ({
					id: c.id,
					type: c.type,
					name: c.name,
					engine: c.engine,
					host: c.host,
					port: c.port,
					database: c.database,
					user: c.user,
					password: c.password,
					via: c.via
				}));
			untrack(() => {
				void store.dbExplorer.ensureInitialized(dbConns);
			});
		}
	});

	$effect(() => {
		const ws = store.activeExportWorkspace;
		const wsId = ws?.id || '__default__';
		const wsName = ws?.name ?? 'All Environments';
		const wsConnIds = ws?.connectionIds ? [...ws.connectionIds] : undefined;
		untrack(() => {
			store.dbExplorer.syncWorkspaceScope(wsId, wsName, wsConnIds);
		});
	});

	let modeItems = $derived<NavRailItem[]>([
		{ id: 'api', label: m.nav_api(), icon: 'globe', tooltip: withHint(m.nav_api(), store.formatKeybind('nav.modeApi')) },
		{
			id: 'command',
			label: m.nav_commands(),
			icon: 'terminal-window',
			tooltip: withHint(m.nav_commands(), store.formatKeybind('nav.modeCommand'))
		},
		{ id: 'sync', label: m.nav_sync(), icon: 'arrows-left-right', tooltip: withHint(m.nav_sync(), store.formatKeybind('nav.modeSync')) },
		{
			id: 'export',
			label: m.nav_database(),
			icon: 'database',
			tooltip: withHint(m.nav_database(), store.formatKeybind('nav.modeDatabase'))
		}
	]);

	let railFooterItems = $derived.by<NavRailItem[]>(() => {
		const items: NavRailItem[] = [];
		if (store.updater.hasUpdate) {
			const ust = store.updater.state;
			const tag = ust.release?.tag || '';
			items.push({
				id: 'update',
				label:
					ust.phase === 'downloading'
						? `Updating ${ust.percent}%`
						: ust.phase === 'ready'
							? 'Restart to update'
							: 'Update',
				icon: ust.phase === 'ready' ? 'check-circle' : 'arrow-circle-up',
				badge: ust.phase === 'downloading' ? `${ust.percent}%` : '!',
				active: store.updater.modalOpen,
				tooltip:
					ust.phase === 'downloading'
						? `Downloading ${tag} (${ust.percent}%)`
						: ust.phase === 'ready'
							? `Update ${tag} ready to install on close`
							: `Update ${tag} available`
			});
		}
		const activeConnCount = store.activeConnections.length + store.activeDbConnections.length;
		items.push(
			{
				id: 'command-palette',
				label: m.nav_command_palette(),
				icon: 'command',
				active: store.paletteMode === 'commands',
				tooltip: withHint(m.nav_command_palette(), store.formatKeybind('global.commandPalette'))
			},
			{
				id: 'ai-prompts',
				label: m.nav_ai_prompts(),
				icon: 'sparkle',
				active: store.modal === 'ai-prompts',
				tooltip: withHint(m.nav_ai_prompts(), store.formatKeybind('global.openAiPrompts'))
			},
			{
				id: 'connections',
				label: m.nav_active_connections(),
				icon: 'plugs-connected',
				badge: activeConnCount > 0 ? activeConnCount : undefined,
				active: store.modal === 'connections',
				tooltip: withHint(
					activeConnCount > 0 ? `Active connections (${activeConnCount})` : 'Active connections',
					store.formatKeybind('global.openConnections')
				)
			},
			{
				id: 'settings',
				label: 'Settings',
				icon: 'sliders-horizontal',
				active: store.modal === 'settings',
				tooltip: withHint('Settings', store.formatKeybind('global.openSettings'))
			}
		);
		return items;
	});

	function focusActiveSearchInput(): boolean {
		const candidates = Array.from(
			document.querySelectorAll<HTMLInputElement>(
				'main input[aria-label*="Search" i], main input[aria-label*="Filter" i], aside input[aria-label*="Search" i], aside input[aria-label*="Filter" i]'
			)
		);
		const visible = candidates.find((el) => !el.disabled && el.offsetParent !== null);
		if (visible) {
			visible.focus();
			visible.select();
			return true;
		}
		return false;
	}

	function cycleSubTab(delta: 1 | -1) {
		if (store.mode === 'api') {
			const idx = apiTabOrder.indexOf(store.tab);
			store.tab = apiTabOrder[(idx + delta + apiTabOrder.length) % apiTabOrder.length];
		} else if (store.mode === 'export') {
			const idx = dbTabOrder.indexOf(store.dbTab);
			store.dbTab = dbTabOrder[(idx + delta + dbTabOrder.length) % dbTabOrder.length];
		}
	}

	function triggerModuleQuickJump() {
		if (store.mode === 'export' && store.dbTab === 'explorer') {
			store.paletteMode = store.paletteMode === 'tables' ? null : 'tables';
			return;
		}
		if (store.mode === 'api' && store.tab === 'explorer') {
			store.sidebarCollapsed.explorer = false;
			store.quickJumpTrigger += 1;
			return;
		}
		if (store.mode === 'command') {
			store.sidebarCollapsed.command = false;
			store.quickJumpTrigger += 1;
			return;
		}
		if (store.mode === 'sync') {
			store.quickJumpTrigger += 1;
			return;
		}
		if (!focusActiveSearchInput() && store.mode === 'export') {
			store.paletteMode = store.paletteMode === 'tables' ? null : 'tables';
		}
	}

	function handleKeydown(ev: KeyboardEvent) {
		if (ev.key === 'Escape' && !ev.defaultPrevented && store.paletteMode !== null) {
			store.paletteMode = null;
			return;
		}
		if (ev.key === 'Escape' && !ev.defaultPrevented && store.exportSettingsModalOpen) {
			store.exportSettingsModalOpen = false;
			return;
		}
		if (ev.key === 'Escape' && !ev.defaultPrevented && store.exportProgressModalOpen && !store.exportRunning) {
			store.exportProgressModalOpen = false;
			return;
		}
		if (ev.key === 'Escape' && !ev.defaultPrevented && store.syncProgressModalOpen && !store.syncPushing) {
			store.syncProgressModalOpen = false;
			return;
		}
		if (ev.key === 'Escape' && !ev.defaultPrevented && store.updater.modalOpen) {
			store.updater.closeModal();
			return;
		}
		if (ev.key === 'Escape' && !ev.defaultPrevented && store.modal) {
			store.modal = null;
			return;
		}

		// Global modal toggles
		if (store.matchesKeybind(ev, 'global.openSettings')) {
			ev.preventDefault();
			store.modal = store.modal === 'settings' ? null : 'settings';
			return;
		}
		if (store.matchesKeybind(ev, 'global.openConnections')) {
			ev.preventDefault();
			store.modal = store.modal === 'connections' ? null : 'connections';
			return;
		}
		if (store.matchesKeybind(ev, 'global.openAiPrompts')) {
			ev.preventDefault();
			store.modal = store.modal === 'ai-prompts' ? null : 'ai-prompts';
			return;
		}

		if (store.modal || store.updater.modalOpen || store.paletteMode !== null || store.themeEditor) return;

		// Workspace mode navigation
		if (store.matchesKeybind(ev, 'nav.modeApi')) {
			ev.preventDefault();
			store.mode = 'api';
			return;
		}
		if (store.matchesKeybind(ev, 'nav.modeCommand')) {
			ev.preventDefault();
			store.mode = 'command';
			return;
		}
		if (store.matchesKeybind(ev, 'nav.modeSync')) {
			ev.preventDefault();
			store.mode = 'sync';
			return;
		}
		if (store.matchesKeybind(ev, 'nav.modeDatabase')) {
			ev.preventDefault();
			store.mode = 'export';
			return;
		}

		// Sidebar & sub-tab navigation
		if (store.matchesKeybind(ev, 'nav.toggleSidebar')) {
			ev.preventDefault();
			store.toggleActiveSidebar();
			return;
		}
		if (store.matchesKeybind(ev, 'nav.prevSubTab')) {
			ev.preventDefault();
			cycleSubTab(-1);
			return;
		}
		if (store.matchesKeybind(ev, 'nav.nextSubTab')) {
			ev.preventDefault();
			cycleSubTab(1);
			return;
		}
		if (store.matchesKeybind(ev, 'nav.focusSearch')) {
			if (focusActiveSearchInput()) {
				ev.preventDefault();
			}
			return;
		}

		// Primary execution action
		if (store.matchesKeybind(ev, 'action.runPrimary')) {
			if (store.mode === 'api' && store.tab === 'explorer' && !store.responseLoading) {
				ev.preventDefault();
				void store.sendRequest();
			} else if (store.mode === 'command' && !store.commandRunning) {
				ev.preventDefault();
				void store.runCommand();
			}
		}
	}

	let activeViewKey = $derived(
		store.mode === 'api'
			? `${store.mode}:${store.tab}`
			: store.mode === 'export'
				? `${store.mode}:${store.dbTab}`
				: store.mode
	);
</script>

<svelte:head>
	{#if activeThemeStyleTag}
		{@html activeThemeStyleTag}
	{/if}
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div class="flex min-h-0 flex-1 gap-2.5 overflow-hidden bg-canvas p-2.5">
	<NavRail
		items={modeItems}
		value={store.mode}
		ariaLabel={m.nav_workspace_mode()}
		onChange={(id) => (store.mode = id as AppMode)}
		footerItems={railFooterItems}
		onFooterClick={(id) => {
			if (id === 'command-palette') {
				store.paletteMode = store.paletteMode === 'commands' ? null : 'commands';
			} else if (id === 'update') {
				store.updater.openModal();
			} else {
				store.modal = id as 'connections' | 'settings' | 'ai-prompts';
			}
		}}
	/>

	<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
		{#key activeViewKey}
			<div class="flex min-h-0 flex-1 flex-col">
				{#if store.mode === 'command'}
					<CommandModeView {store} />
				{:else if store.mode === 'sync'}
					<SyncView {store} />
				{:else if store.mode === 'export'}
					{#if store.dbTab === 'migration'}
						<DbMigrationView {store} />
					{:else if store.dbTab === 'importer'}
						<DbImporterView {store} />
					{:else}
						<DbExplorerView {store} />
					{/if}
				{:else if store.tab === 'explorer'}
					<ExplorerView {store} />
				{:else if store.tab === 'credentials'}
					<CredentialsView {store} />
				{:else}
					<ScenariosView {store} />
				{/if}
			</div>
		{/key}
	</div>
</div>

{#if store.modal === 'settings'}
	<SettingsModal {store} onClose={() => (store.modal = null)} />
{:else if store.modal === 'connections'}
	<ActiveConnectionsModal {store} onClose={() => (store.modal = null)} />
{:else if store.modal === 'ai-prompts'}
	<AiPromptsModal {store} onClose={() => (store.modal = null)} />
{:else if store.modal === 'import'}
	<ImportModal
		onClose={() => (store.modal = null)}
		onImport={(payload) => {
			store.response = payload;
			store.filter = '';
			store.modal = null;
			store.mode = 'api';
			store.tab = 'explorer';
		}}
	/>
{:else if store.modal === 'api-import'}
	<ApiImportModal
		{store}
		initialKind={store.importKind}
		onClose={() => (store.modal = null)}
	/>
{/if}

{#if store.syncProgressModalOpen}
	<SyncProgressModal {store} onClose={() => (store.syncProgressModalOpen = false)} />
{/if}

{#if store.exportProgressModalOpen}
	<SqlExportProgressModal {store} onClose={() => (store.exportProgressModalOpen = false)} />
{/if}

{#if store.themeEditor}
	<ThemeEditorDrawer
		{store}
		mode={store.themeEditor.mode}
		initialTheme={store.themeEditor.theme}
		onClose={() => (store.themeEditor = null)}
		onBackToSettings={store.themeEditor.returnToSettings
			? () => {
					store.themeEditor = null;
					setTimeout(() => {
						store.settingsSection = 'general';
						store.modal = 'settings';
					}, 120);
				}
			: undefined}
	/>
{/if}

<DbWorkspaceModal {store} />

<WorkspaceSetupModal {store} />

<UpdateBanner updater={store.updater} />

<UpdateModal updater={store.updater} />

<GlobalCommandPalette {store} />

<TooltipLayer />
