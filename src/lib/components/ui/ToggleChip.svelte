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
	class="relative inline-flex shrink-0 items-center gap-1.5 rounded-[7px] border font-medium whitespace-nowrap transition-[background-color,color,border-color,transform] duration-150 ease-ui active:enabled:scale-[0.97] {size === 'sm'
		? icon
			? 'h-8 pl-2.5 pr-3 text-[12.5px]'
			: 'h-8 px-3 text-[12.5px]'
		: icon
			? 'h-7 pl-2 pr-2.5 text-[12px]'
			: 'h-7 px-2.5 text-[12px]'} {active
		? 'border-acc-border bg-acc-soft text-acc'
		: 'border-line-subtle bg-recessed text-ink-muted hover:border-line-interactive hover:text-ink-strong'} {disabled
		? 'pointer-events-none opacity-45'
		: ''} {extraClass}"
	{onclick}
>
	{#if icon}
		<PhIcon name={icon} {active} size={13} />
	{/if}
	{#if children}
		{@render children()}
	{:else if label}
		<span>{label}</span>
	{/if}
</button>
