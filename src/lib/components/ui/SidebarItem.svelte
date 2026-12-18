<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		active?: boolean;
		disabled?: boolean;
		class?: string;
		onclick?: (e: MouseEvent) => void;
		leading?: Snippet;
		trailing?: Snippet;
		children?: Snippet;
	}

	let {
		active = false,
		disabled = false,
		class: extraClass = '',
		onclick,
		leading,
		trailing,
		children
	}: Props = $props();
</script>

<div
	class="row-reveal flex min-h-[34px] w-full items-center gap-2 rounded-[8px] px-2.5 py-1 transition-colors duration-100 ease-ui {active
		? 'bg-sel font-medium text-ink-strong'
		: 'bg-transparent text-ink-muted hover:bg-hover hover:text-ink-strong'} {disabled
		? 'pointer-events-none opacity-45'
		: ''} {extraClass}"
>
	<button
		type="button"
		{disabled}
		class="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-[13px] text-inherit focus-visible:outline-none"
		{onclick}
	>
		{#if leading}
			{@render leading()}
		{/if}
		<div class="min-w-0 flex-1">
			{@render children?.()}
		</div>
	</button>

	{#if trailing}
		<span class="flex shrink-0 items-center gap-0.5">
			{@render trailing()}
		</span>
	{/if}
</div>
