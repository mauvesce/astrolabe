<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import PhIcon from '../PhIcon.svelte';

	type SearchSize = 'sm' | 'md';

	interface Props {
		value?: string;
		size?: SearchSize;
		placeholder?: string;
		ariaLabel?: string;
		disabled?: boolean;
		inputEl?: HTMLInputElement | null;
		onClear?: () => void;
		class?: string;
		[key: string]: unknown;
	}

	let {
		value = $bindable(''),
		size = 'sm',
		placeholder = 'Search…',
		ariaLabel = 'Search',
		disabled = false,
		inputEl = $bindable(null),
		onClear,
		class: extraClass = '',
		...rest
	}: Props = $props();

	function handleClear() {
		value = '';
		onClear?.();
		inputEl?.focus();
	}
</script>

<div class="relative flex items-center {extraClass}">
	<PhIcon
		name="magnifying-glass"
		size={size === 'sm' ? 13 : 15}
		class="pointer-events-none absolute left-2.5 text-ink-muted"
	/>
	<input
		bind:this={inputEl}
		bind:value
		{placeholder}
		{disabled}
		aria-label={ariaLabel}
		class="bench-input {size === 'sm' ? 'h-7 pl-7 pr-6 text-xs' : 'pl-8 pr-8'}"
		{...rest as HTMLInputAttributes}
	/>
	{#if value}
		<button
			type="button"
			class="absolute grid place-items-center rounded text-ink-muted hover:bg-hover hover:text-ink {size === 'sm'
				? 'right-1 h-5 w-5'
				: 'right-1.5 top-1 h-6 w-6'}"
			aria-label="Clear search"
			data-tip="Clear search"
			onclick={handleClear}
		>
			<PhIcon name="x" size={size === 'sm' ? 11 : 13} />
		</button>
	{/if}
</div>
