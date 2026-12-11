<script lang="ts">
	import { onMount, tick } from 'svelte';

	type Placement = 'top' | 'bottom' | 'left' | 'right';

	const INITIAL_DELAY_MS = 350;
	const WARM_WINDOW_MS = 400;
	const VIEWPORT_MARGIN = 8;
	const TRIGGER_GAP = 9;
	const ARROW_EDGE_PADDING = 12;

	let text = $state<string>('');
	let visible = $state<boolean>(false);
	let instant = $state<boolean>(false);
	let x = $state<number>(0);
	let y = $state<number>(0);
	let arrowPos = $state<number>(0);
	let transformOrigin = $state<string>('50% 100%');
	let placement = $state<Placement>('top');

	let tipEl: HTMLDivElement | undefined = $state();
	let activeEl: HTMLElement | null = null;
	let showTimer: ReturnType<typeof setTimeout> | null = null;
	let lastHiddenAt = 0;
	let showSeq = 0;

	function findTipTarget(node: EventTarget | null): HTMLElement | null {
		if (!(node instanceof Element)) return null;
		const el = node.closest('[data-tip]');
		if (!(el instanceof HTMLElement)) return null;
		const val = el.getAttribute('data-tip')?.trim();
		return val ? el : null;
	}

	function getPreferredPlacement(el: HTMLElement): Placement {
		const raw = el.getAttribute('data-position')?.trim().toLowerCase();
		if (raw === 'top' || raw === 'bottom' || raw === 'left' || raw === 'right') {
			return raw;
		}
		return 'top';
	}

	function clamp(val: number, min: number, max: number): number {
		return Math.min(Math.max(val, min), max);
	}

	function measureAndPosition(el: HTMLElement) {
		if (!tipEl) return;
		const rect = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const tipWidth = tipEl.offsetWidth;
		const tipHeight = tipEl.offsetHeight;

		const triggerCenterX = rect.left + rect.width / 2;
		const triggerCenterY = rect.top + rect.height / 2;
		const maxLeft = Math.max(VIEWPORT_MARGIN, vw - VIEWPORT_MARGIN - tipWidth);
		const maxTop = Math.max(VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN - tipHeight);

		const spaceAbove = rect.top - TRIGGER_GAP - VIEWPORT_MARGIN;
		const spaceBelow = vh - rect.bottom - TRIGGER_GAP - VIEWPORT_MARGIN;
		const spaceLeft = rect.left - TRIGGER_GAP - VIEWPORT_MARGIN;
		const spaceRight = vw - rect.right - TRIGGER_GAP - VIEWPORT_MARGIN;

		const preferred = getPreferredPlacement(el);
		let nextPlacement: Placement = preferred;

		if (preferred === 'top' && spaceAbove < tipHeight && spaceBelow > spaceAbove) {
			nextPlacement = 'bottom';
		} else if (preferred === 'bottom' && spaceBelow < tipHeight && spaceAbove > spaceBelow) {
			nextPlacement = 'top';
		} else if (preferred === 'left' && spaceLeft < tipWidth && spaceRight > spaceLeft) {
			nextPlacement = 'right';
		} else if (preferred === 'right' && spaceRight < tipWidth && spaceLeft > spaceRight) {
			nextPlacement = 'left';
		}

		let nextX: number;
		let nextY: number;
		let nextArrowPos: number;
		let nextOrigin: string;

		if (nextPlacement === 'top' || nextPlacement === 'bottom') {
			nextX = clamp(triggerCenterX - tipWidth / 2, VIEWPORT_MARGIN, maxLeft);
			const rawY =
				nextPlacement === 'bottom'
					? rect.bottom + TRIGGER_GAP
					: rect.top - TRIGGER_GAP - tipHeight;
			nextY = clamp(rawY, VIEWPORT_MARGIN, maxTop);

			nextArrowPos = Math.round(
				clamp(triggerCenterX - nextX, ARROW_EDGE_PADDING, Math.max(ARROW_EDGE_PADDING, tipWidth - ARROW_EDGE_PADDING))
			);
			nextOrigin = `${nextArrowPos}px ${nextPlacement === 'top' ? '100%' : '0%'}`;
		} else {
			const rawX =
				nextPlacement === 'right'
					? rect.right + TRIGGER_GAP
					: rect.left - TRIGGER_GAP - tipWidth;
			nextX = clamp(rawX, VIEWPORT_MARGIN, maxLeft);
			nextY = clamp(triggerCenterY - tipHeight / 2, VIEWPORT_MARGIN, maxTop);

			nextArrowPos = Math.round(
				clamp(triggerCenterY - nextY, ARROW_EDGE_PADDING, Math.max(ARROW_EDGE_PADDING, tipHeight - ARROW_EDGE_PADDING))
			);
			nextOrigin = `${nextPlacement === 'left' ? '100%' : '0%'} ${nextArrowPos}px`;
		}

		placement = nextPlacement;
		x = Math.round(nextX);
		y = Math.round(nextY);
		arrowPos = nextArrowPos;
		transformOrigin = nextOrigin;
	}

	async function reveal(el: HTMLElement, isInstant: boolean) {
		const seq = ++showSeq;
		if (!document.contains(el)) return;
		const currentText = el.getAttribute('data-tip')?.trim() || '';
		if (!currentText) return;

		text = currentText;
		await tick();
		if (seq !== showSeq || activeEl !== el || !document.contains(el)) return;

		measureAndPosition(el);
		instant = isInstant;

		if (isInstant || visible) {
			visible = true;
			return;
		}

		// Commit position, placement, and transform-origin before starting the enter transition
		await tick();
		requestAnimationFrame(() => {
			if (seq !== showSeq || activeEl !== el || !document.contains(el)) return;
			visible = true;
		});
	}

	function scheduleShow(el: HTMLElement, immediate = false) {
		const val = el.getAttribute('data-tip')?.trim() || '';
		if (!val) return;
		activeEl = el;
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		const warm = visible || Date.now() - lastHiddenAt < WARM_WINDOW_MS;
		if (immediate || warm) {
			void reveal(el, warm);
			return;
		}
		showTimer = setTimeout(() => {
			showTimer = null;
			if (activeEl === el) {
				void reveal(el, false);
			}
		}, INITIAL_DELAY_MS);
	}

	function hideTip(preserveWarm = true) {
		showSeq++;
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		if (visible) {
			lastHiddenAt = preserveWarm ? Date.now() : 0;
		}
		instant = false;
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
		if (nextTarget) return;
		hideTip();
	}

	function onFocusIn(e: FocusEvent) {
		const target = findTipTarget(e.target);
		if (target && target.matches(':focus-visible')) {
			scheduleShow(target, true);
		}
	}

	function onFocusOut() {
		hideTip(false);
	}

	function onPointerDown() {
		hideTip(false);
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') hideTip(false);
	}

	onMount(() => {
		const onScrollOrResize = () => {
			if (visible || activeEl) hideTip(false);
		};
		window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
		window.addEventListener('resize', onScrollOrResize, { passive: true });
		return () => {
			window.removeEventListener('scroll', onScrollOrResize, { capture: true });
			window.removeEventListener('resize', onScrollOrResize);
		};
	});
