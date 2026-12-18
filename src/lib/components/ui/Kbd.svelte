<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		class?: string;
		children?: Snippet;
	}

	let { class: extraClass = '', children }: Props = $props();
</script>

<kbd
	class="inline-flex h-5 shrink-0 items-center justify-center rounded-[5px] border border-line bg-hover px-1.5 font-mono text-[10.5px] font-normal leading-none text-ink-muted {extraClass}"
>
	{@render children?.()}
</kbd>
