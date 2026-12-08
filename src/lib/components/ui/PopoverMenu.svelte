<script lang="ts">
	import type { Snippet } from 'svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './transitions';

	interface FixedPosition {
		top: number;
		left: number;
		minWidth?: number;
	}

	interface Props {
		open: boolean;
		align?: 'left' | 'right';
		widthClass?: string;
		position?: FixedPosition;
		role?: 'menu' | 'listbox';
		ariaLabel?: string;
		triggerAttr?: string;
		class?: string;
		children?: Snippet;
	}

	let {
		open = $bindable(false),
		align = 'left',
		widthClass = 'min-w-44',
		position,
		role = 'menu',
		ariaLabel,
		triggerAttr,
		class: extraClass = '',
		children
	}: Props = $props();

	let menuEl = $state<HTMLDivElement | null>(null);

	function handleWindowPointerDown(e: PointerEvent) {
		if (!open || !menuEl) return;
		const target = e.target;
		if (!(target instanceof Node)) {
			open = false;
			return;
		}
		if (menuEl.contains(target)) return;
		if (triggerAttr && target instanceof Element && target.closest(`[${triggerAttr}]`)) return;
		if (!position && menuEl.parentElement?.contains(target)) return;
		open = false;
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			open = false;
		}
	}
</script>

<svelte:window
	onpointerdown={handleWindowPointerDown}
	onkeydown={handleWindowKeydown}
	onresize={() => {
		if (position) open = false;
	}}
/>

{#if open}
	<div
		bind:this={menuEl}
		in:subtleShift={PANEL_IN}
		out:subtleShift={PANEL_OUT}
		class="z-40 rounded-r2 bg-sheet p-1 shadow-pop {position
			? 'fixed'
			: `absolute top-full mt-1 ${align === 'right' ? 'right-0' : 'left-0'}`} {widthClass} {extraClass}"
		style:left={position ? `${position.left}px` : undefined}
		style:top={position ? `${position.top}px` : undefined}
		style:min-width={position?.minWidth ? `${position.minWidth}px` : undefined}
		{role}
		aria-label={ariaLabel}
	>
		{@render children?.()}
	</div>
{/if}
