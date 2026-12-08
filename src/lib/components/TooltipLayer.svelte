<script lang="ts">
	import { subtleShift } from './ui/transitions';

	let text = $state<string>('');
	let visible = $state<boolean>(false);
	let left = $state<number>(0);
	let top = $state<number>(0);
	let placement = $state<'top' | 'bottom'>('top');

	let activeEl: HTMLElement | null = null;
	let showTimer: ReturnType<typeof setTimeout> | null = null;
	let lastHiddenAt = 0;

	function findTipTarget(node: EventTarget | null): HTMLElement | null {
		if (!(node instanceof Element)) return null;
		const el = node.closest('[data-tip]');
		if (!(el instanceof HTMLElement)) return null;
		const val = el.getAttribute('data-tip')?.trim();
		return val ? el : null;
	}

	function positionFor(el: HTMLElement, tipText: string) {
		const rect = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const estWidth = Math.min(280, Math.max(80, tipText.length * 6.5 + 18));
		const margin = 8;

		let nextLeft = rect.left + rect.width / 2;
		const half = estWidth / 2;
		if (nextLeft - half < margin) nextLeft = margin + half;
		if (nextLeft + half > vw - margin) nextLeft = vw - margin - half;

		const preferBottom = rect.top < 44 || rect.bottom + 36 < vh && rect.top < 52;
		if (preferBottom) {
			placement = 'bottom';
			top = rect.bottom + 7;
		} else {
			placement = 'top';
			top = rect.top - 7;
		}
		left = nextLeft;
	}

	function scheduleShow(el: HTMLElement, immediate = false) {
		const val = el.getAttribute('data-tip')?.trim() || '';
		if (!val) return;
		activeEl = el;
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		const warm = Date.now() - lastHiddenAt < 350;
		const delay = immediate || warm ? 30 : 220;
		showTimer = setTimeout(() => {
			if (!activeEl || !document.contains(activeEl)) return;
			const currentText = activeEl.getAttribute('data-tip')?.trim() || '';
			if (!currentText) return;
			text = currentText;
			positionFor(activeEl, currentText);
			visible = true;
		}, delay);
	}

	function hideTip() {
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		if (visible) {
			lastHiddenAt = Date.now();
		}
		visible = false;
		activeEl = null;
	}

	function onPointerOver(e: PointerEvent) {
		if (e.pointerType === 'touch') return;
		const target = findTipTarget(e.target);
		if (!target) {
			if (activeEl) hideTip();
			return;
		}
		if (target !== activeEl) {
			scheduleShow(target);
		}
	}

	function onPointerOut(e: PointerEvent) {
		if (!activeEl) return;
		const nextTarget = findTipTarget(e.relatedTarget);
		if (nextTarget === activeEl) return;
		hideTip();
	}

	function onFocusIn(e: FocusEvent) {
		const target = findTipTarget(e.target);
		if (target && target.matches(':focus-visible')) {
			scheduleShow(target, true);
		}
	}

	function onFocusOut() {
		hideTip();
	}

	function onPointerDown() {
		hideTip();
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') hideTip();
	}
</script>

<svelte:window
	onpointerover={onPointerOver}
	onpointerout={onPointerOut}
	onfocusin={onFocusIn}
	onfocusout={onFocusOut}
	onpointerdown={onPointerDown}
	onkeydown={onKeyDown}
	onscroll={hideTip}
/>

{#if visible && text}
	<div
		in:subtleShift={{ duration: 110, y: placement === 'top' ? 3 : -3 }}
		out:subtleShift={{ duration: 80, y: placement === 'top' ? 2 : -2 }}
		class="bench-tooltip pointer-events-none fixed z-50 max-w-xs -translate-x-1/2 break-words text-pretty rounded-r1 px-2 py-1 text-xs font-medium leading-snug shadow-pop {placement === 'top'
			? '-translate-y-full'
			: ''}"
		style:left="{left}px"
		style:top="{top}px"
		role="tooltip"
	>
		{text}
	</div>
{/if}
