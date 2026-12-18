<script lang="ts">
	import PhIcon from '../PhIcon.svelte';

	export interface SegmentedItem {
		id: string;
		label: string;
		icon?: string;
		count?: number;
		disabled?: boolean;
		tooltip?: string;
	}

	interface Props {
		items: SegmentedItem[];
		value: string;
		size?: 'xs' | 'sm' | 'md' | 'nav';
		fill?: boolean;
		role?: 'group' | 'tablist';
		ariaLabel?: string;
		onChange?: (id: string) => void;
		class?: string;
	}

	let {
		items,
		value = $bindable(''),
		size = 'md',
		fill = false,
		role = 'group',
		ariaLabel,
		onChange,
		class: extraClass = ''
	}: Props = $props();

	let groupEl = $state<HTMLDivElement | null>(null);
	let pillLeft = $state<number>(0);
	let pillWidth = $state<number>(0);
	let pillVisible = $state<boolean>(false);
	let pillAnimated = $state<boolean>(false);

	function measurePill(animate: boolean) {
		if (!groupEl) return;
		const activeBtn = groupEl.querySelector<HTMLElement>('[data-seg-active="true"]');
		if (!activeBtn) {
			pillVisible = false;
			return;
		}
		pillAnimated = animate && pillVisible;
		pillLeft = activeBtn.offsetLeft;
		pillWidth = activeBtn.offsetWidth;
		pillVisible = true;
	}

	$effect(() => {
		void value;
		void items;
		void size;
		void fill;
		measurePill(true);
	});

	$effect(() => {
		if (!groupEl || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => measurePill(false));
		ro.observe(groupEl);
		return () => ro.disconnect();
	});

	let containerClass = $derived.by(() => {
		const layout = fill ? 'flex w-full' : 'inline-flex shrink-0';
		const radius = size === 'xs' ? 'rounded-[8px] p-0.5' : 'rounded-[10px] p-1';
		return `relative ${layout} gap-0.5 ${radius} border border-line bg-recessed ${extraClass}`;
	});

	function getItemClass(hasIcon: boolean): string {
		const flexItem = fill ? 'flex-1 justify-center' : '';
		const motion = 'transition-colors duration-100 ease-ui';
		if (size === 'xs') {
			return `relative z-[1] inline-flex h-[24px] items-center gap-1 whitespace-nowrap rounded-[6px] ${hasIcon ? 'pl-1.5 pr-2' : 'px-2'} text-[11.5px] font-medium ${motion} ${flexItem}`;
		}
		if (size === 'sm') {
			return `relative z-[1] inline-flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-[6px] ${hasIcon ? 'pl-2 pr-2.5' : 'px-2.5'} text-[12px] font-medium ${motion} ${flexItem}`;
		}
		if (size === 'nav') {
			return `relative z-[1] inline-flex h-[28px] items-center gap-1.5 whitespace-nowrap rounded-[7px] ${hasIcon ? 'pl-3 pr-3.5' : 'px-3.5'} text-[12.5px] font-medium ${motion} ${flexItem}`;
		}
		return `relative z-[1] inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-[7px] ${hasIcon ? 'pl-2.5 pr-3' : 'px-3.5'} text-[12.5px] font-medium ${motion} ${flexItem}`;
	}

	function select(id: string, disabled?: boolean) {
		if (disabled) return;
		value = id;
		onChange?.(id);
	}
</script>

<div bind:this={groupEl} class={containerClass} {role} aria-label={ariaLabel}>
	{#if pillVisible}
		<span
			aria-hidden="true"
			class="seg-indicator pointer-events-none absolute left-0 border border-line-seg-active bg-seg-active {size === 'xs'
				? 'inset-y-0.5 rounded-[6px]'
				: 'inset-y-1 rounded-[7px]'}"
			data-animated={pillAnimated ? '' : undefined}
			style:transform="translate3d({pillLeft}px, 0, 0)"
			style:width="{pillWidth}px"
		></span>
	{/if}

	{#each items as item (item.id)}
		{@const active = value === item.id}
		<button
			type="button"
			role={role === 'tablist' ? 'tab' : undefined}
			aria-selected={role === 'tablist' ? active : undefined}
			aria-pressed={role === 'group' ? active : undefined}
			data-seg-active={active ? 'true' : undefined}
			disabled={item.disabled}
			data-tip={item.tooltip}
			class="{getItemClass(Boolean(item.icon))} {active
				? 'text-ink-strong'
				: 'text-ink-muted hover:bg-hover hover:text-ink'} {item.disabled
				? 'pointer-events-none opacity-45'
				: ''}"
			onclick={() => select(item.id, item.disabled)}
		>
			{#if item.icon}
				<PhIcon name={item.icon} {active} size={size === 'xs' || size === 'sm' ? 13 : 15} />
			{/if}
			<span>{item.label}</span>
			{#if item.count !== undefined}
				<span class="font-mono text-method tabular-nums opacity-70">{item.count}</span>
			{/if}
		</button>
	{/each}
</div>

<style>
	.seg-indicator[data-animated] {
		transition:
			transform 130ms cubic-bezier(0.2, 0, 0, 1),
			width 130ms cubic-bezier(0.2, 0, 0, 1);
	}
</style>
