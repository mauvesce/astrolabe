<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { SyncHistoryEntry, SyncFileSnapshot } from '$lib/types/workspace';
	import { computeCodeDiff, detectLanguage, highlightLines } from '$lib/utils/code-diff';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		Checkbox,
		CodeViewer,
		CollapsibleDrawer,
		EmptyState,
		Modal,
		SegmentedControl,
		Select,
		SidebarItem,
		StatusNotice,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
		workspaceId: string;
	}

	let { store, workspaceId }: Props = $props();

	let workspaceHistory = $derived(
		store.syncHistory.filter((h) => h.workspaceId === workspaceId)
	);

	// Diff & Copied Content inspection modal state
	let inspectEntry = $state<SyncHistoryEntry | null>(null);
	let inspectFilePath = $state<string>('');
	let inspectTargetId = $state<string>('');
	let inspectTab = $state<'diff' | 'content'>('diff');
	let copiedContent = $state<boolean>(false);

	// Revert modal state
	let revertEntry = $state<SyncHistoryEntry | null>(null);
	let revertTargetIds = $state<string[]>([]);
	let revertError = $state<string>('');

	let inspectFile = $derived<SyncFileSnapshot | undefined>(
		inspectEntry?.fileSnapshots.find((f) => f.relativePath === inspectFilePath) ??
			inspectEntry?.fileSnapshots[0]
	);

	let inspectTargetOptions = $derived.by<SelectOption[]>(() => {
		if (!inspectFile) return [];
		return Object.values(inspectFile.beforeByTarget).map((b) => ({
			value: b.targetId,
			label: b.targetLabel,
			meta: b.existed ? m.sync_history_updated() : m.sync_history_created()
		}));
	});

	let activeBefore = $derived(
		inspectFile
			? inspectFile.beforeByTarget[inspectTargetId] ??
					Object.values(inspectFile.beforeByTarget)[0]
			: undefined
	);

	let computedDiff = $derived.by(() => {
		if (!inspectFile || !activeBefore) return null;
		if (inspectFile.isBinary || inspectFile.tooLarge || activeBefore.isBinary || activeBefore.tooLarge) {
			return null;
		}
		const beforeText = activeBefore.existed ? (activeBefore.content ?? '') : '';
		const afterText = inspectFile.copiedContent ?? '';
		return computeCodeDiff(beforeText, afterText, inspectFile.relativePath);
	});

	let copiedTokenLines = $derived.by(() => {
		if (!inspectFile || inspectFile.copiedContent === undefined) return [];
		return highlightLines(inspectFile.copiedContent, detectLanguage(inspectFile.relativePath));
	});

	function openInspect(entry: SyncHistoryEntry) {
		inspectEntry = entry;
		const firstFile = entry.fileSnapshots[0];
		inspectFilePath = firstFile?.relativePath ?? '';
		const firstTarget = firstFile ? Object.keys(firstFile.beforeByTarget)[0] ?? '' : '';
		inspectTargetId = firstTarget;
		inspectTab = 'diff';
		copiedContent = false;
	}

	function openRevert(entry: SyncHistoryEntry) {
		revertEntry = entry;
		revertError = '';
		const eligibleIds = new Set<string>();
		for (const snap of entry.fileSnapshots) {
			for (const tid of Object.keys(snap.beforeByTarget)) {
				eligibleIds.add(tid);
			}
		}
		revertTargetIds = Array.from(eligibleIds);
	}

	let revertHostItems = $derived.by(() => {
		if (!revertEntry) return [];
		const map = new Map<string, { targetId: string; label: string; restoreCount: number; removeCount: number }>();
		for (const snap of revertEntry.fileSnapshots) {
			for (const before of Object.values(snap.beforeByTarget)) {
				let item = map.get(before.targetId);
				if (!item) {
					item = {
						targetId: before.targetId,
						label: before.targetLabel,
						restoreCount: 0,
						removeCount: 0
					};
					map.set(before.targetId, item);
				}
				if (before.existed) item.restoreCount += 1;
				else item.removeCount += 1;
			}
		}
		return Array.from(map.values());
	});

	function toggleRevertHost(id: string) {
		if (revertTargetIds.includes(id)) {
			revertTargetIds = revertTargetIds.filter((x) => x !== id);
		} else {
			revertTargetIds = [...revertTargetIds, id];
		}
	}

	async function confirmRevert() {
		if (!revertEntry || revertTargetIds.length === 0) return;
		revertError = '';
		const res = await store.revertSyncHistory(revertEntry, revertTargetIds);
		if (!res.ok) {
			revertError = res.error || m.sync_history_revert_error();
			return;
		}
		revertEntry = null;
	}

	async function copyCopiedContent() {
		if (!inspectFile?.copiedContent) return;
		await navigator.clipboard?.writeText(inspectFile.copiedContent);
		copiedContent = true;
		setTimeout(() => (copiedContent = false), 1400);
	}

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	function entryPathLabel(entry: SyncHistoryEntry): string {
		if (entry.selectedPaths.length > 1) {
			return m.sync_history_items_count({ count: String(entry.selectedPaths.length) });
		}
		return entry.relativePath ? `/${entry.relativePath}` : '/';
	}
