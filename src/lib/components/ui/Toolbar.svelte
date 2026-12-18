<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		surface?: 'sheet' | 'panel' | 'field' | 'canvas';
		borderBottom?: boolean;
		density?: 'sm' | 'md';
		class?: string;
		children?: Snippet;
	}

	let {
		surface = 'panel',
		borderBottom = false,
		density = 'md',
		class: extraClass = '',
		children
	}: Props = $props();

	let bgClass = $derived(
		surface === 'field'
			? 'bg-recessed'
			: surface === 'canvas'
				? 'bg-canvas'
				: 'bg-panel'
	);
	let padClass = $derived(density === 'sm' ? 'min-h-[38px] px-3 py-1' : 'min-h-[42px] px-3 py-1.5');
	let borderClass = $derived(borderBottom ? 'border-b border-line' : '');
</script>

<div
	class="toolbar-adaptive flex flex-none flex-wrap items-center justify-between gap-x-2 gap-y-1.5 {padClass} {bgClass} {borderClass} {extraClass}"
>
	{@render children?.()}
</div>
