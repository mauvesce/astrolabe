<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		surface?: 'sheet' | 'field';
		borderBottom?: boolean;
		density?: 'sm' | 'md';
		class?: string;
		children?: Snippet;
	}

	let {
		surface = 'sheet',
		borderBottom = false,
		density = 'md',
		class: extraClass = '',
		children
	}: Props = $props();

	let bgClass = $derived(surface === 'field' ? 'bg-field' : '');
	let padClass = $derived(density === 'sm' ? 'px-3 py-1.5' : 'px-3 py-2');
	let borderClass = $derived(borderBottom ? 'shadow-inset-line' : '');
</script>

<div class="toolbar-adaptive flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 {padClass} {bgClass} {borderClass} {extraClass}">
	{@render children?.()}
</div>
