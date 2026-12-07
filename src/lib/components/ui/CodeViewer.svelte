<script lang="ts">
	import type { HighlightToken } from '$lib/utils/code-diff';

	interface Props {
		lines?: string[];
		tokenLines?: HighlightToken[][];
		wrap?: boolean;
		emptyText?: string;
		class?: string;
	}

	let {
		lines = [],
		tokenLines,
		wrap = false,
		emptyText = '',
		class: extraClass = ''
	}: Props = $props();

	let isEmpty = $derived(tokenLines ? tokenLines.length === 0 : lines.length === 0);
</script>

{#if isEmpty && emptyText}
	<div class="flex flex-1 items-center justify-center p-6 text-xs text-ink-muted {extraClass}">
		{emptyText}
	</div>
{:else}
	<div
		class="code-hljs min-h-0 flex-1 overflow-auto py-2 font-mono text-code-ui leading-relaxed {extraClass}"
	>
		<div class={wrap ? 'w-full' : 'min-w-full w-max'}>
			{#if tokenLines}
				{#each tokenLines as tokens, li (li)}
					<div class="flex px-3 hover:bg-hover">
						<span class="w-9 shrink-0 select-none pr-3 text-right text-xs tabular-nums text-ink-muted">
							{li + 1}
						</span>
						<span class="flex-1 {wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}">
							{#each tokens as tok, ti (ti)}<span class={tok.cls}>{tok.text}</span>{/each}
							{#if tokens.length === 0}&nbsp;{/if}
						</span>
					</div>
				{/each}
			{:else}
				{#each lines as line, li (li)}
					<div class="flex px-3 hover:bg-hover">
						<span class="w-9 shrink-0 select-none pr-3 text-right text-xs tabular-nums text-ink-muted">
							{li + 1}
						</span>
						<span class="flex-1 {wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}">
							{line || ' '}
						</span>
					</div>
				{/each}
			{/if}
		</div>
	</div>
{/if}
