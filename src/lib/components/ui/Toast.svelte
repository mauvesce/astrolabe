<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import { MENU_IN, MENU_OUT, subtleShift } from './transitions';

	export type ToastTone = 'neutral' | 'success' | 'warning' | 'info' | 'error';

	interface Props {
		visible: boolean;
		tone?: ToastTone;
		icon?: string;
		message?: string;
		class?: string;
		actions?: Snippet;
		children?: Snippet;
	}

	let {
		visible,
		tone = 'neutral',
		icon,
		message = '',
		class: extraClass = '',
		actions,
		children
	}: Props = $props();

	let resolvedIcon = $derived.by(() => {
		if (icon) return icon;
		if (tone === 'success') return 'check-circle';
		if (tone === 'warning') return 'warning';
		if (tone === 'info') return 'info';
		if (tone === 'error') return 'warning-circle';
		return 'info';
	});

	let iconColor = $derived.by(() => {
		if (tone === 'success') return 'text-acc';
		if (tone === 'warning') return 'text-warn';
		if (tone === 'info') return 'text-info';
		if (tone === 'error') return 'text-danger';
		return 'text-ink-muted';
	});
</script>

{#if visible}
	<div
		in:subtleShift={MENU_IN}
		out:subtleShift={MENU_OUT}
		role={tone === 'error' ? 'alert' : 'status'}
		class="overlay-bloom-cool flex items-center gap-2.5 rounded-[12px] px-3.5 py-2.5 text-[13px] font-medium text-ink-strong {extraClass}"
	>
		<PhIcon name={resolvedIcon} size={16} class="shrink-0 {iconColor}" />
		<div class="min-w-0 flex-1">
			{#if children}
				{@render children()}
			{:else}
				{message}
			{/if}
		</div>
		{#if actions}
			<div class="flex shrink-0 items-center gap-1">
				{@render actions()}
			</div>
		{/if}
	</div>
{/if}
