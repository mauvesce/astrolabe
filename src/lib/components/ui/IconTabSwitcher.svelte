<script module lang="ts">
	// Remember the last active tab per switcher group so cross-view mounts still animate from the previous tab.
	const lastActiveByGroup = new Map<string, string>();
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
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

	const PAD = 4; // p-1
	const GAP = 4; // gap-1
	const INACTIVE_W = 34; // w-[34px]

	const initialPrev = untrack(() => {
		const prev = lastActiveByGroup.get(ariaLabel);
		return prev && prev !== value && items.some((it) => it.id === prev) ? prev : null;
	});

	let displayValue = $state<string>(initialPrev ?? untrack(() => value));
	let listEl = $state<HTMLDivElement | null>(null);
	let containerWidth = $state<number>(0);
	let pillAnimated = $state<boolean>(false);

	let activeIndex = $derived(Math.max(0, items.findIndex((it) => it.id === displayValue)));

	// Exact final geometry for fill mode — immune to mid-transition getBoundingClientRect() lag
	let pillLeft = $derived(PAD + activeIndex * (INACTIVE_W + GAP));
	let pillWidth = $derived(
		Math.max(
			INACTIVE_W,
			containerWidth - PAD * 2 - Math.max(0, items.length - 1) * (INACTIVE_W + GAP)
		)
	);
	let showSlidingPill = $derived(fill && containerWidth > 0);

	function select(id: string, disabled?: boolean) {
		if (disabled) return;
		lastActiveByGroup.set(ariaLabel, value);
		value = id;
		onChange?.(id);
	}

	onMount(() => {
		if (listEl) {
			containerWidth = listEl.clientWidth;
		}
		const ro = new ResizeObserver((entries) => {
			for (const entry of entries) {
				containerWidth = entry.contentRect.width + PAD * 2;
			}
		});
		if (listEl) ro.observe(listEl);

		const reduced =
			typeof window !== 'undefined' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;

		let raf1 = 0;
		let raf2 = 0;
		if (initialPrev && !reduced) {
			// Render initial frame at previous tab without transition, then animate to target on next frame
			raf1 = requestAnimationFrame(() => {
				pillAnimated = true;
				raf2 = requestAnimationFrame(() => {
					displayValue = value;
					lastActiveByGroup.set(ariaLabel, value);
				});
			});
		} else {
			displayValue = value;
			lastActiveByGroup.set(ariaLabel, value);
			raf1 = requestAnimationFrame(() => {
				pillAnimated = true;
			});
		}

		return () => {
			cancelAnimationFrame(raf1);
			cancelAnimationFrame(raf2);
			ro.disconnect();
		};
	});

	$effect(() => {
		const next = value;
		if (!pillAnimated && initialPrev) return;
		if (displayValue !== next) {
			displayValue = next;
			lastActiveByGroup.set(ariaLabel, next);
		}
	});
</script>

<div
	bind:this={listEl}
	role="tablist"
	aria-label={ariaLabel}
	class="relative {fill ? 'flex w-full' : 'inline-flex'} items-center gap-1 rounded-[10px] border border-line bg-recessed p-1 {extraClass}"
>
	{#if showSlidingPill}
		<span
			aria-hidden="true"
			class="icon-tab-pill pointer-events-none absolute bottom-1 left-0 top-1 rounded-[7px] border border-line-seg-active bg-seg-active"
			data-animated={pillAnimated ? '' : undefined}
			style:transform="translateX({pillLeft}px)"
			style:width="{pillWidth}px"
		></span>
	{/if}

	{#each items as item (item.id)}
		{@const active = displayValue === item.id}
		<button
			type="button"
			role="tab"
			data-tab-id={item.id}
			aria-selected={value === item.id}
			aria-label={item.label}
			disabled={item.disabled}
			data-tip={active ? undefined : item.tooltip || item.label}
			class="icon-tab relative z-[1] inline-flex h-[30px] items-center justify-center overflow-hidden rounded-[7px] border border-transparent text-[12.5px] font-medium whitespace-nowrap active:scale-[0.98] {active
				? `${fill ? 'flex-1' : ''} px-2.5 text-ink-strong ${!showSlidingPill ? 'border-line-seg-active bg-seg-active' : 'bg-transparent'}`
				: 'w-[34px] flex-none bg-transparent px-0 text-ink-muted hover:bg-hover hover:text-ink-strong'} {item.disabled
				? 'pointer-events-none opacity-45'
				: ''}"
			data-animated={pillAnimated ? '' : undefined}
			onclick={() => select(item.id, item.disabled)}
		>
			<PhIcon name={item.icon} {active} size={15} class="shrink-0" />
			<span
				class="icon-tab-label"
				data-active={active ? '' : undefined}
				data-animated={pillAnimated ? '' : undefined}
			>
				<span class="icon-tab-label-inner">{item.label}</span>
			</span>
		</button>
	{/each}
</div>

<style>
	.icon-tab-pill {
		will-change: transform, width;
	}

	.icon-tab-pill[data-animated] {
		transition:
			transform 200ms cubic-bezier(0.23, 1, 0.32, 1),
			width 200ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.icon-tab[data-animated] {
		transition:
			color 160ms cubic-bezier(0.23, 1, 0.32, 1),
			flex-grow 200ms cubic-bezier(0.23, 1, 0.32, 1),
			width 200ms cubic-bezier(0.23, 1, 0.32, 1),
			padding 200ms cubic-bezier(0.23, 1, 0.32, 1),
			transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
	}

	.icon-tab-label {
		display: inline-grid;
		grid-template-columns: 0fr;
		opacity: 0;
		margin-left: 0;
	}

	.icon-tab-label[data-animated] {
		transition:
			grid-template-columns 200ms cubic-bezier(0.23, 1, 0.32, 1),
			opacity 160ms cubic-bezier(0.23, 1, 0.32, 1),
			margin-left 200ms cubic-bezier(0.23, 1, 0.32, 1);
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
		.icon-tab[data-animated],
		.icon-tab-pill[data-animated],
		.icon-tab-label[data-animated] {
			transition-duration: 0ms;
		}
	}
</style>
