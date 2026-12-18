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
	import ImportModal from '$lib/components/ImportModal.svelte';
	import ScenariosView from '$lib/components/ScenariosView.svelte';
	import SettingsModal from '$lib/components/SettingsModal.svelte';
	import SqlExportProgressModal from '$lib/components/SqlExportProgressModal.svelte';
	import SyncProgressModal from '$lib/components/SyncProgressModal.svelte';
	import SyncView from '$lib/components/SyncView.svelte';
	import TooltipLayer from '$lib/components/TooltipLayer.svelte';
	import TopBar from '$lib/components/TopBar.svelte';
	import UpdateBanner from '$lib/components/UpdateBanner.svelte';
	import UpdateModal from '$lib/components/UpdateModal.svelte';
	import WorkspaceSetupModal from '$lib/components/WorkspaceSetupModal.svelte';
	import { NavRail, type NavRailItem } from '$lib/components/ui';
	import { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { AppMode, DbConnection } from '$lib/types/workspace';
	import { onMount, untrack } from 'svelte';
	import type { PageData } from './$types';

	const modeItems: NavRailItem[] = [
		{ id: 'api', label: 'API', icon: 'globe' },
		{ id: 'command', label: 'Command', icon: 'terminal-window' },
		{ id: 'sync', label: 'Sync', icon: 'arrows-left-right' },
		{ id: 'export', label: 'Database', icon: 'database' }
	];

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	const store = new WorkspaceStore();
	untrack(() => {
		store.init(data.workspace, data.uiState);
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
		const themeSetting = store.data.settings.theme;
		const mq = window.matchMedia('(prefers-color-scheme: dark)');

		const apply = () => {
			const resolved =
				themeSetting === 'system' ? (mq.matches ? 'dark' : 'light') : themeSetting;
			document.documentElement.dataset.theme = resolved;
		};

		apply();
		mq.addEventListener('change', apply);
		return () => mq.removeEventListener('change', apply);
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
							? `Update ${tag} ready — will install on close`
							: `Update ${tag} available`
			});
		}
		items.push(
			{
				id: 'ai-prompts',
				label: 'AI Prompts',
				icon: 'sparkle',
				active: store.modal === 'ai-prompts',
				tooltip: 'AI workspace prompts'
			},
			{
				id: 'connections',
				label: 'Connections',
				icon: 'plugs-connected',
				badge:
					store.activeConnections.length + store.activeDbConnections.length > 0
						? store.activeConnections.length + store.activeDbConnections.length
						: undefined,
				active: store.modal === 'connections',
				tooltip:
					store.activeConnections.length + store.activeDbConnections.length > 0
						? `Active connections (${store.activeConnections.length + store.activeDbConnections.length})`
						: 'Active connections'
			},
			{
				id: 'settings',
				label: 'Settings',
				icon: 'sliders-horizontal',
				active: store.modal === 'settings',
				tooltip: 'Settings'
			}
		);
		return items;
	});

	function handleKeydown(ev: KeyboardEvent) {
		if (ev.key === 'Escape' && store.exportSettingsModalOpen) {
			store.exportSettingsModalOpen = false;
			return;
		}
		if (ev.key === 'Escape' && store.exportProgressModalOpen && !store.exportRunning) {
			store.exportProgressModalOpen = false;
			return;
		}
		if (ev.key === 'Escape' && store.syncProgressModalOpen && !store.syncPushing) {
			store.syncProgressModalOpen = false;
			return;
		}
		if (ev.key === 'Escape' && store.updater.modalOpen) {
			store.updater.closeModal();
			return;
		}
		if (ev.key === 'Escape' && store.modal) {
			store.modal = null;
			return;
		}
		if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && !store.modal) {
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

<svelte:window onkeydown={handleKeydown} />

<div class="flex min-h-0 flex-1 gap-2.5 overflow-hidden bg-canvas p-2.5">
	<NavRail
		items={modeItems}
		value={store.mode}
		ariaLabel="Workspace mode"
		onChange={(id) => (store.mode = id as AppMode)}
		footerItems={railFooterItems}
		onFooterClick={(id) => {
			if (id === 'update') {
				store.updater.openModal();
			} else {
				store.modal = id as 'connections' | 'settings' | 'ai-prompts';
			}
		}}
	/>

	<div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
		<TopBar {store} />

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

<DbWorkspaceModal {store} />

<WorkspaceSetupModal {store} />

<UpdateBanner updater={store.updater} />

<UpdateModal updater={store.updater} />

<TooltipLayer />
