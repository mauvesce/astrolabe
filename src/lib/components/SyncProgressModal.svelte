<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { NOTICE_IN, subtleShift } from './ui/transitions';
	import { Button, EmptyState, Modal, StatusNotice } from './ui';

	interface Props {
		store: WorkspaceStore;
		onClose: () => void;
	}

	let { store, onClose }: Props = $props();

	let listEl = $state<HTMLDivElement | null>(null);

	let hasErrors = $derived(
		Boolean(store.syncProgressError) ||
			store.syncProgressFiles.some((f) => f.failedTargets.length > 0) ||
			Boolean(store.syncPushResult && !store.syncPushResult.ok)
	);

	let completedFilesCount = $derived(
		store.syncProgressFiles.filter(
			(f) => f.syncedTargets.length + f.failedTargets.length >= Math.max(1, store.syncTotalTargets)
		).length
	);

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	$effect(() => {
		const count = store.syncProgressFiles.length;
		if (count > 0 && store.syncPushing && listEl) {
			listEl.scrollTop = listEl.scrollHeight;
		}
	});
</script>

<Modal
	open={true}
	{onClose}
	size="sm"
	closeOnBackdrop={!store.syncPushing}
	closeOnEscape={!store.syncPushing}
	showClose={false}
	ariaLabel={m.sync_progress_aria()}
>
	{#snippet header()}
		<div class="flex items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex items-center gap-2 text-sm font-semibold text-ink">
				{#if store.syncPushing}
					<PhIcon name="arrows-clockwise" size={17} class="animate-spin text-acc" />
					<span>{m.sync_progress_syncing_title()}</span>
				{:else if hasErrors}
					<PhIcon name="warning-circle" size={17} class="text-danger" />
					<span>{m.sync_progress_errors_title()}</span>
				{:else}
					<PhIcon name="check-circle" size={17} class="text-method-get" />
					<span>{m.sync_progress_complete_title()}</span>
				{/if}
			</div>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label={m.sync_progress_close_aria()}
				tooltip={store.syncPushing ? m.sync_progress_hide_tip() : m.common_close()}
				onclick={onClose}
			>
				<PhIcon name="x" size={15} />
			</Button>
		</div>
	{/snippet}

	<!-- Live Counter Bar -->
	<div class="flex items-center justify-between gap-3 bg-field px-5 py-2 text-xs text-ink-muted shadow-inset-line">
		<span class="font-medium tabular-nums">
			{#if store.syncTotalFiles > 0}
				{store.syncTotalFiles === 1
					? m.sync_progress_files_one({ done: String(completedFilesCount) })
					: m.sync_progress_files_other({
							done: String(completedFilesCount),
							total: String(store.syncTotalFiles)
						})}
			{:else if store.syncPushing}
				{m.sync_progress_scanning()}
			{:else}
				{m.sync_progress_zero_files()}
			{/if}
			{#if store.syncTotalTargets > 0}
				{store.syncTotalTargets === 1
					? m.sync_progress_targets_one()
					: m.sync_progress_targets_other({ count: String(store.syncTotalTargets) })}
			{/if}
		</span>

		{#if store.syncPushResult}
			<span class="font-mono tabular-nums">{store.syncPushResult.durationMs} ms</span>
		{/if}
	</div>

	<!-- Synced Files Feed -->
	<div bind:this={listEl} class="min-h-0 flex-1 overflow-auto p-4">
		{#if store.syncProgressError}
			<StatusNotice tone="error" class="mb-3 rounded-r2">
				{store.syncProgressError}
			</StatusNotice>
		{/if}

		{#if store.syncProgressFiles.length === 0}
			{#if store.syncPushing}
				<div class="flex flex-col items-center justify-center gap-2 py-10 text-center text-xs text-ink-muted">
					<PhIcon name="arrows-clockwise" size={20} class="animate-spin text-acc" />
					<span>{m.sync_progress_connecting()}</span>
				</div>
			{:else if !store.syncProgressError}
				<EmptyState
					compact
					description={m.sync_progress_no_transfer()}
				/>
			{/if}
		{:else}
			<div class="flex flex-col gap-1">
				{#each store.syncProgressFiles as file (file.relativePath)}
					{@const totalAttempts = file.syncedTargets.length + file.failedTargets.length}
					{@const allDone = totalAttempts >= Math.max(1, store.syncTotalTargets)}
					{@const fileHasError = file.failedTargets.length > 0}
					<div
						in:subtleShift={NOTICE_IN}
						class="flex items-center gap-2.5 rounded-r2 py-1 text-xs"
						data-tip={fileHasError
							? file.failedTargets.map((f) => `${f.label}: ${f.error}`).join(' | ')
							: file.syncedTargets.length > 0
								? m.sync_progress_synced_to({ targets: file.syncedTargets.join(', ') })
								: ''}
					>
						{#if fileHasError}
							<PhIcon name="warning-circle" weight="fill" size={14} class="shrink-0 text-danger" />
						{:else if allDone || !store.syncPushing}
							<PhIcon name="check-circle" weight="fill" size={14} class="shrink-0 text-method-get" />
						{:else}
							<PhIcon name="arrows-clockwise" size={14} class="shrink-0 animate-spin text-acc" />
						{/if}

						<span class="min-w-0 flex-1 truncate font-mono text-ink">
							{file.relativePath}
						</span>

						<span class="shrink-0 font-mono text-ink-muted tabular-nums">
							{formatBytes(file.bytes)}
						</span>

						{#if store.syncTotalTargets > 1}
							<span
								class="shrink-0 font-mono tabular-nums {fileHasError
									? 'text-danger'
									: 'text-ink-muted'}"
							>
								{file.syncedTargets.length}/{store.syncTotalTargets}
							</span>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

		{#if store.syncPushResult && !store.syncPushing}
			<div class="mt-4 space-y-1 pt-3 shadow-inset-top">
				<div class="pb-1 text-xs font-semibold text-ink-muted">{m.sync_progress_targets_heading()}</div>
				{#each store.syncPushResult.results.filter((r) => r.status !== 'master') as r (r.targetId)}
					<div class="flex items-center justify-between gap-2 text-xs">
						<span class="truncate font-medium text-ink">{r.label}</span>
						<span
							class="shrink-0 font-mono tabular-nums {r.status === 'synced'
								? 'text-method-get'
								: r.status === 'skipped'
									? 'text-ink-muted'
									: 'text-danger'}"
						>
							{r.message}
						</span>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	{#snippet footer()}
		<Button variant={store.syncPushing ? 'default' : 'primary'} onclick={onClose}>
			{store.syncPushing ? m.sync_progress_hide() : m.sync_progress_done()}
		</Button>
	{/snippet}
</Modal>
