<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	type InputVariant = 'default' | 'title';
	type InputSize = 'xs' | 'sm' | 'md' | 'lg';

	interface Props {
		value?: string | number;
		variant?: InputVariant;
		size?: InputSize;
		mono?: boolean;
		el?: HTMLInputElement | null;
		class?: string;
		[key: string]: unknown;
	}

	let {
		value = $bindable(),
		variant = 'default',
		size = 'md',
		mono = false,
		el = $bindable(null),
		class: extraClass = '',
		...rest
	}: Props = $props();

	let baseClass = $derived(variant === 'title' ? 'bench-plain-title' : 'bench-input');

	let sizeClass = $derived.by(() => {
		if (size === 'xs') return '!h-6 !px-1.5 text-xs';
		if (size === 'sm') return '!h-7 !px-2 text-xs';
		if (size === 'lg') return '!h-9 text-sm font-semibold';
		return '';
	});

	let mergedClass = $derived(
		[baseClass, sizeClass, mono ? 'font-mono' : '', extraClass].filter(Boolean).join(' ')
	);
</script>

{#if value !== undefined}
	<input
		bind:this={el}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck={false}
		bind:value
		class={mergedClass}
		{...rest as HTMLInputAttributes}
	/>
{:else}
	<input
		bind:this={el}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck={false}
		class={mergedClass}
		{...rest as HTMLInputAttributes}
	/>
{/if}
