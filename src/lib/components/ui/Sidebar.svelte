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

<div class="flex min-h-0 min-w-0 flex-col overflow-hidden {extraClass}">
	<!-- Split top chrome: workspace selector, workspace actions & module tabs sit directly on bg-canvas -->
	{#if top}
		<div
			class="sidebar-top-collapse flex-none"
			data-collapsed={collapsed ? '' : undefined}
			aria-hidden={collapsed ? 'true' : undefined}
		>
			<div class="sidebar-top-inner">
				<div class="min-w-[196px]">
					{@render top()}
				</div>
			</div>
		</div>
	{/if}

	<!-- Floating matte sidebar panel: title, actions, search & module content -->
	<aside
		class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-line bg-surface-float"
	>
		<!-- Collapsed rail strip -->
		<div
			class="sidebar-rail-overlay absolute inset-0 z-10 flex flex-col items-center pt-1.5"
			data-visible={collapsed ? '' : undefined}
			aria-hidden={!collapsed ? 'true' : undefined}
		>
			{#if onToggleCollapse}
				<Button
					variant="ghost"
					iconOnly
					tabindex={collapsed ? 0 : -1}
					aria-label={expandLabel}
					tooltip={expandLabel}
					onclick={onToggleCollapse}
				>
					<PhIcon name="sidebar-simple" size={16} />
				</Button>
			{/if}
		</div>

		<!-- Expanded sidebar content (fixed min-width prevents text reflow while width animates) -->
		<div
			class="sidebar-body-layer flex min-h-0 min-w-[196px] flex-1 flex-col"
			data-collapsed={collapsed ? '' : undefined}
			aria-hidden={collapsed ? 'true' : undefined}
			inert={collapsed || undefined}
		>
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
		</div>
	</aside>
</div>

<style>
	.sidebar-top-collapse {
		display: grid;
		grid-template-rows: 1fr;
		opacity: 1;
		margin-bottom: 10px;
		transition:
			grid-template-rows 220ms cubic-bezier(0.32, 0.72, 0, 1),
			opacity 140ms cubic-bezier(0.23, 1, 0.32, 1),
			margin-bottom 220ms cubic-bezier(0.32, 0.72, 0, 1);
	}

	.sidebar-top-collapse[data-collapsed] {
		grid-template-rows: 0fr;
		opacity: 0;
		margin-bottom: 0;
		pointer-events: none;
	}

	.sidebar-top-inner {
		overflow: hidden;
		min-height: 0;
	}

	.sidebar-rail-overlay {
		opacity: 0;
		pointer-events: none;
		transition: opacity 120ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.sidebar-rail-overlay[data-visible] {
		opacity: 1;
		pointer-events: auto;
	}

	.sidebar-body-layer {
		opacity: 1;
		transition: opacity 120ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.sidebar-body-layer[data-collapsed] {
		opacity: 0;
		pointer-events: none;
	}

	@media (prefers-reduced-motion: reduce) {
		.sidebar-top-collapse {
			transition: opacity 100ms ease;
		}
		.sidebar-rail-overlay,
		.sidebar-body-layer {
			transition: opacity 100ms ease;
		}
	}
</style>
