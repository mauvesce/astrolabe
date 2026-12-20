<script lang="ts">
	interface Props {
		checked?: boolean;
		disabled?: boolean;
		label?: string;
		ariaLabel?: string;
		onChange?: (checked: boolean) => void;
		class?: string;
	}

	let {
		checked = $bindable(false),
		disabled = false,
		label,
		ariaLabel,
		onChange,
		class: extraClass = ''
	}: Props = $props();

	function toggle() {
		if (disabled) return;
		checked = !checked;
		onChange?.(checked);
	}
</script>

<button
	type="button"
	role="switch"
	aria-checked={checked}
	aria-label={ariaLabel || label}
	{disabled}
	class="inline-flex min-h-8 items-center gap-2.5 border-0 bg-transparent p-0 text-left text-[13px] text-ink transition-opacity disabled:pointer-events-none disabled:opacity-45 {extraClass}"
	onclick={toggle}
>
	<span
		class="relative inline-flex h-[22px] w-[40px] shrink-0 items-center rounded-full border transition-colors duration-150 ease-ui {checked
			? 'border-transparent bg-acc'
			: 'border-line bg-tab-active'}"
	>
		<span
			class="block h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ease-ui {checked
				? 'translate-x-[20px] bg-acc-ink'
				: 'translate-x-[2px] bg-ink-strong'}"
		></span>
	</span>
	{#if label}
		<span class="select-none">{label}</span>
	{/if}
</button>
