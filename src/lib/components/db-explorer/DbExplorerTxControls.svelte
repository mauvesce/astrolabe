<script lang="ts">
	import * as m from '$lib/paraglide/messages';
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
		class="gap-1 !px-2 text-xs"
		aria-label={m.dbe_tx_toggle_aria()}
		tooltip={tab.autoCommit ? m.dbe_tx_auto_tip() : m.dbe_tx_manual_tip()}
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
				? m.dbe_tx_auto()
				: tab.inTransaction
					? tab.txStatementsCount > 0
						? m.dbe_tx_active_count({ count: String(tab.txStatementsCount) })
						: m.dbe_tx_active()
					: m.dbe_tx_manual()}
		</span>
	</Button>

	{#if !tab.autoCommit}
		{#if !tab.inTransaction}
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label={m.dbe_tx_begin_aria()}
				tooltip={m.dbe_tx_begin_tip()}
				onclick={() => explorer.beginTransaction(tab.id)}
			>
				<PhIcon name="play-circle" size={15} class="text-acc" />
			</Button>
		{:else}
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label={m.dbe_tx_commit_aria()}
				tooltip={m.dbe_tx_commit_tip()}
				onclick={() => explorer.commitTransaction(tab.id)}
			>
				<PhIcon name="check-circle" size={15} class="text-method-get" />
			</Button>
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				danger
				aria-label={m.dbe_tx_rollback_aria()}
				tooltip={m.dbe_tx_rollback_tip()}
				onclick={() => explorer.rollbackTransaction(tab.id)}
			>
				<PhIcon name="x-circle" size={15} />
			</Button>
		{/if}
	{/if}
</div>
