<script lang="ts">
	import { onMount } from 'svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { SyncTarget } from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import SyncConfirmModal from './SyncConfirmModal.svelte';
	import SyncDiffViewer from './SyncDiffViewer.svelte';
	import SyncDirectoriesModal from './SyncDirectoriesModal.svelte';
	import SyncHistoryDrawer from './SyncHistoryDrawer.svelte';
	import WorkspaceSidebarHeader from './WorkspaceSidebarHeader.svelte';
	import {
		Button,
		EmptyState,
		Input,
		SearchInput,
		Sheet,
		Sidebar,
		StatusNotice,
		Toolbar
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let sw = $derived(store.activeSyncWorkspace);
	let sshList = $derived(store.sshConnections);
	let directoriesModalOpen = $state<boolean>(false);
	let directoriesModalTargetId = $state<string>('');
	let fileFilter = $state<string>('');
	let confirmSyncOpen = $state<boolean>(false);
	let confirmPathOverride = $state<string | undefined>(undefined);
	let syncPathDraft = $state<string>('');
	let syncPathInputEl = $state<HTMLInputElement | null>(null);

	let currentSyncPath = $derived(store.syncSelectedPath || store.syncCurrentDir || '');

	$effect(() => {
		syncPathDraft = currentSyncPath;
	});

	async function submitSyncPath() {
		await store.jumpToSyncPath(syncPathDraft.trim());
		if (!store.syncError) {
			syncPathInputEl?.blur();
		}
	}

	function navigateToSyncRoot() {
		syncPathDraft = '';
		store.syncCurrentDir = '';
		store.syncSelectedPath = '';
		store.syncPushResult = null;
		void store.refreshSyncCompare();
	}

	function isLocalTarget(target: SyncTarget): boolean {
		return target.type === 'local';
	}

	function isTargetConfigured(target: SyncTarget): boolean {
		return isLocalTarget(target)
			? Boolean(target.workingDir.trim())
			: Boolean(target.connectionId && target.workingDir.trim());
	}

	let hasConfiguredTarget = $derived(Boolean(sw?.targets.some(isTargetConfigured)));

	function openDirectoriesModal(targetId = '') {
		directoriesModalTargetId = targetId;
		directoriesModalOpen = true;
	}

	let masterTarget = $derived(
		sw ? sw.targets.find((t) => t.id === sw.masterTargetId) ?? sw.targets[0] : undefined
	);

	let destinationTargets = $derived(
		sw && masterTarget ? sw.targets.filter((t) => t.id !== masterTarget.id) : []
	);

	let enabledTargetsCount = $derived(
		destinationTargets.filter((t) => t.enabled).length
	);

	let confirmPaths = $derived.by(() => {
		if (confirmPathOverride !== undefined) return [confirmPathOverride];
		if (store.syncSelectedQueue.length > 0) {
			return store.syncSelectedQueue.map((item) => item.path);
		}
		return [store.syncSelectedPath || store.syncCurrentDir];
	});

	function openConfirmSync(pathOverride?: string) {
		confirmPathOverride = pathOverride;
		confirmSyncOpen = true;
	}

	let filteredMasterEntries = $derived.by(() => {
		const entries = store.syncCompare?.masterEntries ?? [];
		const q = fileFilter.trim().toLowerCase();
		if (!q) return entries;
		return entries.filter(
			(e) => e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q)
		);
	});

	onMount(() => {
		if (sw && hasConfiguredTarget && !store.syncCompare) {
			void store.refreshSyncCompare();
		}
	});

	$effect(() => {
		const currentId = sw?.id;
		const masterId = sw?.masterTargetId;
		if (currentId && masterId && hasConfiguredTarget && store.mode === 'sync' && !store.syncCompare && !store.syncLoading) {
			void store.refreshSyncCompare();
		}
	});

	function createSyncWorkspace() {
		const created = store.createSyncWorkspace();
		openDirectoriesModal(created.targets[0]?.id || '');
	}

	function setMasterTarget(targetId: string) {
		if (!sw) return;
		sw.masterTargetId = targetId;
		store.normalizeSyncSelections();
		store.syncPushResult = null;
		void store.persistSyncWorkspace(sw);
		void store.refreshSyncCompare();
	}

	function toggleTargetEnabled(target: SyncTarget) {
		if (!sw) return;
		target.enabled = !target.enabled;
		void store.persistSyncWorkspace(sw);
	}

	function navigateToDir(dirPath: string) {
		store.syncCurrentDir = dirPath;
		store.syncSelectedPath = dirPath;
		store.syncPushResult = null;
		void store.refreshSyncCompare();
	}

	function selectFile(filePath: string) {
		store.syncSelectedPath = filePath;
		store.syncPushResult = null;
		void store.refreshSyncCompare();
	}

	function navigateUp() {
		if (!store.syncCurrentDir) return;
		const parts = store.syncCurrentDir.split('/');
		parts.pop();
		navigateToDir(parts.join('/'));
	}

	function connFor(target: SyncTarget) {
		return sshList.find((c) => c.id === target.connectionId);
	}

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}
</script>

