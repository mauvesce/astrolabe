<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';

	type TextareaVariant = 'default' | 'bare';

	interface Props {
		value?: string;
		variant?: TextareaVariant;
		el?: HTMLTextAreaElement | null;
		class?: string;
		[key: string]: unknown;
	}

	let {
		value = $bindable(),
		variant = 'default',
		el = $bindable(null),
		class: extraClass = '',
		...rest
	}: Props = $props();

	let baseClass = $derived(
		variant === 'bare'
			? 'min-h-24 w-full resize-none border-0 bg-transparent px-4 py-3 font-mono text-code-ui leading-relaxed text-ink placeholder:text-ink-muted focus:outline-none'
			: 'bench-textarea'
	);

	let mergedClass = $derived([baseClass, extraClass].filter(Boolean).join(' '));
</script>

{#if value !== undefined}
	<textarea
		bind:this={el}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck={false}
		bind:value
		class={mergedClass}
		{...rest as HTMLTextareaAttributes}
	></textarea>
{:else}
	<textarea
		bind:this={el}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck={false}
		class={mergedClass}
		{...rest as HTMLTextareaAttributes}
	></textarea>
{/if}
