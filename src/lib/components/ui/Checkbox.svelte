<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	interface Props {
		checked?: boolean;
		indeterminate?: boolean;
		label?: string;
		ariaLabel?: string;
		tooltip?: string;
		disabled?: boolean;
		class?: string;
		inputClass?: string;
		onChange?: (checked: boolean) => void;
		children?: Snippet;
		[key: string]: unknown;
	}

	let {
		checked = $bindable(false),
		indeterminate = false,
		label,
		ariaLabel,
		tooltip,
		disabled = false,
		class: extraClass = '',
		inputClass = '',
		onChange,
		children,
		...rest
	}: Props = $props();

	function handleChange(e: Event) {
		const next = (e.currentTarget as HTMLInputElement).checked;
		checked = next;
		onChange?.(next);
	}
</script>

{#if label || children}
	<label
		class="relative inline-flex cursor-pointer items-center gap-1.5 select-none after:absolute after:-inset-y-1.5 after:-inset-x-1 {disabled
			? 'pointer-events-none opacity-45'
			: ''} {extraClass}"
		data-tip={tooltip}
	>
		<input
			type="checkbox"
			bind:checked
			{indeterminate}
			{disabled}
			aria-label={ariaLabel}
			class="h-3.5 w-3.5 shrink-0 cursor-pointer accent-acc transition-transform duration-150 ease-ui active:scale-[0.96] {inputClass}"
			onchange={handleChange}
			{...rest as HTMLInputAttributes}
		/>
		{#if children}
			{@render children()}
		{:else if label}
			<span>{label}</span>
		{/if}
	</label>
{:else}
	<label
		class="relative inline-flex shrink-0 cursor-pointer items-center justify-center after:absolute after:-inset-2 {disabled
			? 'pointer-events-none opacity-45'
			: ''} {extraClass}"
		data-tip={tooltip}
	>
		<input
			type="checkbox"
			bind:checked
			{indeterminate}
			{disabled}
			aria-label={ariaLabel}
			class="h-3.5 w-3.5 shrink-0 cursor-pointer accent-acc transition-transform duration-150 ease-ui active:scale-[0.96] {inputClass}"
			onchange={handleChange}
			{...rest as HTMLInputAttributes}
		/>
	</label>
{/if}
