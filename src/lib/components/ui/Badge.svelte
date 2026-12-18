<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';

	export type BadgeTone = 'neutral' | 'accent' | 'warning' | 'info' | 'danger';

	interface Props {
		tone?: BadgeTone;
		mono?: boolean;
		icon?: string;
		tooltip?: string;
		class?: string;
		children?: Snippet;
	}

	let {
		tone = 'neutral',
		mono = false,
		icon,
		tooltip,
		class: extraClass = '',
		children
	}: Props = $props();

	let toneClass = $derived.by(() => {
		if (tone === 'accent') return 'bg-acc-soft text-acc';
		if (tone === 'warning') return 'bg-warn-soft text-warn';
		if (tone === 'info') return 'bg-info-soft text-info';
		if (tone === 'danger') return 'bg-danger-soft text-danger';
		return 'bg-hover text-ink-muted';
	});
</script>

<span
	data-tip={tooltip}
	class="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium leading-none tabular-nums {mono
		? 'font-mono'
		: ''} {toneClass} {extraClass}"
>
	{#if icon}
		<PhIcon name={icon} size={12} class="shrink-0" />
	{/if}
	{@render children?.()}
</span>
