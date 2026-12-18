<script lang="ts">
	import PhIcon from '../PhIcon.svelte';

	export interface IconTabItem {
		id: string;
		label: string;
		icon: string;
		disabled?: boolean;
		tooltip?: string;
	}

	interface Props {
		items: IconTabItem[];
		value: string;
		fill?: boolean;
		ariaLabel?: string;
		onChange?: (id: string) => void;
		class?: string;
	}

	let {
		items,
		value = $bindable(''),
		fill = true,
		ariaLabel = 'Module switcher',
		onChange,
		class: extraClass = ''
	}: Props = $props();

	function select(id: string, disabled?: boolean) {
		if (disabled) return;
		value = id;
		onChange?.(id);
	}
</script>

<div
	role="tablist"
	aria-label={ariaLabel}
	class="{fill ? 'flex w-full' : 'inline-flex'} items-center gap-1 rounded-[10px] border border-line bg-recessed p-1 {extraClass}"
>
	{#each items as item (item.id)}
		{@const active = value === item.id}
		<button
			type="button"
			role="tab"
			aria-selected={active}
			aria-label={item.label}
			disabled={item.disabled}
			data-tip={active ? undefined : item.tooltip || item.label}
			class="icon-tab relative inline-flex h-[30px] items-center justify-center rounded-[7px] border text-[12.5px] font-medium whitespace-nowrap transition-[background-color,border-color,color,flex-grow,padding] duration-200 ease-ui active:scale-[0.98] {active
				? `${fill ? 'flex-1' : ''} border-line-seg-active bg-seg-active px-2.5 text-ink-strong`
				: 'w-[34px] flex-none border-transparent bg-transparent px-0 text-ink-muted hover:bg-hover hover:text-ink-strong'} {item.disabled
				? 'pointer-events-none opacity-45'
				: ''}"
			onclick={() => select(item.id, item.disabled)}
		>
			<PhIcon name={item.icon} {active} size={15} class="shrink-0" />
			<span class="icon-tab-label" data-active={active ? '' : undefined}>
				<span class="icon-tab-label-inner">{item.label}</span>
			</span>
		</button>
	{/each}
</div>

<style>
	.icon-tab-label {
		display: inline-grid;
		grid-template-columns: 0fr;
		opacity: 0;
		margin-left: 0;
		transition:
			grid-template-columns 200ms cubic-bezier(0.2, 0, 0, 1),
			opacity 160ms cubic-bezier(0.2, 0, 0, 1),
			margin-left 200ms cubic-bezier(0.2, 0, 0, 1);
	}

	.icon-tab-label[data-active] {
		grid-template-columns: 1fr;
		opacity: 1;
		margin-left: 6px;
	}

	.icon-tab-label-inner {
		overflow: hidden;
		min-width: 0;
	}

	@media (prefers-reduced-motion: reduce) {
		.icon-tab,
		.icon-tab-label {
			transition-duration: 0ms;
		}
	}
</style>
