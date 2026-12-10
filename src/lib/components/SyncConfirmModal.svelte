<script lang="ts">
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
			return `${selectedPaths.length} selected items`;
		}
		const first = selectedPaths[0];
		return first ? `/${first}` : 'Working directory root';
	});
</script>

<Modal
	{open}
	onClose={onCancel}
	title="Confirm sync"
	subtitle={masterTarget ? `Source: ${masterTarget.label || masterTarget.workingDir}` : undefined}
	size="sm"
>
	<div class="space-y-4 p-5">
		<!-- Scope Summary -->
		<div class="rounded-r2 bg-field px-3 py-2.5 text-xs">
			<div class="text-ink-muted">Path to sync</div>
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
					Target servers ({chosenIds.length} of {destinationTargets.length} selected)
				</span>
				{#if destinationTargets.length > 0}
					<div class="flex items-center gap-1">
						<Button variant="ghost" size="xs" onclick={selectAll}>All</Button>
						<Button variant="ghost" size="xs" onclick={selectNone}>None</Button>
					</div>
				{/if}
			</div>

			{#if destinationTargets.length === 0 && !includeMasterCustom}
				<StatusNotice tone="warning" compact>
					Add at least one destination server in the left pane before syncing.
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
										{masterTarget.workingDir} · custom master edit
									</div>
								</div>
							</div>
							<span class="shrink-0 rounded bg-acc-soft px-1.5 py-0.5 font-mono text-method text-acc">
								Master
							</span>
						</div>
					{/if}

					{#each destinationTargets as target (target.id)}
						{@const isLocal = target.type === 'local'}
						{@const isReady = isTargetReady(target)}
						{@const checked = chosenIds.includes(target.id)}
						<label
							class="flex cursor-pointer items-center justify-between gap-2.5 py-2.5 text-xs {isReady
								? ''
								: 'pointer-events-none opacity-50'}"
						>
							<span class="flex min-w-0 items-center gap-2.5">
								<Checkbox
									{checked}
									disabled={!isReady}
									onChange={() => toggleTarget(target.id)}
								/>
								<span class="min-w-0">
									<span class="block truncate font-medium text-ink">
										{target.label || target.workingDir || (isLocal ? 'Local folder' : 'Server target')}
									</span>
									<span class="block truncate font-mono text-method text-ink-muted">
										{target.workingDir || '(no directory)'}
										{#if isLocal}
											· local folder
										{:else if !isReady}
											· no SSH connection
										{/if}
									</span>
								</span>
							</span>
							<span
								class="shrink-0 rounded px-1.5 py-0.5 font-mono text-method {checked
									? 'bg-acc-soft text-acc'
									: 'bg-sheet text-ink-muted'}"
							>
								{checked ? 'Will sync' : 'Skipped'}
							</span>
						</label>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#snippet footer()}
		<Button disabled={pushing} onclick={onCancel}>Cancel</Button>
		<Button
			variant="primary"
			disabled={pushing || effectiveCount === 0}
			onclick={() => onConfirm(chosenIds)}
		>
			<PhIcon name="paper-plane-tilt" size={13} />
			<span class="tabular-nums">
				{pushing
					? 'Syncing…'
					: `Sync to ${effectiveCount} server${effectiveCount === 1 ? '' : 's'}`}
			</span>
		</Button>
	{/snippet}
</Modal>