</script>

<svelte:window
	onpointerover={onPointerOver}
	onpointerout={onPointerOut}
	onfocusin={onFocusIn}
	onfocusout={onFocusOut}
	onpointerdown={onPointerDown}
	onkeydown={onKeyDown}
/>

<div
	bind:this={tipEl}
	class="pointer-events-none fixed left-0 top-0 z-50 {text ? '' : 'invisible'}"
	style:transform="translate3d({x}px, {y}px, 0)"
	aria-hidden={!visible}
>
	<div
		class="bench-tooltip relative max-w-xs break-words text-balance rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium leading-snug text-zinc-50 shadow-md dark:bg-zinc-50 dark:text-zinc-900"
		data-state={visible ? 'open' : 'closed'}
		data-side={placement}
		data-instant={instant ? '' : undefined}
		style:transform-origin={transformOrigin}
		role="tooltip"
	>
		{text}
		<span
			class="bench-tooltip-arrow pointer-events-none absolute h-2 w-2 rounded-[1.5px] bg-zinc-900 dark:bg-zinc-50"
			style:left={placement === 'top' || placement === 'bottom' ? `${arrowPos}px` : undefined}
			style:top={placement === 'left' || placement === 'right' ? `${arrowPos}px` : undefined}
			aria-hidden="true"
		></span>
	</div>
</div>

<style>
	.bench-tooltip {
		opacity: 0;
		will-change: transform, opacity;
		transition-property: opacity, transform;
		transition-duration: 100ms;
		transition-timing-function: cubic-bezier(0.4, 0, 1, 1);
	}

	.bench-tooltip[data-side='top'] {
		transform: translate3d(0, 4px, 0) scale(0.95);
	}

	.bench-tooltip[data-side='bottom'] {
		transform: translate3d(0, -4px, 0) scale(0.95);
	}

	.bench-tooltip[data-side='left'] {
		transform: translate3d(4px, 0, 0) scale(0.95);
	}

	.bench-tooltip[data-side='right'] {
		transform: translate3d(-4px, 0, 0) scale(0.95);
	}

	.bench-tooltip[data-state='open'] {
		opacity: 1;
		transform: translate3d(0, 0, 0) scale(1);
		transition-duration: 150ms;
		transition-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
	}

	.bench-tooltip[data-instant] {
		transition-duration: 0ms;
	}

	/* Directional arrow placement */
	.bench-tooltip[data-side='top'] .bench-tooltip-arrow {
		bottom: -4px;
		transform: translateX(-50%) rotate(45deg);
	}

	.bench-tooltip[data-side='bottom'] .bench-tooltip-arrow {
		top: -4px;
		transform: translateX(-50%) rotate(45deg);
	}

	.bench-tooltip[data-side='left'] .bench-tooltip-arrow {
		right: -4px;
		transform: translateY(-50%) rotate(45deg);
	}

	.bench-tooltip[data-side='right'] .bench-tooltip-arrow {
		left: -4px;
		transform: translateY(-50%) rotate(45deg);
	}

	@media (prefers-reduced-motion: reduce) {
		.bench-tooltip {
			transform: none !important;
			transition-duration: 75ms;
		}
	}
</style>