<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

	type ButtonVariant = 'default' | 'secondary' | 'primary' | 'accent' | 'outline' | 'ghost';
	type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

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
		ref?: HTMLButtonElement | null;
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
		ref = $bindable(null),
		...rest
	}: Props = $props();

	let variantClass = $derived.by(() => {
		if (danger && variant === 'ghost') return 'bench-btn-gh bench-btn-danger-ghost';
		if (danger) return 'bench-btn-danger';
		if (variant === 'primary') return 'bench-btn-pri';
		if (variant === 'accent') return 'bench-btn-acc';
		if (variant === 'outline') return 'bench-btn-outline';
		if (variant === 'ghost') return 'bench-btn-gh';
		return '';
	});

	let sizeClass = $derived.by(() => {
		if (size === 'xs') {
			return iconOnly
				? '!h-7 !w-7 !p-0 !rounded-[7px] text-xs'
				: '!h-7 !px-2.5 !rounded-[7px] text-[12px]';
		}
		if (size === 'sm') {
			return iconOnly
				? '!h-8 !w-8 !p-0 !rounded-[8px] text-xs'
				: '!h-8 !px-3 !rounded-[8px] text-[12.5px]';
		}
		if (size === 'lg') {
			return iconOnly
				? '!h-10 !w-10 !p-0 !rounded-[10px]'
				: '!h-10 !px-5 !rounded-[10px] text-[13.5px]';
		}
		return iconOnly ? 'bench-btn-ic' : '!h-9 !px-3.5 !rounded-[9px] text-[13px]';
	});

	let stateClass = $derived(
		[
			active ? '!bg-sel !text-ink-strong' : '',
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
		bind:this={ref}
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
