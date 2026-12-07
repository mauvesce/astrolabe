<script lang="ts">
	import PhIcon from '../PhIcon.svelte';

	export interface SegmentedItem {
		id: string;
		label: string;
		icon?: string;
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
		const radius = size === 'xs' ? 'rounded-r1 p-0.5' : size === 'nav' ? 'rounded-r2 p-1' : 'rounded-r2 p-0.5';
		return `${layout} gap-0.5 ${radius} bg-sel ${extraClass}`;
	});

	let itemBaseClass = $derived.by(() => {
		const flexItem = fill ? 'flex-1 justify-center' : '';
		if (size === 'xs') {
			return `inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium transition-colors ${flexItem}`;
		}
		if (size === 'sm') {
			return `inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-r1 px-2.5 text-xs font-medium transition-colors ${flexItem}`;
		}
		if (size === 'nav') {
			return `inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-r1 px-3.5 font-medium transition-colors ${flexItem}`;
		}
		return `inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-r1 px-3 font-medium transition-colors ${flexItem}`;
	});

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
			class="{itemBaseClass} {active
				? 'bg-sheet text-ink shadow-elev-s'
				: 'text-ink-muted hover:text-ink'} {item.disabled
				? 'pointer-events-none opacity-45'
				: ''}"
			onclick={() => select(item.id, item.disabled)}
		>
			{#if item.icon}
				<PhIcon name={item.icon} size={size === 'xs' || size === 'sm' ? 13 : 15} />
			{/if}
			<span>{item.label}</span>
		</button>
	{/each}
</div>
