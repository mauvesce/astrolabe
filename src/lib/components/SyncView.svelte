<script lang="ts">
	import { onMount } from 'svelte';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { SyncTarget } from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './ui/transitions';
	import SyncConfirmModal from './SyncConfirmModal.svelte';
	import SyncDiffViewer from './SyncDiffViewer.svelte';
	import SyncHistoryDrawer from './SyncHistoryDrawer.svelte';
	import {
		Button,
		EmptyState,
		Field,
		Input,
		SearchInput,
		Select,
		Sheet,
		Sidebar,
		StatusNotice,
		Toolbar,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let sw = $derived(store.activeSyncWorkspace);
	let sshList = $derived(store.sshConnections);
	let sshConnectionOptions = $derived<SelectOption[]>([
		{ value: '', label: 'Select SSH server…' },
		...sshList.map((ssh) => ({
			value: ssh.id,
			label: `${ssh.name} (${ssh.user}@${ssh.host}${ssh.via ? ` via ${jumpLabelFor(ssh.via)}` : ''})`,
			keywords: `${ssh.name} ${ssh.user} ${ssh.host}`
		}))
	]);
	let editingTargetId = $state<string>('');
	let fileFilter = $state<string>('');
	let confirmSyncOpen = $state<boolean>(false);
	let confirmPathOverride = $state<string | undefined>(undefined);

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
		if (sw && sw.targets.some((t) => Boolean(t.connectionId)) && !store.syncCompare) {
			void store.refreshSyncCompare();
		}
	});

	$effect(() => {
		const currentId = sw?.id;
		const masterId = sw?.masterTargetId;
		const hasConn = Boolean(sw?.targets.some((t) => Boolean(t.connectionId)));
		if (currentId && masterId && hasConn && store.mode === 'sync' && !store.syncCompare && !store.syncLoading) {
			void store.refreshSyncCompare();
		}
	});

	function createSyncWorkspace() {
		const created = store.createSyncWorkspace();
		editingTargetId = created.targets[0]?.id || '';
	}

	function addTarget() {
		if (!sw) return;
		const idx = sw.targets.length + 1;
		const nextTarget: SyncTarget = {
			id: `tgt_${uid()}`,
			label: `Target ${idx}`,
			connectionId: '',
			workingDir: '',
			enabled: false
		};
		sw.targets.push(nextTarget);
		if (!sw.masterTargetId) {
			sw.masterTargetId = nextTarget.id;
		}
		store.normalizeSyncSelections();
		editingTargetId = nextTarget.id;
		void store.persistSyncWorkspace(sw);
	}

	function removeTarget(targetId: string) {
		if (!sw) return;
		sw.targets = sw.targets.filter((t) => t.id !== targetId);
		if (editingTargetId === targetId) editingTargetId = '';
		store.normalizeSyncSelections();
		void store.persistSyncWorkspace(sw);
		void store.refreshSyncCompare();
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

	function jumpLabelFor(viaId?: string): string {
		if (!viaId) return '';
		const found = sshList.find((c) => c.id === viaId);
		return found?.name || viaId;
	}

	function jumpRouteFor(conn?: (typeof sshList)[number]): string {
		if (!conn?.via) return '';
		const hops: string[] = [];
		const seen = new Set<string>([conn.id]);
		let cursor: string | undefined = conn.via;
		while (cursor && !seen.has(cursor)) {
			seen.add(cursor);
			const parent = sshList.find((c) => c.id === cursor);
			if (!parent) {
				hops.push(cursor);
				break;
			}
			hops.push(parent.name || parent.id);
			cursor = parent.via;
		}
		return [...hops.reverse(), conn.name || conn.host].join(' → ');
	}

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}
</script>

<div class="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden px-2 pb-2">
<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2 {store.sidebarCollapsed.sync
		? 'lg:grid-cols-sync-collapsed'
		: 'lg:grid-cols-sync'}"
