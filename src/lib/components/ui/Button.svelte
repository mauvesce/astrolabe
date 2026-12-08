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
		static?: boolean;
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
		static: isStatic = false,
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
		if (size === 'xs') {
			return iconOnly
				? '!h-6 !w-6 !p-0 text-xs after:!-inset-y-2 after:!inset-x-0'
				: '!h-6 !px-2 text-xs after:!-inset-y-2 [&:has(>svg:first-child:not(:only-child))]:!pl-1.5 [&:has(>svg:last-child:not(:only-child))]:!pr-1.5';
		}
		if (size === 'sm') {
			return iconOnly
				? '!h-7 !w-7 !p-0 text-xs after:!-inset-y-1.5 after:!inset-x-0'
				: '!h-7 !px-2.5 text-xs after:!-inset-y-1.5 [&:has(>svg:first-child:not(:only-child))]:!pl-2 [&:has(>svg:last-child:not(:only-child))]:!pr-2';
		}
		return iconOnly
			? 'bench-btn-ic'
			: '[&:has(>svg:first-child:not(:only-child))]:pl-2.5 [&:has(>svg:last-child:not(:only-child))]:pr-2.5';
	});

	let stateClass = $derived(
		[
			danger ? 'text-danger' : '',
			active ? 'bg-sel text-ink' : '',
			isStatic ? 'active:!transform-none' : ''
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
