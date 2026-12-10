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

	let containerClass = $derived.by(() => {
		const layout = fill ? 'flex w-full' : 'inline-flex shrink-0';
		// Concentric radii: xs = 4px inner + 2px pad = 6px (r1); sm/md/nav = 6px inner (r1) + 4px pad (p-1) = 10px (r2)
		const radius = size === 'xs' ? 'rounded-r1 p-0.5' : 'rounded-r2 p-1';
		return `${layout} gap-0.5 ${radius} bg-sel ${extraClass}`;
	});

	function getItemClass(hasIcon: boolean): string {
		const flexItem = fill ? 'flex-1 justify-center' : '';
		const motion = 'transition-colors duration-100 ease-ui';
		if (size === 'xs') {
			return `inline-flex items-center gap-1 whitespace-nowrap rounded ${hasIcon ? 'pl-1.5 pr-2' : 'px-2'} py-0.5 text-xs font-medium ${motion} ${flexItem}`;
		}
		if (size === 'sm') {
			return `inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-r1 ${hasIcon ? 'pl-2 pr-2.5' : 'px-2.5'} text-xs font-medium ${motion} ${flexItem}`;
		}
		if (size === 'nav') {
			return `inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-r1 ${hasIcon ? 'pl-3 pr-3.5' : 'px-3.5'} font-medium ${motion} ${flexItem}`;
		}
		return `inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-r1 ${hasIcon ? 'pl-2.5 pr-3' : 'px-3'} font-medium ${motion} ${flexItem}`;
	}

	function select(id: string, disabled?: boolean) {
		if (disabled) return;
		value = id;
		onChange?.(id);
	}
</script>

<div class={containerClass} {role} aria-label={ariaLabel}>
	{#each items as item (item.id)}
		{@const active = value === item.id}
		<button
			type="button"
			role={role === 'tablist' ? 'tab' : undefined}
			aria-selected={role === 'tablist' ? active : undefined}
			aria-pressed={role === 'group' ? active : undefined}
			disabled={item.disabled}
			data-tip={item.tooltip}
			class="{getItemClass(Boolean(item.icon))} {active
				? 'bg-sheet text-ink shadow-elev-s'
				: 'text-ink-muted hover:text-ink'} {item.disabled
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
