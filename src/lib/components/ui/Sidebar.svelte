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
		top?: Snippet;
		titleSlot?: Snippet;
		addLabel?: string;
		onAdd?: () => void;
		headerActions?: Snippet;
		search?: string;
		searchPlaceholder?: string;
		searchAriaLabel?: string;
		searchInputEl?: HTMLInputElement | null;
		onSearchKeydown?: (e: KeyboardEvent) => void;
		onSearchFocus?: () => void;
		onSearchBlur?: () => void;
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
		top,
		titleSlot,
		addLabel = 'Add',
		onAdd,
		headerActions,
		search = $bindable(),
		searchPlaceholder = 'Search…',
		searchAriaLabel,
		searchInputEl = $bindable(null),
		onSearchKeydown,
		onSearchFocus,
		onSearchBlur,
		showSearch = false,
		footer,
		children,
		class: extraClass = ''
	}: Props = $props();

	let hasSearch = $derived(showSearch || search !== undefined);
</script>

<aside
	class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px] border border-line bg-surface-float {extraClass}"
>
	{#if collapsed}
		<div class="flex flex-col items-center pt-1.5">
			{#if onToggleCollapse}
				<Button
					variant="ghost"
					iconOnly
					aria-label={expandLabel}
					tooltip={expandLabel}
					onclick={onToggleCollapse}
				>
					<PhIcon name="sidebar-simple" size={16} />
				</Button>
			{/if}
		</div>
	{:else}
		{#if top}
			{@render top()}
		{/if}
		{#if titleSlot}
			{@render titleSlot()}
		{:else if title || onAdd || headerActions || onToggleCollapse}
			<div
				class="flex h-11 flex-none items-center justify-between border-b border-line bg-surface-float px-3"
			>
				<span class="truncate text-[13px] font-medium text-ink">{title ?? ''}</span>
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
							<PhIcon name="plus" size={16} />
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
							<PhIcon name="sidebar-simple" size={16} />
						</Button>
					{/if}
				</span>
			</div>
		{/if}

		{#if hasSearch}
			<div class="flex-none p-2 pb-1.5">
				<SearchInput
					bind:value={search}
					bind:inputEl={searchInputEl}
					size="md"
					placeholder={searchPlaceholder}
					ariaLabel={searchAriaLabel || searchPlaceholder}
					onkeydown={onSearchKeydown}
					onfocus={onSearchFocus}
					onblur={onSearchBlur}
				/>
			</div>
		{/if}

		<div class="min-h-0 flex-1 overflow-auto p-2 {hasSearch ? 'pt-0.5' : ''}">
			{@render children?.()}
		</div>

		{#if footer}
			<div class="flex-none border-t border-line bg-recessed">
				{@render footer()}
			</div>
		{/if}
	{/if}
</aside>
