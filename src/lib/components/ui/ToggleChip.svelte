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
	class="relative inline-flex items-center gap-1 rounded-r1 font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-ui active:enabled:scale-[0.96] after:absolute after:-inset-y-1.5 after:inset-x-0 {size === 'sm'
		? icon
			? 'h-7 pl-2 pr-2.5 text-xs'
			: 'h-7 px-2.5 text-xs'
		: icon
			? 'h-6 pl-1.5 pr-2 text-xs'
			: 'h-6 px-2 text-xs'} {active
		? 'bg-acc text-acc-ink shadow-inset-pri'
		: 'bg-field text-ink-muted shadow-inset-field hover:bg-field-hover hover:text-ink'} {disabled
		? 'pointer-events-none opacity-45'
		: ''} {extraClass}"
	{onclick}
>
	{#if icon}
		<PhIcon name={icon} {active} size={12} />
	{/if}
	{#if children}
		{@render children()}
	{:else if label}
		<span>{label}</span>
	{/if}
</button>