>
	<!-- Pane 1: Servers & Working Directories -->
	<Sidebar
		collapsed={store.sidebarCollapsed.sync}
		onToggleCollapse={() => store.toggleSidebar('sync')}
		expandLabel="Expand servers sidebar"
		collapseLabel="Collapse sidebar"
	>
		{#snippet titleSlot()}
			{#if sw}
				<div class="flex items-center gap-1 pb-2 pl-1.5 pr-1 pt-0.5">
					<Input
						variant="title"
						aria-label="Sync workspace name"
						value={sw.name}
						class="h-8 min-w-0 flex-1 text-sm font-semibold"
						oninput={(e: Event) => {
							sw.name = (e.currentTarget as HTMLInputElement).value;
							store.debouncePersist(() => store.persistSyncWorkspace(sw));
						}}
					/>
					<Button
						variant="ghost"
						iconOnly
						class="text-ink-muted"
						aria-label="Delete sync workspace"
						tooltip="Delete sync workspace"
						onclick={() => store.deleteSyncWorkspace(sw.id)}
					>
						<PhIcon name="trash" size={15} />
					</Button>
					<Button
						variant="ghost"
						iconOnly
						aria-label="Collapse servers sidebar"
						tooltip="Collapse sidebar"
						onclick={() => store.toggleSidebar('sync')}
					>
						<PhIcon name="sidebar-simple" />
					</Button>
				</div>

				<div class="flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-1 text-xs font-semibold text-ink-muted">
					<span>Servers &amp; Directories</span>
					<Button
						variant="ghost"
						iconOnly
						aria-label="Add server working directory"
						tooltip="Add server working directory"
						onclick={addTarget}
					>
						<PhIcon name="plus" />
					</Button>
				</div>
			{/if}
		{/snippet}

		{#if sw}
			{#if sshList.length === 0}
				<div class="mx-2 mb-2 rounded-r2 bg-sheet p-3 text-xs text-ink-muted shadow-elev">
					<p class="m-0 mb-2">No SSH connections configured yet.</p>
					<Button
						size="sm"
						onclick={() => {
							store.settingsSection = 'connections';
							store.modal = 'settings';
						}}
					>
						Configure SSH
					</Button>
				</div>
			{/if}

			<div class="flex flex-col gap-0.5 px-0.5">
				{#each sw.targets as target (target.id)}
					{@const isMaster = sw.masterTargetId === target.id}
					{@const isEditing = editingTargetId === target.id}
					{@const conn = connFor(target)}
					<div
						class="rounded-r1 transition-colors duration-100 ease-ui {isMaster
							? 'bg-sel font-medium'
							: isEditing
								? 'bg-hover'
								: 'hover:bg-hover'}"
					>
						<div class="row-reveal flex min-h-8 items-center gap-2 px-2 py-1">
							<button
								type="button"
								class="relative grid h-5 w-5 shrink-0 place-items-center rounded text-ink-muted transition-[opacity,color,transform] duration-150 ease-ui hover:text-ink active:enabled:scale-[0.96] after:absolute after:-inset-1.5 {isMaster
									? 'opacity-40'
									: ''}"
								disabled={isMaster}
								aria-label={isMaster
									? 'Master server'
									: target.enabled
										? 'Disable sync to this server'
										: 'Enable sync to this server'}
								data-tip={isMaster
									? 'Source server (master)'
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
									? 'Current source server'
									: 'Click to use as source (master)'}
								onclick={() => setMasterTarget(target.id)}
							>
								<span class="min-w-0 flex-1 truncate {!target.enabled && !isMaster ? 'text-ink-muted' : 'text-ink'}">
									{target.label || conn?.name || 'Server target'}
								</span>
								{#if isMaster}
									<span class="shrink-0 rounded bg-sheet px-1.5 py-0.5 font-mono text-method text-acc">
										Source
									</span>
								{:else if !target.enabled}
									<span class="shrink-0 font-mono text-method text-ink-muted/70">Off</span>
								{/if}
							</button>

							<div class="flex shrink-0 items-center gap-0.5">
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									active={isEditing}
									class={isEditing ? 'text-ink' : 'row-action text-ink-muted'}
									aria-label="Edit server working directory"
									tooltip="Edit server & working directory"
									onclick={() => (editingTargetId = isEditing ? '' : target.id)}
								>
									<PhIcon name="pencil-simple" size={13} />
								</Button>
							</div>
						</div>

						{#if isEditing}
							<div
								in:subtleShift={PANEL_IN}
								out:subtleShift={PANEL_OUT}
								class="space-y-2 px-2.5 pb-2.5 pt-1 shadow-inset-top"
							>
								<Field label="Label">
									<Input
										size="sm"
										placeholder="e.g. EU Live"
										value={target.label}
										oninput={(e: Event) => {
											target.label = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistSyncWorkspace(sw));
										}}
									/>
								</Field>

								<Field label="SSH connection">
									{#snippet hintSlot()}
										<button
											type="button"
											class="border-0 bg-transparent p-0 text-xs text-acc hover:underline"
											onclick={() => {
												store.settingsSection = 'connections';
												store.modal = 'settings';
											}}
										>
											Manage
										</button>
									{/snippet}
									<Select
										size="sm"
										searchable
										searchPlaceholder="Search SSH servers…"
										placeholder="Select SSH server…"
										aria-label="SSH connection"
										options={sshConnectionOptions}
										value={target.connectionId}
										onChange={(val) => {
											target.connectionId = val;
											void store.persistSyncWorkspace(sw);
											void store.refreshSyncCompare();
										}}
									/>
									{#if conn?.via}
										<div class="mt-0.5 truncate font-mono text-xs text-ink-muted">
											Jump: {jumpRouteFor(conn)}
										</div>
									{/if}
								</Field>

								<Field label="Working directory">
									<Input
										size="sm"
										mono
										placeholder="/var/www/app"
										autocomplete="off"
										spellcheck={false}
										value={target.workingDir}
										oninput={(e: Event) => {
											target.workingDir = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistSyncWorkspace(sw));
										}}
										onblur={() => void store.refreshSyncCompare()}
									/>
								</Field>

								<div class="flex items-center justify-between pt-0.5">
									<Button
										variant="ghost"
										size="sm"
										danger
										disabled={sw.targets.length <= 1}
										onclick={() => removeTarget(target.id)}
									>
										<PhIcon name="trash" size={13} />
										<span>Remove</span>
									</Button>
									<Button size="sm" onclick={() => (editingTargetId = '')}>Done</Button>
								</div>
							</div>
						{/if}
					</div>
				{/each}
			</div>

			<div class="mt-2 px-2">
				<Button variant="ghost" class="w-full justify-start text-xs" onclick={addTarget}>
					<PhIcon name="plus" size={14} />
					<span>Add server directory</span>
				</Button>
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
					disabled={store.syncLoading || !sw.targets.some((t) => Boolean(t.connectionId))}
					onclick={() => store.refreshSyncCompare()}
				>
					<PhIcon name="arrows-clockwise" size={14} class={store.syncLoading ? 'animate-spin' : ''} />
				</Button>

				<Button
					variant="primary"
					size="sm"
					disabled={store.syncPushing || (destinationTargets.length === 0 && !store.syncCustomMaster?.includeMaster)}
					tooltip={destinationTargets.length === 0 && !store.syncCustomMaster?.includeMaster
						? 'Add at least one destination server in the left pane to sync'
						: store.syncSelectedQueue.length > 0
							? `Confirm & sync ${store.syncSelectedQueue.length} selected item${store.syncSelectedQueue.length === 1 ? '' : 's'}`
							: `Confirm & sync ${store.syncCompare?.entryType === 'file' ? 'selected file' : 'directory'}`}
					onclick={() => openConfirmSync()}
				>
					<PhIcon name="paper-plane-tilt" size={13} />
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
						class="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-ink-muted transition-colors hover:bg-hover hover:text-ink"
						onclick={navigateUp}
					>
						<PhIcon name="folder-open" size={15} />
						<span class="font-mono">..</span>
					</button>
				{/if}

				{#if store.syncError}
					<StatusNotice tone="error" class="panel-enter mx-1 my-2 rounded-r2">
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
						title="No server directories yet"
						description="Add a server directory in the left pane to inspect and sync files."
					>
						<Button size="sm" variant="primary" onclick={addTarget}>
							<PhIcon name="plus" size={14} />
							<span>Add server directory</span>
						</Button>
					</EmptyState>
				{:else if !sw.targets.some((t) => Boolean(t.connectionId))}
					<EmptyState
						compact
						description="Select an SSH connection on a target in the left pane to load files."
					/>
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
							class="row-reveal flex min-h-9 w-full items-center gap-1 rounded-lg px-1.5 transition-colors {isSelectedFile
								? 'bg-sel font-medium'
								: 'hover:bg-hover'}"
						>
							<button
								type="button"
								class="grid h-7 w-7 shrink-0 place-items-center rounded transition-opacity {isQueued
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
								<span class="min-w-0 flex-1 truncate font-mono text-xs text-ink">
									{entry.name}{entry.type === 'directory' ? '/' : ''}
								</span>

								{#if entry.type === 'file'}
									<span class="w-14 shrink-0 text-right font-mono text-xs text-ink-muted tabular-nums">
										{formatBytes(entry.size)}
									</span>
								{:else}
									<PhIcon name="caret-right" size={13} class="shrink-0 text-ink-muted" />
								{/if}
							</button>
						</div>
					{/each}
				{/if}
			</div>

			{#if store.syncSelectedQueue.length > 0}
				<div class="panel-enter flex h-1/4 min-h-28 shrink-0 flex-col overflow-hidden shadow-inset-top">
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
							<div class="row-reveal flex items-center gap-1.5 rounded px-1.5 py-1 text-xs hover:bg-hover">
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
	{:else}
		<Sheet class="grid place-items-center p-8 text-center text-ink-muted lg:col-span-2">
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
