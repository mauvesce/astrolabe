<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';
	import SearchInput from './SearchInput.svelte';

	interface Props {
		collapsed?: boolean;
		onToggleCollapse?: () => void;
		expandLabel?: string;
		collapseLabel?: string;
		title?: string;
		titleSlot?: Snippet;
		addLabel?: string;
		onAdd?: () => void;
		headerActions?: Snippet;
		search?: string;
		searchPlaceholder?: string;
		searchAriaLabel?: string;
		showSearch?: boolean;
		footer?: Snippet;
		children?: Snippet;
		class?: string;
	}

	let {
		collapsed = false,
		onToggleCollapse,
		expandLabel = 'Expand sidebar',
		collapseLabel = 'Collapse sidebar',
		title,
		titleSlot,
		addLabel = 'Add',
		onAdd,
		headerActions,
		search = $bindable(),
		searchPlaceholder = 'Search…',
		searchAriaLabel,
		showSearch = false,
		footer,
		children,
		class: extraClass = ''
	}: Props = $props();

	let hasSearch = $derived(showSearch || search !== undefined);
</script>

<aside class="flex min-h-0 min-w-0 flex-col overflow-hidden pb-2 pt-0.5 {extraClass}">
	{#if collapsed}
		<div class="flex flex-col items-center pt-1">
			{#if onToggleCollapse}
				<Button
					variant="ghost"
					iconOnly
					aria-label={expandLabel}
					tooltip={expandLabel}
					onclick={onToggleCollapse}
				>
					<PhIcon name="sidebar-simple" />
				</Button>
			{/if}
		</div>
	{:else}
		{#if titleSlot}
			{@render titleSlot()}
		{:else if title || onAdd || headerActions || onToggleCollapse}
			<div
				class="flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-1 text-xs font-semibold text-ink-muted"
			>
				<span>{title ?? ''}</span>
				<span class="flex items-center gap-0.5">
					{#if headerActions}
						{@render headerActions()}
					{/if}
					{#if onAdd}
						<Button
							variant="ghost"
							iconOnly
							aria-label={addLabel}
							tooltip={addLabel}
							onclick={onAdd}
						>
							<PhIcon name="plus" />
						</Button>
					{/if}
					{#if onToggleCollapse}
						<Button
							variant="ghost"
							iconOnly
							aria-label={collapseLabel}
							tooltip={collapseLabel}
							onclick={onToggleCollapse}
						>
							<PhIcon name="sidebar-simple" />
						</Button>
					{/if}
				</span>
			</div>
		{/if}

		{#if hasSearch}
			<div class="px-1 pb-1.5">
				<SearchInput
					bind:value={search}
					size="sm"
					placeholder={searchPlaceholder}
					ariaLabel={searchAriaLabel || searchPlaceholder}
				/>
			</div>
		{/if}

		<div class="min-h-0 flex-1 overflow-auto">
			{@render children?.()}
		</div>

		{#if footer}
			{@render footer()}
		{/if}
	{/if}
</aside>
