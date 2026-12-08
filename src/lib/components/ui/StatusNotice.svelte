<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';

	type NoticeTone = 'error' | 'warning' | 'success' | 'info' | 'neutral';

	interface Props {
		tone?: NoticeTone;
		icon?: string;
		role?: 'alert' | 'status';
		compact?: boolean;
		class?: string;
		actions?: Snippet;
		children?: Snippet;
	}

	let {
		tone = 'neutral',
		icon,
		role,
		compact = false,
		class: extraClass = '',
		actions,
		children
	}: Props = $props();

	let toneText = $derived.by(() => {
		if (tone === 'error') return 'text-danger';
		if (tone === 'warning') return 'text-method-put';
		if (tone === 'success') return 'text-method-get';
		if (tone === 'info') return 'text-acc';
		return 'text-ink-muted';
	});

	let resolvedIcon = $derived.by(() => {
		if (icon !== undefined) return icon;
		if (tone === 'error') return 'warning-circle';
		if (tone === 'warning') return 'warning';
		if (tone === 'success') return 'check-circle';
		if (tone === 'info') return 'info';
		return '';
	});
</script>

<div
	role={role ?? (tone === 'error' ? 'alert' : 'status')}
	class="flex items-start justify-between gap-2 rounded-r1 bg-field text-xs {compact
		? 'px-2.5 py-1.5'
		: 'px-3 py-2'} {toneText} {extraClass}"
>
	<div class="flex min-w-0 flex-1 items-start gap-2">
		{#if resolvedIcon}
			<PhIcon name={resolvedIcon} weight="fill" size={14} class="mt-0.5 shrink-0" />
		{/if}
		<div class="min-w-0 flex-1 text-pretty">
			{@render children?.()}
		</div>
	</div>
	{#if actions}
		<div class="flex shrink-0 items-center gap-1.5">
			{@render actions()}
		</div>
	{/if}
</div>
