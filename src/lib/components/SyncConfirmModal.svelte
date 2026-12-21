<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { SyncTarget, SyncWorkspace } from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import { Button, Checkbox, Modal, StatusNotice } from './ui';

	interface Props {
		open: boolean;
		workspace: SyncWorkspace;
		masterTarget?: SyncTarget;
		selectedPaths: string[];
		includeMasterCustom?: boolean;
		pushing?: boolean;
		onCancel: () => void;
		onConfirm: (selectedTargetIds: string[]) => void;
	}

	let {
		open,
		workspace,
		masterTarget,
		selectedPaths,
		includeMasterCustom = false,
		pushing = false,
		onCancel,
		onConfirm
	}: Props = $props();

	let destinationTargets = $derived(
		workspace.targets.filter((t) => t.id !== masterTarget?.id)
	);

	let chosenIds = $state<string[]>([]);

	$effect(() => {
		if (open) {
			chosenIds = destinationTargets.filter((t) => t.enabled).map((t) => t.id);
		}
	});

	let effectiveCount = $derived(chosenIds.length + (includeMasterCustom ? 1 : 0));

	function toggleTarget(id: string) {
		if (chosenIds.includes(id)) {
			chosenIds = chosenIds.filter((x) => x !== id);
		} else {
			chosenIds = [...chosenIds, id];
		}
	}

	function isTargetReady(t: SyncTarget): boolean {
		return t.type === 'local' ? Boolean(t.workingDir.trim()) : Boolean(t.connectionId);
	}

	function selectAll() {
		chosenIds = destinationTargets.filter(isTargetReady).map((t) => t.id);
	}

	function selectNone() {
		chosenIds = [];
	}

	let pathSummary = $derived.by(() => {
		if (selectedPaths.length > 1) {
			return m.sync_confirm_selected_items({ count: String(selectedPaths.length) });
		}
		const first = selectedPaths[0];
		return first ? `/${first}` : m.sync_confirm_root();
	});
</script>

<Modal
	{open}
	onClose={onCancel}
	title={m.sync_confirm_title()}
	subtitle={masterTarget
		? m.sync_confirm_source({ source: masterTarget.label || masterTarget.workingDir })
		: undefined}
	size="sm"
>
	<div class="space-y-4 p-5">
		<!-- Scope Summary -->
		<div class="rounded-r2 bg-field px-3 py-2.5 text-xs">
			<div class="text-ink-muted">{m.sync_confirm_path_label()}</div>
			<div class="mt-0.5 truncate font-mono font-medium text-ink">{pathSummary}</div>
			{#if selectedPaths.length > 1}
				<div class="mt-1.5 flex max-h-20 flex-wrap gap-1 overflow-auto">
					{#each selectedPaths as p (p)}
						<span class="rounded bg-sheet px-1.5 py-0.5 font-mono text-method text-ink-muted">
							/{p}
						</span>
					{/each}
				</div>
			{/if}
		</div>

		<!-- Target Servers Selector -->
		<div class="space-y-2">
			<div class="flex items-center justify-between gap-2">
				<span class="text-xs font-semibold tabular-nums text-ink-muted">
					{m.sync_confirm_targets_label({
						selected: String(chosenIds.length),
						total: String(destinationTargets.length)
					})}
				</span>
				{#if destinationTargets.length > 0}
					<div class="flex items-center gap-1">
						<Button variant="ghost" size="xs" onclick={selectAll}>{m.sync_confirm_all()}</Button>
						<Button variant="ghost" size="xs" onclick={selectNone}>{m.sync_confirm_none()}</Button>
					</div>
				{/if}
			</div>

			{#if destinationTargets.length === 0 && !includeMasterCustom}
				<StatusNotice tone="warning" compact>
					{m.sync_confirm_no_targets()}
				</StatusNotice>
			{:else}
				<div class="max-h-60 divide-y divide-line overflow-y-auto rounded-r2 bg-field px-3">
					{#if includeMasterCustom && masterTarget}
						<div class="flex items-center justify-between gap-2 py-2.5 text-xs">
							<div class="flex min-w-0 items-center gap-2.5">
								<PhIcon name="crown" weight="fill" size={14} class="shrink-0 text-acc" />
								<div class="min-w-0">
									<div class="truncate font-medium text-ink">
										{masterTarget.label || masterTarget.workingDir}
									</div>
									<div class="truncate font-mono text-method text-ink-muted">
										{m.sync_confirm_master_edit({ dir: masterTarget.workingDir })}
									</div>
								</div>
							</div>
							<span class="shrink-0 rounded bg-acc-soft px-1.5 py-0.5 font-mono text-method text-acc">
								{m.sync_confirm_master_badge()}
							</span>
						</div>
					{/if}

					{#each destinationTargets as target (target.id)}
						{@const isLocal = target.type === 'local'}
						{@const isReady = isTargetReady(target)}
						{@const checked = chosenIds.includes(target.id)}
						<label
							class="flex cursor-pointer items-center gap-2.5 py-2.5 text-xs {isReady
								? ''
								: 'pointer-events-none opacity-50'}"
						>
							<Checkbox
								{checked}
								disabled={!isReady}
								onChange={() => toggleTarget(target.id)}
							/>
							<span class="min-w-0 flex-1">
								<span class="block truncate font-medium text-ink">
									{target.label || target.workingDir || (isLocal ? m.sync_local_folder() : m.sync_confirm_server_target())}
								</span>
								<span class="block truncate font-mono text-method text-ink-muted">
									{target.workingDir || m.sync_confirm_no_dir()}
									{#if isLocal}
										{m.sync_confirm_local_tag()}
									{:else if !isReady}
										{m.sync_confirm_no_ssh_tag()}
									{/if}
								</span>
							</span>
						</label>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#snippet footer()}
		<Button disabled={pushing} onclick={onCancel}>{m.common_cancel()}</Button>
		<Button
			variant="primary"
			disabled={pushing || effectiveCount === 0}
			onclick={() => onConfirm(chosenIds)}
		>
			<PhIcon name="paper-plane-tilt" size={13} />
			<span class="tabular-nums">
				{pushing
					? m.sync_syncing()
					: effectiveCount === 1
						? m.sync_confirm_sync_to_one()
						: m.sync_confirm_sync_to_other({ count: String(effectiveCount) })}
			</span>
		</Button>
	{/snippet}
</Modal>
