<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

	type ButtonVariant = 'default' | 'primary' | 'ghost';
	type ButtonSize = 'xs' | 'sm' | 'md';

	interface Props {
		variant?: ButtonVariant;
		size?: ButtonSize;
		iconOnly?: boolean;
		danger?: boolean;
		active?: boolean;
		tooltip?: string;
		href?: string;
		type?: HTMLButtonAttributes['type'];
		disabled?: boolean;
		class?: string;
		children?: Snippet;
		onclick?: (e: MouseEvent) => void;
		[key: string]: unknown;
	}

	let {
		variant = 'default',
		size = 'md',
		iconOnly = false,
		danger = false,
		active = false,
		tooltip,
		href,
		type = 'button',
		disabled = false,
		class: extraClass = '',
		children,
		onclick,
		...rest
	}: Props = $props();

	let variantClass = $derived(
		variant === 'primary' ? 'bench-btn-pri' : variant === 'ghost' ? 'bench-btn-gh' : ''
	);

	let sizeClass = $derived.by(() => {
		if (size === 'xs') return iconOnly ? '!h-6 !w-6 !p-0 text-xs' : '!h-6 !px-2 text-xs';
		if (size === 'sm') return iconOnly ? '!h-7 !w-7 !p-0 text-xs' : '!h-7 !px-2.5 text-xs';
		return iconOnly ? 'bench-btn-ic' : '';
	});

	let stateClass = $derived(
		[
			danger ? 'text-danger' : '',
			active ? 'bg-sel text-ink' : ''
		]
			.filter(Boolean)
			.join(' ')
	);

	let mergedClass = $derived(
		['bench-btn', variantClass, sizeClass, stateClass, extraClass].filter(Boolean).join(' ')
	);
</script>

{#if href}
	<a
		{href}
		class={mergedClass}
		class:pointer-events-none={disabled}
		class:opacity-45={disabled}
		aria-disabled={disabled || undefined}
		data-tip={tooltip}
		{onclick}
		{...rest as HTMLAnchorAttributes}
	>
		{@render children?.()}
	</a>
{:else}
	<button
		{type}
		{disabled}
		class={mergedClass}
		data-tip={tooltip}
		{onclick}
		{...rest as HTMLButtonAttributes}
	>
		{@render children?.()}
	</button>
{/if}
