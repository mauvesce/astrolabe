<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';

	export interface TabItem {
		id: string;
		label: string;
		count?: number;
		badge?: string | number;
		icon?: string;
		disabled?: boolean;
		tooltip?: string;
	}

	interface Props {
		items: TabItem[];
		value: string;
		variant?: 'underline' | 'pill';
		size?: 'sm' | 'md' | 'lg';
		bottomLine?: boolean;
		ariaLabel?: string;
		onChange?: (id: string) => void;
		right?: Snippet;
		class?: string;
	}

	let {
		items,
		value = $bindable(''),
		variant = 'underline',
		size = 'md',
		bottomLine = true,
		ariaLabel,
		onChange,
		right,
		class: extraClass = ''
	}: Props = $props();

	let tablistEl = $state<HTMLDivElement | null>(null);
	let indicatorLeft = $state<number>(0);
	let indicatorWidth = $state<number>(0);
	let indicatorVisible = $state<boolean>(false);
	let indicatorAnimated = $state<boolean>(false);

	function measureIndicator(animate: boolean) {
		if (!tablistEl || variant !== 'underline') return;
		const activeBtn = tablistEl.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
		if (!activeBtn) {
			indicatorVisible = false;
			return;
		}
		indicatorAnimated = animate && indicatorVisible;
		indicatorLeft = activeBtn.offsetLeft;
		indicatorWidth = activeBtn.offsetWidth;
		indicatorVisible = true;
	}

	$effect(() => {
		// Re-measure whenever active value, items, or variant changes
		void value;
		void items;
		void variant;
		measureIndicator(true);
	});

	$effect(() => {
		if (!tablistEl || variant !== 'underline' || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => measureIndicator(false));
		ro.observe(tablistEl);
		return () => ro.disconnect();
	});

	function select(id: string, disabled?: boolean) {
		if (disabled) return;
		value = id;
		onChange?.(id);
	}
</script>

{#if variant === 'underline'}
	<div
		class="flex flex-wrap items-center justify-between gap-2 {bottomLine
			? 'border-b border-line'
			: ''} {extraClass}"
	>
		<div
			bind:this={tablistEl}
			class="relative flex items-center {size === 'lg' ? 'gap-6' : 'gap-4'}"
			role="tablist"
			aria-label={ariaLabel}
		>
			{#each items as item (item.id)}
				{@const active = value === item.id}
				<button
					type="button"
					role="tab"
					aria-selected={active}
					disabled={item.disabled}
					data-tip={item.tooltip}
					class="relative inline-flex items-center font-medium transition-colors duration-100 ease-ui {size === 'sm'
						? 'h-9 gap-1.5 text-[12px]'
						: size === 'lg'
							? 'h-11 gap-2 text-[13.5px]'
							: 'h-10 gap-1.5 text-[13px]'} {active
						? 'text-ink-strong'
						: 'text-ink-muted hover:text-ink-strong'} {item.disabled
						? 'pointer-events-none opacity-45'
						: ''}"
					onclick={() => select(item.id, item.disabled)}
				>
					{#if item.icon}
						<PhIcon name={item.icon} {active} size={size === 'sm' ? 14 : size === 'lg' ? 16 : 15} />
					{/if}
					<span>{item.label}</span>
					{#if item.count !== undefined}
						<span class="font-mono text-[11.5px] tabular-nums text-ink-subtle">{item.count}</span>
					{/if}
					{#if item.badge !== undefined && item.badge !== ''}
						<span class="rounded-[6px] bg-hover px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-muted">
							{item.badge}
						</span>
					{/if}
				</button>
			{/each}

			{#if indicatorVisible}
				<span
					aria-hidden="true"
					class="tab-indicator pointer-events-none absolute bottom-0 left-0 h-[2px] bg-ink-strong"
					data-animated={indicatorAnimated ? '' : undefined}
					style:transform="translate3d({indicatorLeft}px, 0, 0)"
					style:width="{indicatorWidth}px"
				></span>
			{/if}
		</div>

		{#if right}
			{@render right()}
		{/if}
	</div>
{:else}
	<div
		class="flex items-center gap-1 overflow-x-auto {bottomLine ? 'border-b border-line pb-1.5' : ''} {extraClass}"
		role="tablist"
		aria-label={ariaLabel}
	>
		{#each items as item (item.id)}
			{@const active = value === item.id}
			<button
				type="button"
				role="tab"
				aria-selected={active}
				disabled={item.disabled}
				data-tip={item.tooltip}
				class="relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border text-[12.5px] font-medium transition-colors duration-100 ease-ui {item.icon
					? 'pl-2.5 pr-3'
					: 'px-3'} {active
					? 'border-line-seg-active bg-seg-active text-ink-strong'
					: 'border-transparent bg-transparent text-ink-muted hover:bg-hover hover:text-ink'} {item.disabled
					? 'pointer-events-none opacity-45'
					: ''}"
				onclick={() => select(item.id, item.disabled)}
			>
				{#if item.icon}
					<PhIcon name={item.icon} {active} size={14} />
				{/if}
				<span>{item.label}</span>
				{#if item.count !== undefined}
					<span class="font-mono text-[11px] tabular-nums opacity-75">{item.count}</span>
				{/if}
			</button>
		{/each}
	</div>
{/if}

<style>
	.tab-indicator[data-animated] {
		transition:
			transform 130ms cubic-bezier(0.2, 0, 0, 1),
			width 130ms cubic-bezier(0.2, 0, 0, 1);
	}
</style>
