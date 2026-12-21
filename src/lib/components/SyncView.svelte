<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import * as m from '$lib/paraglide/messages';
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

	type PathSuggestion = { name: string; path: string; type: 'directory' | 'file' };
	const AC_CACHE_TTL_MS = 30_000;
	let acOpen = $state<boolean>(false);
	let acLoading = $state<boolean>(false);
	let acEntries = $state<PathSuggestion[]>([]);
	let acHighlightIdx = $state<number>(0);
	let acNavigated = $state<boolean>(false);
	let acDirCache = new Map<string, { entries: PathSuggestion[]; fetchedAt: number }>();
	let acAbortController: AbortController | null = null;
	let acActiveKey = '';

	let currentSyncPath = $derived(store.syncSelectedPath || store.syncCurrentDir || '');

	function parsePathDraft(draft: string): { parentDir: string; prefix: string } {
		const cleaned = draft.replace(/\\/g, '/').replace(/^\/+/, '');
		const lastSlash = cleaned.lastIndexOf('/');
		if (lastSlash < 0) return { parentDir: '', prefix: cleaned };
		return {
			parentDir: cleaned.slice(0, lastSlash),
			prefix: cleaned.slice(lastSlash + 1)
		};
	}

	let parsedDraft = $derived(parsePathDraft(syncPathDraft));

	let acMatches = $derived.by((): PathSuggestion[] => {
		const q = parsedDraft.prefix.trim().toLowerCase();
		if (!q) return acEntries;
		const starts: PathSuggestion[] = [];
		const contains: PathSuggestion[] = [];
		for (const item of acEntries) {
			const lower = item.name.toLowerCase();
			if (lower.startsWith(q)) starts.push(item);
			else if (lower.includes(q)) contains.push(item);
		}
		return [...starts, ...contains];
	});

	$effect(() => {
		const len = acMatches.length;
		if (acHighlightIdx >= len) {
			acHighlightIdx = 0;
		}
	});

	$effect(() => {
		syncPathDraft = currentSyncPath;
	});

	async function loadAutocompleteDir(parentDir: string, forceOpen = false) {
		if (!sw || !masterTarget || !isTargetConfigured(masterTarget)) return;
		const key = `${sw.id}::${masterTarget.id}::${parentDir}`;
		if (forceOpen) acOpen = true;

		// Instant 0ms seed if we're listing the currently loaded directory
		if (parentDir === store.syncCurrentDir && store.syncCompare?.masterEntries) {
			const seeded: PathSuggestion[] = store.syncCompare.masterEntries
				.map((e) => ({ name: e.name, path: e.path, type: e.type }))
				.sort((a, b) =>
					a.type !== b.type ? (a.type === 'directory' ? -1 : 1) : a.name.localeCompare(b.name)
				);
			acDirCache.set(key, { entries: seeded, fetchedAt: Date.now() });
			acEntries = seeded;
			acActiveKey = key;
			acLoading = false;
			return;
		}

		const cached = acDirCache.get(key);
		if (cached && Date.now() - cached.fetchedAt < AC_CACHE_TTL_MS) {
			acEntries = cached.entries;
			acActiveKey = key;
			acLoading = false;
			return;
		}

		if (acActiveKey === key && acLoading) return;
		acAbortController?.abort();
		const ctrl = new AbortController();
		acAbortController = ctrl;
		acActiveKey = key;
		acLoading = true;

		try {
			const res = await fetch('/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				signal: ctrl.signal,
				body: JSON.stringify({
					action: 'list-dir',
					syncWorkspace: $state.snapshot(sw),
					masterTargetId: masterTarget.id,
					currentDir: parentDir
				})
			});
			if (ctrl.signal.aborted) return;
			const data = (await res.json()) as { entries?: PathSuggestion[] };
			const entries = Array.isArray(data.entries) ? data.entries : [];
			acDirCache.set(key, { entries, fetchedAt: Date.now() });
			if (acActiveKey === key) {
				acEntries = entries;
			}
		} catch {
			if (!ctrl.signal.aborted && acActiveKey === key) {
				acEntries = [];
			}
		} finally {
			if (acActiveKey === key) {
				acLoading = false;
			}
		}
	}

	function applyPathSuggestion(entry: PathSuggestion, mode: 'complete' | 'jump') {
		if (entry.type === 'directory' && mode === 'complete') {
			syncPathDraft = `${entry.path}/`;
			acHighlightIdx = 0;
			acNavigated = false;
			acOpen = true;
			void loadAutocompleteDir(entry.path, true);
			requestAnimationFrame(() => syncPathInputEl?.focus());
			return;
		}
		syncPathDraft = entry.path;
		acOpen = false;
		acNavigated = false;
		void submitSyncPath(entry.path);
	}

	async function submitSyncPath(pathOverride?: string) {
		const target = (pathOverride ?? syncPathDraft).trim();
		acOpen = false;
		acNavigated = false;
		await store.jumpToSyncPath(target);
		// Keep focus in the path bar so the user can immediately tweak or jump again
		requestAnimationFrame(() => syncPathInputEl?.focus());
	}

	function handleSyncPathKeydown(e: KeyboardEvent) {
		if (e.key === 'Tab') {
			e.preventDefault();
			if (!acOpen) {
				acHighlightIdx = 0;
				acNavigated = false;
				void loadAutocompleteDir(parsedDraft.parentDir, true);
				return;
			}
			if (acMatches.length === 0) return;
			if (acMatches.length === 1 || acNavigated || parsedDraft.prefix.length > 0) {
				applyPathSuggestion(acMatches[acHighlightIdx], 'complete');
			} else {
				acHighlightIdx = (acHighlightIdx + 1) % acMatches.length;
				acNavigated = true;
			}
			return;
		}
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (!acOpen) {
				acHighlightIdx = 0;
				acNavigated = false;
				void loadAutocompleteDir(parsedDraft.parentDir, true);
				return;
			}
			if (acMatches.length > 0) {
				acHighlightIdx = acNavigated ? (acHighlightIdx + 1) % acMatches.length : 0;
				acNavigated = true;
			}
			return;
		}
		if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (!acOpen) {
				acHighlightIdx = 0;
				acNavigated = false;
				void loadAutocompleteDir(parsedDraft.parentDir, true);
				return;
			}
			if (acMatches.length > 0) {
				acHighlightIdx = acNavigated
					? (acHighlightIdx - 1 + acMatches.length) % acMatches.length
					: acMatches.length - 1;
				acNavigated = true;
			}
			return;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			if (acOpen && acNavigated && acMatches[acHighlightIdx]) {
				applyPathSuggestion(acMatches[acHighlightIdx], 'jump');
			} else {
				void submitSyncPath();
			}
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			if (acOpen) {
				acOpen = false;
				acNavigated = false;
			} else {
				syncPathDraft = currentSyncPath;
				syncPathInputEl?.blur();
			}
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

	let lastQuickJump = untrack(() => store.quickJumpTrigger);
	$effect(() => {
		const trig = store.quickJumpTrigger;
		if (trig === lastQuickJump) return;
		lastQuickJump = trig;
		requestAnimationFrame(() => {
			syncPathInputEl?.focus();
			syncPathInputEl?.select();
		});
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
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 transition-[grid-template-columns] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none {store.sidebarCollapsed.sync
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Pane 1: Servers & Working Directories -->
	<Sidebar
		collapsed={store.sidebarCollapsed.sync}
		onToggleCollapse={() => store.toggleSidebar('sync')}
		expandLabel={m.sync_expand_sidebar()}
		collapseLabel={m.sync_collapse_sidebar()}
		title={m.sync_directories_title()}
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
					aria-label={m.sync_manage_directories()}
					tooltip={m.sync_manage_directories()}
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
									? m.sync_master_dir_aria()
									: target.enabled
										? m.sync_disable_dir_aria()
										: m.sync_enable_dir_aria()}
								data-tip={isMaster
									? m.sync_source_master()
									: target.enabled
										? m.sync_enabled_tip()
										: m.sync_disabled_tip()}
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
									? m.sync_current_master_tip()
									: m.sync_use_as_master_tip()}
								onclick={() => setMasterTarget(target.id)}
							>
								{#if isLocal}
									<PhIcon name="folder" size={13} class="shrink-0 text-ink-muted" />
								{/if}
								<span class="min-w-0 flex-1 truncate {!target.enabled && !isMaster ? 'text-ink-muted' : 'text-ink'}">
									{target.label || (isLocal ? target.workingDir || m.sync_local_folder() : conn?.name || m.sync_ssh_server())}
								</span>
							</button>

							<div class="flex shrink-0 items-center gap-0.5">
								<Button
									variant="ghost"
									size="xs"
									iconOnly
									class="row-action text-ink-muted"
									aria-label={m.sync_edit_directory()}
									tooltip={m.sync_edit_directory()}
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
			<EmptyState compact description={m.sync_no_workspaces()}>
				<Button size="sm" onclick={createSyncWorkspace}>
					<PhIcon name="plus" size={14} />
					<span>{m.sync_new_workspace()}</span>
				</Button>
			</EmptyState>
		{/if}
	</Sidebar>

	{#if sw}
		<!-- Right Main Container: Full-width Quick Jump Path Bar + Master Files + Diff Viewer -->
		<div class="flex min-h-0 min-w-0 flex-col gap-2.5 overflow-hidden">
			{#if masterTarget}
				<div class="relative flex-none">
					<form
						class="flex h-10 items-center rounded-[12px] border border-line bg-surface-float pl-2.5 pr-1.5 transition-[border-color,background-color,box-shadow] duration-150 ease-ui hover:border-line-interactive focus-within:border-acc-border focus-within:bg-field-hover focus-within:ring-2 focus-within:ring-acc-soft"
						onsubmit={(e: SubmitEvent) => {
							e.preventDefault();
							void submitSyncPath();
						}}
					>
						<button
							type="button"
							class="inline-flex shrink-0 items-center gap-1.5 rounded-[7px] px-1.5 py-1 text-[12.5px] font-medium text-ink transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink-strong active:scale-[0.98]"
							data-tip={masterTarget.workingDir
								? m.sync_go_to_root_dir({ dir: masterTarget.workingDir })
								: m.sync_go_to_root()}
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
							placeholder={m.sync_path_placeholder()}
							role="combobox"
							aria-label={m.sync_path_aria()}
							aria-autocomplete="list"
							aria-expanded={acOpen}
							aria-controls="sync-path-suggestions"
							autocomplete="off"
							autocorrect="off"
							autocapitalize="off"
							spellcheck={false}
							oninput={() => {
								acHighlightIdx = 0;
								acNavigated = false;
								void loadAutocompleteDir(parsedDraft.parentDir, true);
							}}
							onblur={() => {
								acOpen = false;
								acNavigated = false;
							}}
							onkeydown={handleSyncPathKeydown}
						/>
						{#if acLoading}
							<PhIcon
								name="arrows-clockwise"
								size={13}
								class="mr-1 shrink-0 animate-spin text-ink-subtle"
							/>
						{/if}
						{#if syncPathDraft.trim() !== currentSyncPath}
							<Button
								type="submit"
								variant="ghost"
								size="xs"
								iconOnly
								class="shrink-0 text-acc"
								disabled={store.syncLoading}
								aria-label={m.sync_go_to_path_aria()}
								tooltip={m.sync_jump_to_path_tip()}
							>
								<PhIcon name="arrow-right" size={14} />
							</Button>
						{/if}
					</form>

					{#if acOpen}
						<div
							id="sync-path-suggestions"
							role="listbox"
							aria-label={m.sync_path_suggestions_aria()}
							class="overlay-bloom-cool absolute left-0 right-0 top-[calc(100%+4px)] z-40 max-h-72 overflow-y-auto rounded-[12px] border border-line-overlay bg-elevated p-1.5 shadow-pop"
						>
							{#if acLoading && acMatches.length === 0}
								<div class="flex items-center gap-2 px-2.5 py-2 text-xs text-ink-subtle">
									<PhIcon name="arrows-clockwise" size={13} class="animate-spin" />
									<span>{m.sync_listing_dir({ dir: parsedDraft.parentDir })}</span>
								</div>
							{:else if acMatches.length === 0}
								<div class="px-2.5 py-2 text-xs text-ink-subtle">
									{m.sync_no_matching_entries({ dir: parsedDraft.parentDir })}
								</div>
							{:else}
								{#each acMatches as entry, idx (entry.path)}
									{@const highlighted = idx === acHighlightIdx && (acNavigated || parsedDraft.prefix.length > 0)}
									<button
										type="button"
										role="option"
										aria-selected={highlighted}
										class="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left font-mono text-xs transition-colors duration-100 ease-ui {highlighted
											? 'bg-sel text-ink-strong'
											: 'text-ink hover:bg-hover'}"
										onmouseenter={() => {
											acHighlightIdx = idx;
											acNavigated = true;
										}}
										onmousedown={(e) => {
											e.preventDefault();
											applyPathSuggestion(entry, entry.type === 'directory' ? 'complete' : 'jump');
										}}
									>
										<PhIcon
											name={entry.type === 'directory' ? 'folder' : 'file-code'}
											size={14}
											class="shrink-0 {entry.type === 'directory' ? 'text-acc' : 'text-ink-muted'}"
										/>
										<span class="min-w-0 flex-1 truncate">
											{entry.name}{entry.type === 'directory' ? '/' : ''}
										</span>
										{#if entry.type === 'directory'}
											<span class="shrink-0 text-[10.5px] text-ink-subtle">Tab</span>
										{/if}
									</button>
								{/each}
							{/if}
						</div>
					{/if}
				</div>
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
					aria-label={m.sync_reload_files_aria()}
					tooltip={m.sync_reload_files_tip()}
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
						? m.sync_need_dest_tip()
						: store.syncSelectedQueue.length > 0
							? store.syncSelectedQueue.length === 1
								? m.sync_confirm_queue_one()
								: m.sync_confirm_queue_other({ count: String(store.syncSelectedQueue.length) })
							: store.syncCompare?.entryType === 'file'
								? m.sync_confirm_file_tip()
								: m.sync_confirm_dir_tip()}
					onclick={() => openConfirmSync()}
				>
					<PhIcon name="paper-plane-tilt" size={14} />
					<span class="tabular-nums">
						{#if store.syncPushing}
							{m.sync_syncing()}
						{:else if enabledTargetsCount > 0}
							{m.sync_button_count({ count: String(enabledTargetsCount) })}
						{:else}
							{m.sync_button_ellipsis()}
						{/if}
					</span>
				</Button>
			</Toolbar>

			<div class="px-3 pt-2">
				<SearchInput
					bind:value={fileFilter}
					size="md"
					placeholder={m.sync_filter_files_placeholder()}
					ariaLabel={m.sync_filter_files_aria()}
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
									{m.sync_retry()}
								</Button>
								<Button
									variant="ghost"
									size="sm"
									onclick={() => {
										store.settingsSection = 'connections';
										store.modal = 'settings';
									}}
								>
									{m.sync_ssh_settings()}
								</Button>
							</div>
						</div>
					</StatusNotice>
				{:else if sw.targets.length === 0}
					<EmptyState
						compact
						title={m.sync_no_dirs_title()}
						description={m.sync_no_dirs_desc()}
					>
						<Button size="sm" variant="primary" onclick={() => openDirectoriesModal()}>
							<PhIcon name="sliders" size={14} />
							<span>{m.sync_manage_directories()}</span>
						</Button>
					</EmptyState>
				{:else if !hasConfiguredTarget}
					<EmptyState
						compact
						description={m.sync_configure_dir_desc()}
					>
						<Button size="sm" onclick={() => openDirectoriesModal()}>
							<PhIcon name="sliders" size={14} />
							<span>{m.sync_manage_directories()}</span>
						</Button>
					</EmptyState>
				{:else if filteredMasterEntries.length === 0}
					<EmptyState
						compact
						description={fileFilter.trim() ? m.sync_no_matching_files() : m.sync_dir_empty()}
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
									? m.sync_remove_from_selection_aria({ name: entry.name })
									: m.sync_select_for_sync_aria({ name: entry.name })}
								aria-pressed={isQueued}
								data-tip={isQueued ? m.sync_remove_from_selection_tip() : m.sync_select_batch_tip()}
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
							{m.sync_selected_count({ count: String(store.syncSelectedQueue.length) })}
						</span>
						<Button
							variant="ghost"
							size="xs"
							class="text-ink-muted"
							tooltip={m.sync_clear_selected_tip()}
							onclick={() => store.clearSyncQueue()}
						>
							{m.sync_clear()}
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
									aria-label={m.sync_remove_path_aria({ path: item.path })}
									tooltip={m.sync_remove_path_tip()}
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
			<EmptyState description={m.sync_empty_workspace_desc()}>
				<Button variant="primary" onclick={createSyncWorkspace}>
					<PhIcon name="plus" size={15} />
					<span>{m.sync_create_workspace()}</span>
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
