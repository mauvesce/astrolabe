<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		hint?: string;
		for?: string;
		hintSlot?: Snippet;
		children?: Snippet;
		class?: string;
		labelClass?: string;
	}

	let {
		label,
		hint,
		for: htmlFor,
		hintSlot,
		children,
		class: extraClass = '',
		labelClass = ''
	}: Props = $props();
</script>

<div class="flex flex-col gap-1 {extraClass}">
	<div class="flex items-center justify-between gap-2 text-xs font-medium text-ink-muted {labelClass}">
		{#if htmlFor}
			<label for={htmlFor}>{label}</label>
		{:else}
			<span>{label}</span>
		{/if}
		{#if hintSlot}
			{@render hintSlot()}
		{:else if hint}
			<em class="font-mono text-xs not-italic opacity-90">{hint}</em>
		{/if}
	</div>
	{@render children?.()}
</div>
