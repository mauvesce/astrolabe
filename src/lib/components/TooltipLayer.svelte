<script lang="ts">
	import { onMount, tick } from 'svelte';

	const INITIAL_DELAY_MS = 350;
	const WARM_WINDOW_MS = 400;
	const VIEWPORT_MARGIN = 8;
	const TRIGGER_GAP = 7;

	let text = $state<string>('');
	let visible = $state<boolean>(false);
	let instant = $state<boolean>(false);
	let x = $state<number>(0);
	let y = $state<number>(0);
	let originX = $state<number>(0);
	let placement = $state<'top' | 'bottom'>('top');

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

	function measureAndPosition(el: HTMLElement) {
		if (!tipEl) return;
		const rect = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const tipWidth = tipEl.offsetWidth;
		const tipHeight = tipEl.offsetHeight;

		const triggerCenterX = rect.left + rect.width / 2;
		const maxLeft = Math.max(VIEWPORT_MARGIN, vw - VIEWPORT_MARGIN - tipWidth);
		const nextX = Math.min(Math.max(triggerCenterX - tipWidth / 2, VIEWPORT_MARGIN), maxLeft);

		const spaceAbove = rect.top - TRIGGER_GAP - VIEWPORT_MARGIN;
		const spaceBelow = vh - rect.bottom - TRIGGER_GAP - VIEWPORT_MARGIN;
		const preferBottom = spaceAbove < tipHeight && spaceBelow >= spaceAbove;

		const nextPlacement: 'top' | 'bottom' = preferBottom ? 'bottom' : 'top';
		const rawY = preferBottom ? rect.bottom + TRIGGER_GAP : rect.top - TRIGGER_GAP - tipHeight;
		const maxTop = Math.max(VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN - tipHeight);
		const nextY = Math.min(Math.max(rawY, VIEWPORT_MARGIN), maxTop);

		const nextOriginX = Math.min(
			Math.max(triggerCenterX - nextX, 8),
			Math.max(8, tipWidth - 8)
		);

		placement = nextPlacement;
		x = Math.round(nextX);
		y = Math.round(nextY);
		originX = Math.round(nextOriginX);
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
		// Moving directly to another tooltip target: let onPointerOver swap instantaneously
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
		class="bench-tooltip max-w-xs break-words text-pretty rounded-r1 px-2 py-1 text-xs font-medium leading-snug"
		data-state={visible ? 'open' : 'closed'}
		data-side={placement}
		data-instant={instant ? '' : undefined}
		style:transform-origin="{originX}px {placement === 'top' ? '100%' : '0%'}"
		role="tooltip"
	>
		{text}
	</div>
</div>
