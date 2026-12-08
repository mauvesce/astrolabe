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
		<div class="empty-stagger text-ink-muted/80" style:--stagger-delay="0ms">
			<PhIcon name={icon} size={compact ? 20 : 28} />
		</div>
	{/if}
	{#if title}
		<div
			class="empty-stagger text-balance font-medium text-ink"
			style:--stagger-delay={icon ? '80ms' : '0ms'}
		>
			{title}
		</div>
	{/if}
	{#if description}
		<div
			class="empty-stagger max-w-md whitespace-pre-line text-pretty text-ink-muted"
			style:--stagger-delay={icon && title ? '160ms' : icon || title ? '90ms' : '0ms'}
		>
			{description}
		</div>
	{/if}
	{#if children}
		<div
			class="empty-stagger"
			style:--stagger-delay={icon && title && description
				? '240ms'
				: (icon ? 1 : 0) + (title ? 1 : 0) + (description ? 1 : 0) > 1
					? '180ms'
					: '90ms'}
		>
			{@render children()}
		</div>
	{/if}
</div>

<style>
	.empty-stagger {
		opacity: 0;
		transform: translateY(10px);
		filter: blur(4px);
		animation: empty-stagger-in 320ms cubic-bezier(0.2, 0, 0, 1) var(--stagger-delay, 0ms) forwards;
	}

	@keyframes empty-stagger-in {
		to {
			opacity: 1;
			transform: translateY(0);
			filter: blur(0);
		}
	}
</style>
