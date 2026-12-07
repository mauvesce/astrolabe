<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		icon?: string;
		title?: string;
		description?: string;
		compact?: boolean;
		class?: string;
		children?: Snippet;
	}

	let {
		title,
		description,
		compact = false,
		class: extraClass = '',
		children
	}: Props = $props();
</script>

<div
	class="grid place-items-center text-center text-ink-muted {compact
		? 'gap-1.5 px-3 py-6 text-xs'
		: 'gap-2.5 px-4 py-10'} {extraClass}"
>
	{#if title}
		<div class="font-medium text-ink">{title}</div>
	{/if}
	{#if description}
		<div class="max-w-md whitespace-pre-line text-ink-muted">{description}</div>
	{/if}
	{@render children?.()}
</div>