</script>

<div class="flex-none overflow-hidden rounded-r3 bg-sheet shadow-elev">
	<CollapsibleDrawer
		bind:open={store.syncHistoryOpen}
		bind:popoutOpen={store.syncHistoryPopoutOpen}
		title={m.sync_history_title()}
		icon="clock-counter-clockwise"
		canPopout
		popoutTitle={m.sync_history_popout_title()}
		heightClass="h-52 min-h-40"
		class="!shadow-none"
	>
		{#snippet headerMeta()}
			<span class="font-mono text-method font-normal tabular-nums text-ink-muted">
				· {workspaceHistory.length} / 10
			</span>
		{/snippet}

		{#snippet headerActions()}
			{#if store.syncHistoryOpen && workspaceHistory.length > 0}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label={m.sync_history_clear_aria()}
					tooltip={m.sync_history_clear_tip()}
					onclick={() => {
						store.syncHistory = store.syncHistory.filter((h) => h.workspaceId !== workspaceId);
					}}
				>
					<PhIcon name="trash" size={13} />
				</Button>
			{/if}
		{/snippet}

		<div class="min-h-0 flex-1 divide-y divide-line overflow-auto text-xs">
			{#if workspaceHistory.length === 0}
				<div class="px-4 py-6 text-center text-pretty text-xs text-ink-muted">
					{m.sync_history_empty()}
				</div>
			{:else}
				{#each workspaceHistory as entry (entry.id)}
					{@const syncedHosts = entry.results.filter((r) => r.status === 'synced')}
					{@const errorHosts = entry.results.filter((r) => r.status === 'error')}
					{@const hasSnapshots = entry.fileSnapshots.length > 0}
					<div class="flex items-center gap-2.5 px-3 py-2 hover:bg-hover/60">
						<PhIcon
							name={entry.ok ? 'check-circle' : 'warning-circle'}
							weight="fill"
							size={14}
							class="shrink-0 {entry.ok ? 'text-method-get' : 'text-danger'}"
						/>

						<span class="w-16 shrink-0 font-mono tabular-nums text-ink-muted">
							{entry.timestamp}
						</span>

						<span
							class="shrink-0 rounded-r1 px-1.5 py-0.5 font-mono text-method font-semibold uppercase {entry.kind === 'revert'
								? 'bg-sel text-method-put'
								: 'bg-acc-soft text-acc'}"
						>
							{entry.kind === 'revert' ? m.sync_history_revert_label() : m.sync_history_sync_label()}
						</span>

						<span class="min-w-0 flex-1 truncate font-mono text-ink" title={entryPathLabel(entry)}>
							{entryPathLabel(entry)}
						</span>

						<span class="hidden shrink-0 truncate text-ink-muted md:inline">
							{syncedHosts.map((h) => h.label).join(', ') || m.sync_history_no_hosts_updated()}
							{#if errorHosts.length > 0}
								<span class="text-danger"> {m.sync_history_failed_count({ count: String(errorHosts.length) })}</span>
							{/if}
						</span>

						<span class="shrink-0 font-mono tabular-nums text-ink-muted">
							{entry.fileSnapshots.length}f · {entry.durationMs} ms
						</span>

						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="xs"
								iconOnly
								disabled={!hasSnapshots}
								aria-label={m.sync_history_view_diffs_aria()}
								tooltip={hasSnapshots
									? m.sync_history_view_diffs_tip()
									: m.sync_history_no_snapshots_tip()}
								onclick={() => openInspect(entry)}
							>
								<PhIcon name="git-diff" size={14} />
							</Button>

							<Button
								variant="ghost"
								size="xs"
								iconOnly
								disabled={!hasSnapshots || entry.kind === 'revert' || store.syncReverting}
								aria-label={m.sync_history_revert_aria()}
								tooltip={entry.kind === 'revert'
									? m.sync_history_already_revert_tip()
									: hasSnapshots
										? m.sync_history_revert_tip()
										: m.sync_history_nothing_revert_tip()}
								onclick={() => openRevert(entry)}
							>
								<PhIcon name="arrow-u-up-left" size={14} />
							</Button>
						</div>
					</div>
				{/each}
			{/if}
		</div>
	</CollapsibleDrawer>
</div>

<!-- Inspect Diffs & Copied Contents Modal -->
<Modal
	open={Boolean(inspectEntry)}
	onClose={() => (inspectEntry = null)}
	title={inspectEntry
		? m.sync_history_details_title({
				kind:
					inspectEntry.kind === 'revert'
						? m.sync_history_revert_label()
						: m.sync_history_sync_label(),
				time: inspectEntry.timestamp
			})
		: m.sync_history_details_fallback()}
	subtitle={inspectEntry
		? inspectEntry.fileSnapshots.length === 1
			? m.sync_history_files_one({ ms: String(inspectEntry.durationMs) })
			: m.sync_history_files_other({
					count: String(inspectEntry.fileSnapshots.length),
					ms: String(inspectEntry.durationMs)
				})
		: undefined}
	size="lg"
>
	{#if inspectEntry}
		<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
			<!-- Left file list -->
			<div class="flex flex-none flex-col overflow-auto bg-canvas p-2.5 lg:w-64 lg:shadow-inset-right">
				<div class="px-2 pb-1.5 pt-0.5 text-xs font-semibold tabular-nums text-ink-muted">
					{m.sync_history_synced_files({ count: String(inspectEntry.fileSnapshots.length) })}
				</div>
				<div class="space-y-0.5">
					{#each inspectEntry.fileSnapshots as snap (snap.relativePath)}
						<SidebarItem
							active={snap.relativePath === inspectFile?.relativePath}
							onclick={() => {
								inspectFilePath = snap.relativePath;
								const firstTid = Object.keys(snap.beforeByTarget)[0] ?? '';
								if (!snap.beforeByTarget[inspectTargetId]) {
									inspectTargetId = firstTid;
								}
							}}
							class="py-1.5"
						>
							<span class="block truncate font-mono text-xs">{snap.relativePath}</span>
							<small class="block font-mono text-method tabular-nums text-ink-muted">
								{formatBytes(snap.bytes)}
							</small>
						</SidebarItem>
					{/each}
				</div>
			</div>

			<!-- Right diff / copied content viewer -->
			<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
				{#if inspectFile}
					<div class="flex flex-none flex-wrap items-center justify-between gap-2 px-3 py-2 shadow-inset-line">
						<div class="flex min-w-0 items-center gap-2">
							<SegmentedControl
								size="sm"
								ariaLabel={m.sync_history_inspect_aria()}
								items={[
									{ id: 'diff', label: m.sync_history_tab_diff() },
									{ id: 'content', label: m.sync_history_tab_content() }
								]}
								value={inspectTab}
								onChange={(id) => (inspectTab = id as 'diff' | 'content')}
							/>
							{#if inspectTab === 'diff' && inspectTargetOptions.length > 0}
								<Select
									size="sm"
									class="w-44"
									aria-label={m.sync_history_target_host_aria()}
									options={inspectTargetOptions}
									value={activeBefore?.targetId ?? ''}
									onChange={(val) => (inspectTargetId = val)}
								/>
							{/if}
						</div>

						<div class="flex items-center gap-2 text-xs">
							{#if inspectTab === 'diff' && computedDiff}
								<span class="font-mono tabular-nums text-method-get">+{computedDiff.stats.added}</span>
								<span class="font-mono tabular-nums text-danger">-{computedDiff.stats.removed}</span>
							{/if}
							{#if inspectFile.copiedContent !== undefined}
								<Button
									variant="ghost"
									size="xs"
									onclick={() => void copyCopiedContent()}
								>
									<PhIcon
										name="copy"
										activeName="check"
										active={copiedContent}
										size={13}
										class={copiedContent ? 'text-method-get' : ''}
									/>
									<span>{copiedContent ? m.common_copied() : m.sync_history_copy_file()}</span>
								</Button>
							{/if}
						</div>
					</div>

					<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
						{#if inspectFile.isBinary}
							<EmptyState compact description={m.sync_history_binary_file({ size: formatBytes(inspectFile.bytes) })} />
						{:else if inspectFile.tooLarge}
							<EmptyState compact description={m.sync_history_too_large({ size: formatBytes(inspectFile.bytes) })} />
						{:else if inspectTab === 'content'}
							<CodeViewer tokenLines={copiedTokenLines} emptyText={m.sync_history_empty_file()} />
						{:else if !activeBefore}
							<EmptyState compact description={m.sync_history_no_target_snapshot()} />
						{:else if computedDiff}
							{#if !activeBefore.existed}
								<div class="flex-none bg-field px-3 py-1.5 text-xs text-method-get shadow-inset-line">
									{m.sync_history_new_file_prefix()}<strong>{activeBefore.targetLabel}</strong>{m.sync_history_new_file_suffix()}
								</div>
							{:else if computedDiff.stats.added === 0 && computedDiff.stats.removed === 0}
								<div class="flex-none bg-field px-3 py-1.5 text-xs text-ink-muted shadow-inset-line">
									{m.sync_history_identical_prefix()}<strong>{activeBefore.targetLabel}</strong>{m.sync_history_identical_suffix()}
								</div>
							{/if}
							<div class="code-hljs min-h-0 flex-1 overflow-auto py-1 font-mono text-code-ui leading-relaxed">
								<div class="min-w-full w-max">
									{#each computedDiff.unified as row, idx (idx)}
										<div
											class="flex px-3 {row.type === 'added'
												? 'diff-row-add'
												: row.type === 'removed'
													? 'diff-row-rem'
													: ''}"
										>
											<span class="w-9 shrink-0 select-none pr-2 text-right text-xs tabular-nums text-ink-muted">
												{row.oldLineNo ?? ''}
											</span>
											<span class="w-9 shrink-0 select-none pr-2 text-right text-xs tabular-nums text-ink-muted">
												{row.newLineNo ?? ''}
											</span>
											<span
												class="w-4 shrink-0 select-none text-center text-xs {row.type === 'added'
													? 'text-method-get'
													: row.type === 'removed'
														? 'text-danger'
														: 'text-ink-muted/50'}"
											>
												{row.type === 'added' ? '+' : row.type === 'removed' ? '-' : ' '}
											</span>
											<span class="flex-1 whitespace-pre">
												{#each row.tokens as tok, ti (ti)}<span class={tok.cls}>{tok.text}</span>{/each}
												{#if row.tokens.length === 0}&nbsp;{/if}
											</span>
										</div>
									{/each}
								</div>
							</div>
						{/if}
					</div>
				{:else}
					<EmptyState compact description={m.sync_history_select_file()} />
				{/if}
			</div>
		</div>
	{/if}
</Modal>

<!-- Revert Sync Modal -->
<Modal
	open={Boolean(revertEntry)}
	onClose={() => {
		if (!store.syncReverting) revertEntry = null;
	}}
	title={m.sync_history_revert_modal_title()}
	subtitle={revertEntry
		? m.sync_history_revert_modal_subtitle({ time: revertEntry.timestamp })
		: undefined}
	size="sm"
>
	{#if revertEntry}
		<div class="space-y-4 p-5">
			<p class="m-0 text-pretty text-xs text-ink-muted">
				{m.sync_history_revert_modal_desc()}
			</p>

			<div class="space-y-2">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-semibold tabular-nums text-ink-muted">
						{m.sync_history_hosts_selected({
							selected: String(revertTargetIds.length),
							total: String(revertHostItems.length)
						})}
					</span>
					<div class="flex items-center gap-1">
						<Button
							variant="ghost"
							size="xs"
							onclick={() => (revertTargetIds = revertHostItems.map((h) => h.targetId))}
						>
							{m.sync_confirm_all()}
						</Button>
						<Button variant="ghost" size="xs" onclick={() => (revertTargetIds = [])}>
							{m.sync_confirm_none()}
						</Button>
					</div>
				</div>

				<div class="max-h-60 divide-y divide-line overflow-y-auto rounded-r2 bg-field px-3">
					{#each revertHostItems as host (host.targetId)}
						{@const checked = revertTargetIds.includes(host.targetId)}
						<label class="flex cursor-pointer items-center justify-between gap-2.5 py-2.5 text-xs">
							<span class="flex min-w-0 items-center gap-2.5">
								<Checkbox
									{checked}
									onChange={() => toggleRevertHost(host.targetId)}
								/>
								<span class="min-w-0 truncate font-medium text-ink">{host.label}</span>
							</span>
							<span class="shrink-0 font-mono text-method tabular-nums text-ink-muted">
								{#if host.restoreCount > 0}
									{m.sync_history_restore_count({ count: String(host.restoreCount) })}
								{/if}
								{#if host.restoreCount > 0 && host.removeCount > 0}
									·
								{/if}
								{#if host.removeCount > 0}
									{m.sync_history_remove_count({ count: String(host.removeCount) })}
								{/if}
							</span>
						</label>
					{/each}
				</div>
			</div>

			{#if revertError}
				<StatusNotice tone="error" compact>{revertError}</StatusNotice>
			{/if}
		</div>
	{/if}

	{#snippet footer()}
		<Button disabled={store.syncReverting} onclick={() => (revertEntry = null)}>{m.common_cancel()}</Button>
		<Button
			variant="default"
			danger
			disabled={store.syncReverting || revertTargetIds.length === 0}
			onclick={() => void confirmRevert()}
		>
			<PhIcon name="arrow-u-up-left" size={14} />
			<span class="tabular-nums">
				{store.syncReverting
					? m.sync_history_reverting()
					: revertTargetIds.length === 1
						? m.sync_history_revert_hosts_one()
						: m.sync_history_revert_hosts_other({ count: String(revertTargetIds.length) })}
			</span>
		</Button>
	{/snippet}
</Modal>
