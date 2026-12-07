<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';

	interface Props {
		active?: boolean;
		label?: string;
		icon?: string;
		disabled?: boolean;
		tooltip?: string;
		size?: 'xs' | 'sm';
		onclick?: (e: MouseEvent) => void;
		children?: Snippet;
		class?: string;
	}

	let {
		active = false,
		label,
		icon,
		disabled = false,
		tooltip,
		size = 'xs',
		onclick,
		children,
		class: extraClass = ''
	}: Props = $props();
</script>

<button
	type="button"
	{disabled}
	aria-pressed={active}
	data-tip={tooltip}
	class="inline-flex items-center gap-1 rounded-r1 font-medium transition-colors {size === 'sm'
		? 'h-7 px-2.5 text-xs'
		: 'h-6 px-2 text-xs'} {active
		? 'bg-acc text-acc-ink shadow-inset-pri'
		: 'bg-field text-ink-muted shadow-inset-field hover:bg-field-hover hover:text-ink'} {disabled
		? 'pointer-events-none opacity-45'
		: ''} {extraClass}"
	{onclick}
>
	{#if icon}
		<PhIcon name={icon} size={12} />
	{/if}
	{#if children}
		{@render children()}
	{:else if label}
		<span>{label}</span>
	{/if}
</button>
