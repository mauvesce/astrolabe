<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		as?: 'section' | 'div';
		minHeight?: boolean;
		class?: string;
		children?: Snippet;
	}

	let {
		as = 'section',
		minHeight = true,
		class: extraClass = '',
		children
	}: Props = $props();

	let mergedClass = $derived(
		`flex ${minHeight ? 'min-h-sheet-sm' : 'min-h-0'} min-w-0 flex-col overflow-hidden rounded-r3 bg-sheet shadow-elev ${extraClass}`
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