<div class="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 {store.sidebarCollapsed.sync
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Pane 1: Servers & Working Directories -->
	<Sidebar
		collapsed={store.sidebarCollapsed.sync}
		onToggleCollapse={() => store.toggleSidebar('sync')}
		expandLabel="Expand servers sidebar"
		collapseLabel="Collapse sidebar"
		title="Directories"
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} onOpenSyncSettings={() => openDirectoriesModal()} />
		{/snippet}
		{#snippet headerActions()}
			{#if sw}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label="Manage directories"
					tooltip="Manage directories"
					onclick={() => openDirectoriesModal()}
				>
					<PhIcon name="sliders" size={14} />
				</Button>
			{/if}
		{/snippet}

		{#if sw}
			<div class="flex flex-col gap-0.5 px-0.5">
				{#each sw.targets as target (target.id)}
					{@const isMaster = sw.masterTargetId === target.id}
					{@const isLocal = isLocalTarget(target)}
					{@const conn = isLocal ? undefined : connFor(target)}
					<div
						class="rounded-r1 {isMaster
							? 'bg-sel font-medium'
							: 'hover:bg-hover'}"
					>
						<div class="row-reveal flex min-h-8 items-center gap-2 px-2 py-1">
							<button
								type="button"
								class="relative grid h-5 w-5 shrink-0 place-items-center rounded-r1 text-ink-muted transition-[opacity,color,transform] duration-150 ease-ui hover:text-ink active:enabled:scale-[0.98] after:absolute after:-inset-1.5 {isMaster
									? 'opacity-40'
									: ''}"
								disabled={isMaster}
								aria-label={isMaster
									? 'Master directory'
									: target.enabled
										? 'Disable sync to this directory'
										: 'Enable sync to this directory'}
								data-tip={isMaster
									? 'Source (master)'
									: target.enabled
										? 'Enabled for sync (click to disable)'
										: 'Disabled — excluded from sync (click to enable)'}
								onclick={() => toggleTargetEnabled(target)}
							>
								{#if isMaster}
									<PhIcon name="crown" weight="fill" size={14} class="text-acc" />
								{:else}
									<PhIcon
										name="circle"
										activeName="check-circle"
										active={target.enabled}
										size={15}
										class={target.enabled ? 'text-acc' : 'text-ink-muted'}
									/>
								{/if}
							</button>

							<button
								type="button"
								class="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left"
								data-tip={isMaster
									? 'Current source (master)'
									: 'Click to use as source (master)'}
								onclick={() => setMasterTarget(target.id)}
							>
								{#if isLocal}
									<PhIcon name="folder" size={13} class="shrink-0 text-ink-muted" />
								{/if}
								<span class="min-w-0 flex-1 truncate {!target.enabled && !isMaster ? 'text-ink-muted' : 'text-ink'}">
									{target.label || (isLocal ? target.workingDir || 'Local folder' : conn?.name || 'SSH server')}
								</span>
							</button>

							<div class="flex shrink-0 items-center gap-0.5">
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									class="row-action text-ink-muted"
									aria-label="Edit directory"
									tooltip="Edit directory"
									onclick={() => openDirectoriesModal(target.id)}
								>
									<PhIcon name="pencil-simple" size={13} />
								</Button>
							</div>
						</div>
					</div>
				{/each}
			</div>
		{:else}
			<EmptyState compact description="No sync workspaces yet.">
				<Button size="sm" onclick={createSyncWorkspace}>
					<PhIcon name="plus" size={14} />
					<span>New sync workspace</span>
				</Button>
			</EmptyState>
		{/if}
	</Sidebar>

	{#if sw}
		<!-- Right Main Container: Full-width Quick Jump Path Bar + Master Files + Diff Viewer -->
		<div class="flex min-h-0 min-w-0 flex-col gap-2.5 overflow-hidden">
			{#if masterTarget}
				<form
					class="flex h-10 flex-none items-center rounded-[12px] border border-line bg-surface-float pl-2.5 pr-1.5 transition-[border-color,background-color] duration-150 ease-ui hover:border-line-interactive focus-within:border-line-focus focus-within:bg-field-hover"
					onsubmit={(e: SubmitEvent) => {
						e.preventDefault();
						void submitSyncPath();
					}}
				>
					<button
						type="button"
						class="inline-flex shrink-0 items-center gap-1.5 rounded-[7px] px-1.5 py-1 text-[12.5px] font-medium text-ink transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink-strong active:scale-[0.98]"
						data-tip={masterTarget.workingDir
							? `Go to root (${masterTarget.workingDir})`
							: 'Go to working directory root'}
						onclick={navigateToSyncRoot}
					>
						<PhIcon name="hard-drives" size={14} class="shrink-0 text-ink-muted" />
						<span class="max-w-52 truncate">
							{masterTarget.label || masterTarget.workingDir}
						</span>
					</button>
					<span
						class="shrink-0 select-none px-1 font-mono text-xs text-ink-subtle"
						aria-hidden="true"
					>
						/
					</span>
					<input
						bind:this={syncPathInputEl}
						type="text"
						bind:value={syncPathDraft}
						class="h-full min-w-0 flex-1 border-0 bg-transparent px-1 font-mono text-[12.5px] text-ink placeholder:text-ink-subtle focus:outline-none focus-visible:outline-none"
						placeholder="Jump to path/to/dir or file…"
						aria-label="Current directory or file path"
						autocomplete="off"
						autocorrect="off"
						autocapitalize="off"
						spellcheck={false}
						onkeydown={(e: KeyboardEvent) => {
							if (e.key === 'Escape') {
								syncPathDraft = currentSyncPath;
								syncPathInputEl?.blur();
							}
						}}
					/>
					{#if syncPathDraft.trim() !== currentSyncPath}
						<Button
							type="submit"
							variant="ghost"
							size="xs"
							iconOnly
							class="shrink-0 text-acc"
							disabled={store.syncLoading}
							aria-label="Go to path"
							tooltip="Jump to path (Enter)"
						>
							<PhIcon name="arrow-right" size={14} />
						</Button>
					{/if}
				</form>
			{/if}

			<div class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[minmax(220px,280px)_minmax(360px,1fr)]">
		<!-- Pane 2: Master Files & Directories -->
		<Sheet>
			<!-- Header & Sync Action -->
			<Toolbar borderBottom class="!justify-end gap-1">
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label="Reload files"
					tooltip="Reload files and comparison"
					disabled={store.syncLoading || !hasConfiguredTarget}
					onclick={() => store.refreshSyncCompare()}
				>
					<PhIcon name="arrows-clockwise" size={15} class={store.syncLoading ? 'animate-spin' : ''} />
				</Button>

				<Button
					variant="accent"
					size="sm"
					disabled={store.syncPushing || (destinationTargets.length === 0 && !store.syncCustomMaster?.includeMaster)}
					tooltip={destinationTargets.length === 0 && !store.syncCustomMaster?.includeMaster
						? 'Add at least one destination server in the left pane to sync'
						: store.syncSelectedQueue.length > 0
							? `Confirm & sync ${store.syncSelectedQueue.length} selected item${store.syncSelectedQueue.length === 1 ? '' : 's'}`
							: `Confirm & sync ${store.syncCompare?.entryType === 'file' ? 'selected file' : 'directory'}`}
					onclick={() => openConfirmSync()}
				>
					<PhIcon name="paper-plane-tilt" size={14} />
					<span class="tabular-nums">
						{#if store.syncPushing}
							Syncing…
						{:else if enabledTargetsCount > 0}
							Sync ({enabledTargetsCount})
						{:else}
							Sync…
						{/if}
					</span>
				</Button>
			</Toolbar>

			<div class="px-3 pt-2">
				<SearchInput
					bind:value={fileFilter}
					size="md"
					placeholder="Filter files in current folder…"
					ariaLabel="Filter master files"
				/>
			</div>

			<!-- Directory & File List -->
			<div class="min-h-0 flex-1 overflow-auto p-2">
				{#if store.syncCurrentDir}
					<button
						type="button"
						class="flex min-h-9 w-full items-center gap-2 rounded-r1 px-2 py-1 text-left text-xs text-ink-muted transition-colors hover:bg-hover hover:text-ink"
						onclick={navigateUp}
					>
						<PhIcon name="folder-open" size={15} />
						<span class="font-mono">..</span>
					</button>
				{/if}

				{#if store.syncError}
					<StatusNotice tone="error" class="mx-1 my-2 rounded-r2">
						<div class="space-y-2">
							<div class="break-words">{store.syncError}</div>
							<div class="flex items-center gap-1.5">
								<Button
									size="sm"
									disabled={store.syncLoading}
									onclick={() => store.refreshSyncCompare()}
								>
									Retry
								</Button>
								<Button
									variant="ghost"
									size="sm"
									onclick={() => {
										store.settingsSection = 'connections';
										store.modal = 'settings';
									}}
								>
									SSH settings
								</Button>
							</div>
						</div>
					</StatusNotice>
				{:else if sw.targets.length === 0}
					<EmptyState
						compact
						title="No directories yet"
						description="Add an SSH server directory or a local folder to inspect and sync files."
					>
						<Button size="sm" variant="primary" onclick={() => openDirectoriesModal()}>
							<PhIcon name="sliders" size={14} />
							<span>Manage directories</span>
						</Button>
					</EmptyState>
				{:else if !hasConfiguredTarget}
					<EmptyState
						compact
						description="Configure an SSH connection or local folder on a directory to load files."
					>
						<Button size="sm" onclick={() => openDirectoriesModal()}>
							<PhIcon name="sliders" size={14} />
							<span>Manage directories</span>
						</Button>
					</EmptyState>
				{:else if filteredMasterEntries.length === 0}
					<EmptyState
						compact
						description={fileFilter.trim() ? 'No files match that filter.' : 'This directory is empty.'}
					/>
				{:else}
					{#each filteredMasterEntries as entry (entry.path)}
						{@const isSelectedFile =
							store.syncCompare?.entryType === 'file' && store.syncSelectedPath === entry.path}
						{@const isQueued = store.isSyncQueued(entry.path)}
						<div
							class="row-reveal flex min-h-9 w-full items-center gap-1 rounded-r1 px-1.5 {isSelectedFile
								? 'bg-sel font-medium'
								: 'hover:bg-hover'}"
						>
							<button
								type="button"
								class="grid h-7 w-7 shrink-0 place-items-center rounded-r1 transition-opacity {isQueued
									? 'text-acc opacity-100'
									: 'text-ink-muted opacity-40 hover:text-ink hover:opacity-100'}"
								aria-label={isQueued
									? `Remove ${entry.name} from sync selection`
									: `Select ${entry.name} for sync`}
								aria-pressed={isQueued}
								data-tip={isQueued ? 'Remove from sync selection' : 'Select for batch sync'}
								onclick={() => store.toggleSyncQueueItem(entry.path, entry.type)}
							>
								<PhIcon name={isQueued ? 'check-square' : 'square'} size={15} />
							</button>

							<button
								type="button"
								class="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent py-1.5 pr-1 text-left"
								data-tip={`${entry.name}${entry.type === 'directory' ? '/' : ''}`}
								data-position="right"
								onclick={(e: MouseEvent) => {
									if (e.metaKey || e.ctrlKey) {
										store.toggleSyncQueueItem(entry.path, entry.type);
										return;
									}
									if (entry.type === 'directory') {
										navigateToDir(entry.path);
									} else {
										selectFile(entry.path);
									}
								}}
							>
								<PhIcon
									name={entry.type === 'directory' ? 'folder' : 'file-code'}
									size={16}
									class="shrink-0 {entry.type === 'directory' ? 'text-acc' : 'text-ink-muted'}"
								/>
								<span class="min-w-0 flex-1 truncate text-xs text-ink">
									{entry.name}{entry.type === 'directory' ? '/' : ''}
								</span>

								{#if entry.type !== 'file'}
									<PhIcon name="caret-right" size={13} class="shrink-0 text-ink-subtle" />
								{/if}
							</button>
						</div>
					{/each}
				{/if}
			</div>

			{#if store.syncSelectedQueue.length > 0}
				<div class="flex h-1/4 min-h-28 shrink-0 flex-col overflow-hidden shadow-inset-top">
					<div class="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
						<span class="font-semibold text-ink-muted tabular-nums">
							Selected ({store.syncSelectedQueue.length})
						</span>
						<Button
							variant="ghost"
							size="xs"
							class="text-ink-muted"
							tooltip="Clear selected items"
							onclick={() => store.clearSyncQueue()}
						>
							Clear
						</Button>
					</div>
					<div class="min-h-0 flex-1 overflow-auto px-2 pb-1.5">
						{#each store.syncSelectedQueue as item (item.path)}
							<div class="row-reveal flex items-center gap-1.5 rounded-r1 px-1.5 py-1 text-xs hover:bg-hover">
								<PhIcon
									name={item.type === 'directory' ? 'folder' : 'file-code'}
									size={13}
									class="shrink-0 {item.type === 'directory' ? 'text-acc' : 'text-ink-muted'}"
								/>
								<button
									type="button"
									class="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left font-mono text-ink hover:underline"
									data-tip={`${item.path}${item.type === 'directory' ? '/' : ''}`}
									onclick={() => {
										if (item.type === 'directory') {
											navigateToDir(item.path);
										} else {
											const parts = item.path.split('/');
											parts.pop();
											store.syncCurrentDir = parts.join('/');
											selectFile(item.path);
										}
									}}
								>
									{item.path}{item.type === 'directory' ? '/' : ''}
								</button>
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									class="shrink-0 text-ink-muted"
									aria-label="Remove {item.path}"
									tooltip="Remove from selection"
									onclick={() => store.removeSyncQueueItem(item.path)}
								>
									<PhIcon name="x" size={12} />
								</Button>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</Sheet>

		<!-- Pane 3: Single-File Comparison & Syntax-Highlighted Diff -->
		<SyncDiffViewer
			workspace={sw}
			compare={store.syncCompare}
			loading={store.syncLoading}
			pushing={store.syncPushing}
			{enabledTargetsCount}
			sshConnections={sshList}
			compareTargetId={store.syncCompareTargetId}
			customMaster={store.syncCustomMaster &&
			store.syncCustomMaster.relativePath === store.syncCompare?.relativePath
				? store.syncCustomMaster
				: null}
			onSelectCompareTarget={(targetId) => {
				store.syncCompareTargetId = targetId;
				void store.refreshSyncCompare();
			}}
			onSelectMaster={(targetId) => setMasterTarget(targetId)}
			onSyncTargetPath={(relPath) => openConfirmSync(relPath)}
			onReload={() => void store.refreshSyncCompare()}
			onEnableCustomMaster={(path, content) => store.enableSyncCustomMaster(path, content)}
			onChangeCustomMaster={(content) => store.updateSyncCustomMasterContent(content)}
			onToggleIncludeMaster={(include) => store.setSyncCustomMasterIncludeMaster(include)}
			onExitCustomMaster={() => store.clearSyncCustomMaster()}
		/>
			</div>
		</div>
	{:else}
		<Sheet class="grid place-items-center p-8 text-center text-ink-muted">
			<EmptyState description="Create a Sync workspace to map directories across your SSH servers and compare diffs.">
				<Button variant="primary" onclick={createSyncWorkspace}>
					<PhIcon name="plus" size={15} />
					<span>Create sync workspace</span>
				</Button>
			</EmptyState>
		</Sheet>
	{/if}
</main>

{#if sw}
	<SyncHistoryDrawer {store} workspaceId={sw.id} />

	<SyncDirectoriesModal
		open={directoriesModalOpen}
		{store}
		workspace={sw}
		initialTargetId={directoriesModalTargetId}
		onClose={() => (directoriesModalOpen = false)}
	/>

	<SyncConfirmModal
		open={confirmSyncOpen}
		workspace={sw}
		{masterTarget}
		selectedPaths={confirmPaths}
		includeMasterCustom={Boolean(
			store.syncCustomMaster?.includeMaster &&
				confirmPaths.some(
					(p) =>
						p === '' ||
						p === store.syncCustomMaster!.relativePath ||
						store.syncCustomMaster!.relativePath.startsWith(`${p}/`)
				)
		)}
		pushing={store.syncPushing}
		onCancel={() => (confirmSyncOpen = false)}
		onConfirm={(selectedIds) => {
			const override = confirmPathOverride;
			confirmSyncOpen = false;
			void store.pushSync(override, selectedIds);
		}}
	/>
{/if}
</div>
