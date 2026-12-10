<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';

	interface Props {
		icon?: string;
		title?: string;
		description?: string;
		compact?: boolean;
		class?: string;
		children?: Snippet;
	}

	let {
		icon,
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
	{#if icon}
		<div class="text-ink-muted/80">
			<PhIcon name={icon} size={compact ? 20 : 28} />
		</div>
	{/if}
	{#if title}
		<div class="text-balance font-medium text-ink">
			{title}
		</div>
	{/if}
	{#if description}
		<div class="max-w-md whitespace-pre-line text-pretty text-ink-muted">
			{description}
		</div>
	{/if}
	{#if children}
		<div>
			{@render children()}
		</div>
	{/if}
</div>
