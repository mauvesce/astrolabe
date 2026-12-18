<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		as?: 'section' | 'div';
		minHeight?: boolean;
		surface?: 'float' | 'canvas' | 'panel' | 'sidebar';
		class?: string;
		children?: Snippet;
	}

	let {
		as = 'section',
		minHeight = false,
		surface = 'float',
		class: extraClass = '',
		children
	}: Props = $props();

	let bgClass = $derived(
		surface === 'panel'
			? 'bg-panel'
			: surface === 'sidebar'
				? 'bg-sidebar'
				: surface === 'canvas'
					? 'bg-canvas'
					: 'bg-surface-float'
	);

	let mergedClass = $derived(
		`flex ${minHeight ? 'min-h-sheet-sm' : 'min-h-0'} min-w-0 flex-col overflow-hidden rounded-[14px] border border-line ${bgClass} ${extraClass}`
	);
</script>

{#if as === 'div'}
	<div class={mergedClass}>
		{@render children?.()}
	</div>
{:else}
	<section class={mergedClass}>
		{@render children?.()}
	</section>
{/if}
