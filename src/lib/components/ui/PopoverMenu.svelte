<script lang="ts">
	import type { Snippet } from 'svelte';
	import { MENU_IN, MENU_OUT, subtleShift } from './transitions';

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

	function portalFixed(node: HTMLElement, enabled: boolean) {
		if (enabled && typeof document !== 'undefined') {
			document.body.appendChild(node);
		}
		return {
			destroy() {
				if (node.parentElement === document.body) {
					node.remove();
				}
			}
		};
	}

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
		if (open && e.key === 'Escape' && !e.defaultPrevented) {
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
		use:portalFixed={Boolean(position)}
		bind:this={menuEl}
		in:subtleShift={MENU_IN}
		out:subtleShift={MENU_OUT}
		class="overlay-bloom-cool z-40 rounded-[12px] p-1.5 {position
			? 'fixed'
			: `absolute top-full mt-1 ${align === 'right' ? 'right-0' : 'left-0'}`} {widthClass} {extraClass}"
		style:transform-origin={position ? 'top left' : align === 'right' ? 'top right' : 'top left'}
		style:left={position ? `${position.left}px` : undefined}
		style:top={position ? `${position.top}px` : undefined}
		style:min-width={position?.minWidth ? `${position.minWidth}px` : undefined}
		{role}
		aria-label={ariaLabel}
	>
		{@render children?.()}
	</div>
{/if}
