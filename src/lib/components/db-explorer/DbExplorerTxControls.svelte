<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button } from '../ui';

	interface Props {
		explorer: DbExplorerStore;
		tab: DbExplorerTab;
	}

	let { explorer, tab }: Props = $props();
</script>

<div class="flex shrink-0 items-center gap-0.5">
	<Button
		variant="ghost"
		size="sm"
		active={!tab.autoCommit}
		class="gap-1 !px-2 font-mono text-xs"
		aria-label="Toggle transaction mode"
		tooltip={tab.autoCommit
			? 'Auto-commit ON — click to switch to Manual Transaction mode'
			: 'Manual Transaction mode — click to switch to Auto-commit'}
		onclick={() => explorer.toggleAutoCommit(tab.id)}
	>
		<PhIcon
			name="lightning"
			activeName="lock-simple"
			active={!tab.autoCommit}
			size={13}
			class={tab.autoCommit ? 'text-method-get' : 'text-method-put'}
		/>
		<span class="tabular-nums">
			<span class="toolbar-label-lg">Tx: </span>{tab.autoCommit
				? 'Auto'
				: tab.inTransaction
					? `Active${tab.txStatementsCount > 0 ? ` (${tab.txStatementsCount})` : ''}`
					: 'Manual'}
		</span>
	</Button>

	{#if !tab.autoCommit}
		{#if !tab.inTransaction}
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Begin transaction"
				tooltip="Begin transaction (BEGIN)"
				onclick={() => explorer.beginTransaction(tab.id)}
			>
				<PhIcon name="play-circle" size={15} class="text-acc" />
			</Button>
		{:else}
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Commit transaction"
				tooltip="Commit transaction (COMMIT)"
				onclick={() => explorer.commitTransaction(tab.id)}
			>
				<PhIcon name="check-circle" size={15} class="text-method-get" />
			</Button>
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				danger
				aria-label="Rollback transaction"
				tooltip="Rollback transaction (ROLLBACK)"
				onclick={() => explorer.rollbackTransaction(tab.id)}
			>
				<PhIcon name="x-circle" size={15} />
			</Button>
		{/if}
	{/if}
</div>
