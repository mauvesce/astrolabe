<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import PhIcon from '../PhIcon.svelte';
	import { subtleShift } from './transitions';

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
		size={size === 'sm' ? 14 : 15}
		class="pointer-events-none absolute left-2.5 text-ink-subtle"
	/>
	<input
		bind:this={inputEl}
		bind:value
		{placeholder}
		{disabled}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck={false}
		aria-label={ariaLabel}
		class="bench-input focus:border-acc-border focus:ring-2 focus:ring-acc-soft {size === 'sm'
			? '!h-8 !rounded-[8px] pl-8 pr-8 text-[12.5px]'
			: '!h-9 !rounded-[9px] pl-8 pr-8 text-[13px]'}"
		{...rest as HTMLInputAttributes}
	/>
	{#if value}
		<button
			type="button"
			in:subtleShift={{ duration: 100, y: 0, scale: 0.92 }}
			out:subtleShift={{ duration: 80, y: 0, scale: 0.92 }}
			class="absolute right-1.5 grid h-6 w-6 place-items-center rounded-[6px] border-0 bg-transparent text-ink-subtle transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink-strong active:scale-[0.96]"
			aria-label="Clear search"
			data-tip="Clear search"
			onclick={handleClear}
		>
			<PhIcon name="x" size={12} />
		</button>
	{/if}
</div>
