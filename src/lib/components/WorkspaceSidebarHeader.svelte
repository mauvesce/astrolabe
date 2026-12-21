<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { ApiTab, DbTab } from '$lib/types/workspace';
	import ApiConfigModal from './ApiConfigModal.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, IconTabSwitcher, Select, type IconTabItem, type SelectOption } from './ui';

	interface Props {
		store: WorkspaceStore;
		layout?: 'sidebar' | 'inline';
		onOpenSyncSettings?: () => void;
		class?: string;
	}

	let {
		store,
		layout = 'sidebar',
		onOpenSyncSettings,
		class: extraClass = ''
	}: Props = $props();

	let apiConfigOpen = $state<boolean>(false);

	const apiTabs: IconTabItem[] = [
		{ id: 'explorer', label: m.ws_tab_explorer(), icon: 'compass' },
		{ id: 'scenarios', label: m.ws_tab_scenarios(), icon: 'git-branch' },
		{ id: 'credentials', label: m.ws_tab_credentials(), icon: 'key' }
	];

	const dbTabs: IconTabItem[] = [
		{ id: 'explorer', label: m.ws_tab_explorer(), icon: 'table' },
		{ id: 'migration', label: m.ws_tab_migration(), icon: 'git-diff' },
		{ id: 'importer', label: m.ws_tab_importer(), icon: 'upload-simple' }
	];

	let apiOptions = $derived<SelectOption[]>(
		store.data.apis.map((api) => ({ value: api.id, label: api.name }))
	);

	let syncOptions = $derived<SelectOption[]>(
		store.data.syncWorkspaces.map((sw) => ({ value: sw.id, label: sw.name }))
	);

	let dbWorkspaceOptions = $derived<SelectOption[]>(
		store.data.exportWorkspaces.map((ew) => ({
			value: ew.id,
			label: ew.name,
			meta: ew.connectionIds !== undefined ? `${ew.connectionIds.length} conn` : 'all'
		}))
	);
</script>

{#if layout === 'inline'}
	<div class="flex flex-wrap items-center gap-2 {extraClass}">
		{#if store.mode === 'export'}
			<div class="inline-flex items-center gap-1">
				<Select
					size="sm"
					searchable
					searchPlaceholder={m.ws_search_db()}
					placeholder={m.ws_no_db()}
					aria-label={m.nav_database()}
					class="w-44"
					disabled={dbWorkspaceOptions.length === 0}
					options={dbWorkspaceOptions}
					value={store.exportWorkspaceSel}
					onChange={(val) => store.selectExportWorkspace(val)}
				/>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label={m.ws_new_db_tip()}
					tooltip={m.ws_new_db_tip()}
					onclick={() => store.openCreateDbWorkspaceModal()}
				>
					<PhIcon name="plus" size={15} />
				</Button>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					disabled={!store.activeExportWorkspace}
					aria-label={m.ws_db_settings_tip()}
					tooltip={m.ws_db_settings_tip()}
					onclick={() => store.openEditDbWorkspaceModal()}
				>
					<PhIcon name="sliders" size={15} />
				</Button>
			</div>

			<IconTabSwitcher
				items={dbTabs}
				value={store.dbTab}
				fill={false}
				ariaLabel="Database modules"
				onChange={(id) => (store.dbTab = id as DbTab)}
			/>
		{/if}
	</div>
{:else if store.mode === 'api' || store.mode === 'sync' || store.mode === 'export'}
	<div class="flex flex-none flex-col gap-2 {extraClass}">
		{#if store.mode === 'api'}
			<div class="flex items-center gap-1">
				<Select
					size="sm"
					searchable
					searchPlaceholder={m.ws_search_apis()}
					placeholder={m.ws_no_apis()}
					aria-label={m.nav_api()}
					class="min-w-0 flex-1"
					disabled={apiOptions.length === 0}
					options={apiOptions}
					value={store.activeApiId}
					onChange={(val) => store.selectApi(val)}
				/>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					disabled={!store.activeApi}
					aria-label={m.ws_api_config_tip()}
					tooltip={m.ws_api_config_tip()}
					onclick={() => (apiConfigOpen = true)}
				>
					<PhIcon name="sliders" size={15} />
				</Button>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label={m.ws_import_api_tip()}
					tooltip={m.ws_import_api_tip()}
					onclick={() => store.openApiImport('openapi')}
				>
					<PhIcon name="cloud-arrow-down" size={15} />
				</Button>
			</div>

			<IconTabSwitcher
				items={apiTabs}
				value={store.tab}
				ariaLabel="API modules"
				onChange={(id) => (store.tab = id as ApiTab)}
			/>
		{:else if store.mode === 'sync'}
			<div class="flex items-center gap-1">
				<Select
					size="sm"
					searchable
					searchPlaceholder={m.ws_search_sync()}
					placeholder={m.ws_no_sync()}
					aria-label={m.nav_sync()}
					class="min-w-0 flex-1"
					disabled={syncOptions.length === 0}
					options={syncOptions}
					value={store.syncSel}
					onChange={(val) => store.selectSyncWorkspace(val)}
				/>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label={m.ws_new_sync_tip()}
					tooltip={m.ws_new_sync_tip()}
					onclick={() => store.createSyncWorkspace()}
				>
					<PhIcon name="plus" size={15} />
				</Button>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					disabled={!store.activeSyncWorkspace}
					aria-label={m.ws_sync_settings_tip()}
					tooltip={m.ws_sync_settings_tip()}
					onclick={() => onOpenSyncSettings?.()}
				>
					<PhIcon name="sliders" size={15} />
				</Button>
			</div>
		{:else if store.mode === 'export'}
			<div class="flex items-center gap-1">
				<Select
					size="sm"
					searchable
					searchPlaceholder={m.ws_search_db()}
					placeholder={m.ws_no_db()}
					aria-label={m.nav_database()}
					class="min-w-0 flex-1"
					disabled={dbWorkspaceOptions.length === 0}
					options={dbWorkspaceOptions}
					value={store.exportWorkspaceSel}
					onChange={(val) => store.selectExportWorkspace(val)}
				/>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label={m.ws_new_db_tip()}
					tooltip={m.ws_new_db_tip()}
					onclick={() => store.openCreateDbWorkspaceModal()}
				>
					<PhIcon name="plus" size={15} />
				</Button>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					disabled={!store.activeExportWorkspace}
					aria-label={m.ws_db_settings_tip()}
					tooltip={m.ws_db_settings_tip()}
					onclick={() => store.openEditDbWorkspaceModal()}
				>
					<PhIcon name="sliders" size={15} />
				</Button>
			</div>

			<IconTabSwitcher
				items={dbTabs}
				value={store.dbTab}
				ariaLabel="Database modules"
				onChange={(id) => (store.dbTab = id as DbTab)}
			/>
		{/if}
	</div>
{/if}

{#if store.mode === 'api'}
	<ApiConfigModal {store} open={apiConfigOpen} onClose={() => (apiConfigOpen = false)} />
{/if}
