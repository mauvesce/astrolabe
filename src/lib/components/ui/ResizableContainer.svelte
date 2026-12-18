<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	export type ResizeDirection = 'horizontal' | 'vertical';
	export type ResizeEdge = 'start' | 'end';
	export type ResizeHandleVariant = 'line' | 'gutter';
	export type ResizeBreakpoint = 'always' | 'md' | 'lg';

	interface Props {
		direction?: ResizeDirection;
		edge?: ResizeEdge;
		size?: number | null;
		defaultSize?: number;
		defaultSizeClass?: string;
		minSize?: number;
		maxSize?: number;
		maxRatio?: number;
		step?: number;
		disabled?: boolean;
		disabledClass?: string;
		responsive?: ResizeBreakpoint;
		handleVariant?: ResizeHandleVariant;
		handleLabel?: string;
		storageKey?: string;
		onSizeCommit?: (size: number | null) => void;
		class?: string;
		children?: Snippet;
	}

	let {
		direction = 'horizontal',
		edge = 'end',
		size = $bindable<number | null>(null),
		defaultSize,
		defaultSizeClass = '',
		minSize = 120,
		maxSize,
		maxRatio = 0.75,
		step = 24,
		disabled = false,
		disabledClass = '',
		responsive = 'always',
		handleVariant = 'line',
		handleLabel = 'Resize panel',
		storageKey,
		onSizeCommit,
		class: extraClass = '',
		children
	}: Props = $props();

	let paneEl = $state<HTMLDivElement | null>(null);
	let resizing = $state<boolean>(false);
	let activePointerId: number | null = null;
	let startCoord = 0;
	let startSize = 0;

	let isHorizontal = $derived(direction === 'horizontal');

	function getParentExtent(): number {
		const parent = paneEl?.parentElement;
		if (!parent) return 0;
		return isHorizontal ? parent.clientWidth : parent.clientHeight;
	}

	function getMaxSize(): number {
		const parentExtent = getParentExtent();
		const ratioMax =
			parentExtent > 0 ? Math.floor(parentExtent * maxRatio) : (maxSize ?? 600);
		const upper = maxSize !== undefined ? Math.min(maxSize, ratioMax) : ratioMax;
		return Math.max(minSize, upper);
	}

	function clampSize(value: number): number {
		return Math.max(minSize, Math.min(Math.round(value), getMaxSize()));
	}

	function persistSize(value: number | null) {
		if (!storageKey || typeof window === 'undefined') return;
		try {
			if (value === null) {
				window.localStorage.removeItem(storageKey);
			} else {
				window.localStorage.setItem(storageKey, String(value));
			}
		} catch {
			// ignore storage quota/privacy errors
		}
	}

	function commitSize(value: number | null) {
		persistSize(value);
		onSizeCommit?.(value);
	}

	onMount(() => {
		if (!storageKey || size !== null || typeof window === 'undefined') return;
		try {
			const raw = window.localStorage.getItem(storageKey);
			if (raw !== null) {
				const parsed = Number.parseFloat(raw);
				if (Number.isFinite(parsed) && parsed >= minSize) {
					size = clampSize(parsed);
				}
			}
		} catch {
			// ignore storage errors
		}
	});

	function startResize(e: PointerEvent) {
		if (disabled || e.button !== 0 || resizing || !paneEl) return;
		e.preventDefault();
		const target = e.currentTarget as HTMLElement;
		target.setPointerCapture(e.pointerId);
		activePointerId = e.pointerId;
		startCoord = isHorizontal ? e.clientX : e.clientY;
		const rect = paneEl.getBoundingClientRect();
		startSize = isHorizontal ? rect.width : rect.height;
		resizing = true;
		document.body.style.userSelect = 'none';
		document.body.style.cursor = isHorizontal ? 'col-resize' : 'row-resize';
	}

	function moveResize(e: PointerEvent) {
		if (!resizing || e.pointerId !== activePointerId) return;
		const currentCoord = isHorizontal ? e.clientX : e.clientY;
		const rawDelta = currentCoord - startCoord;
		const delta = edge === 'start' ? -rawDelta : rawDelta;
		size = clampSize(startSize + delta);
	}

	function endResize(e: PointerEvent) {
		if (!resizing || e.pointerId !== activePointerId) return;
		const target = e.currentTarget as HTMLElement;
		if (target.hasPointerCapture(e.pointerId)) {
			target.releasePointerCapture(e.pointerId);
		}
		activePointerId = null;
		resizing = false;
		document.body.style.userSelect = '';
		document.body.style.cursor = '';
		commitSize(size);
	}

	function resetSize() {
		if (disabled) return;
		size = null;
		commitSize(null);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (disabled || !paneEl) return;
		const rect = paneEl.getBoundingClientRect();
		const current = size ?? (isHorizontal ? rect.width : rect.height);
		const incKey = isHorizontal
			? edge === 'start'
				? 'ArrowLeft'
				: 'ArrowRight'
			: edge === 'start'
				? 'ArrowUp'
				: 'ArrowDown';
		const decKey = isHorizontal
			? edge === 'start'
				? 'ArrowRight'
				: 'ArrowLeft'
			: edge === 'start'
				? 'ArrowDown'
				: 'ArrowUp';

		if (e.key === incKey) {
			e.preventDefault();
			size = clampSize(current + step);
			commitSize(size);
		} else if (e.key === decKey) {
			e.preventDefault();
			size = clampSize(current - step);
			commitSize(size);
		} else if (e.key === 'Home') {
			e.preventDefault();
			size = minSize;
			commitSize(size);
		} else if (e.key === 'End') {
			e.preventDefault();
			size = getMaxSize();
			commitSize(size);
		}
	}

	$effect(() => {
		const parent = paneEl?.parentElement;
		if (!parent || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => {
			if (!disabled && size !== null) {
				const clamped = clampSize(size);
				if (clamped !== size) size = clamped;
			}
		});
		observer.observe(parent);
		return () => {
			observer.disconnect();
			if (resizing) {
				document.body.style.userSelect = '';
				document.body.style.cursor = '';
			}
		};
	});

	let effectivePx = $derived(size ?? defaultSize ?? null);

	let paneSizeClass = $derived.by(() => {
		if (disabled) {
			return disabledClass;
		}
		if (responsive === 'lg') {
			if (effectivePx !== null) {
				return isHorizontal
					? 'lg:flex-none lg:w-[var(--resizable-size)]'
					: 'lg:flex-none lg:h-[var(--resizable-size)]';
			}
			return `lg:flex-none ${defaultSizeClass}`;
		}
		if (responsive === 'md') {
			if (effectivePx !== null) {
				return isHorizontal
					? 'md:flex-none md:w-[var(--resizable-size)]'
					: 'md:flex-none md:h-[var(--resizable-size)]';
			}
			return `md:flex-none ${defaultSizeClass}`;
		}
		return `flex-none ${effectivePx === null ? defaultSizeClass : ''}`;
	});

	let responsiveVisibilityClass = $derived(
		responsive === 'lg' ? 'hidden lg:block' : responsive === 'md' ? 'hidden md:block' : ''
	);

	let handleBaseClass = $derived.by(() => {
		if (handleVariant === 'gutter') {
			return isHorizontal
				? 'w-2.5 cursor-col-resize after:absolute after:-inset-x-1 after:inset-y-0 after:content-[\'\']'
				: 'h-2.5 cursor-row-resize after:absolute after:-inset-y-1 after:inset-x-0 after:content-[\'\']';
		}
		return isHorizontal
			? 'w-px bg-line cursor-col-resize after:absolute after:-inset-x-1.5 after:inset-y-0 after:content-[\'\']'
			: 'h-px bg-line cursor-row-resize after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[\'\']';
	});

	let accentRailClass = $derived.by(() => {
		const pos = isHorizontal
			? handleVariant === 'gutter'
				? 'inset-y-3 left-1/2 w-[2px] -translate-x-1/2 rounded-full'
				: 'inset-y-0 left-1/2 w-[2px] -translate-x-1/2'
			: handleVariant === 'gutter'
				? 'inset-x-3 top-1/2 h-[2px] -translate-y-1/2 rounded-full'
				: 'inset-x-0 top-1/2 h-[2px] -translate-y-1/2';
		const vis = resizing
			? 'opacity-100'
			: 'opacity-0 group-hover:opacity-75 group-focus-visible:opacity-90';
		return `pointer-events-none absolute ${pos} bg-acc transition-opacity duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${vis}`;
	});

	let gripPillClass = $derived.by(() => {
		const shape = isHorizontal ? 'h-7 w-[3px]' : 'h-[3px] w-7';
		const active = isHorizontal
			? resizing
				? 'scale-y-150 bg-acc'
				: 'bg-ink-muted/30 group-hover:scale-y-125 group-hover:bg-acc group-focus-visible:scale-y-125 group-focus-visible:bg-acc'
			: resizing
				? 'scale-x-150 bg-acc'
				: 'bg-ink-muted/30 group-hover:scale-x-125 group-hover:bg-acc group-focus-visible:scale-x-125 group-focus-visible:bg-acc';
		return `pointer-events-none absolute left-1/2 top-1/2 ${shape} -translate-x-1/2 -translate-y-1/2 rounded-full transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${active}`;
	});
</script>

{#snippet resizeHandle()}
	{#if disabled}
		{#if handleVariant === 'gutter'}
			<div
				class="{responsiveVisibilityClass} {isHorizontal ? 'w-2.5' : 'h-2.5'} flex-none"
				aria-hidden="true"
			></div>
		{/if}
	{:else}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			role="separator"
			aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
			aria-label={handleLabel}
			aria-valuemin={minSize}
			aria-valuenow={effectivePx ?? undefined}
			tabindex="0"
			data-tip={resizing ? undefined : 'Drag to resize · Double-click to reset'}
			class="group relative z-10 flex-none select-none focus-visible:outline-none {responsiveVisibilityClass} {handleBaseClass}"
			onpointerdown={startResize}
			onpointermove={moveResize}
			onpointerup={endResize}
			onpointercancel={endResize}
			ondblclick={resetSize}
			onkeydown={handleKeydown}
		>
			<span class={accentRailClass}></span>
			<span class={gripPillClass}></span>
		</div>
	{/if}
{/snippet}

{#if edge === 'start'}
	{@render resizeHandle()}
{/if}

<div
	bind:this={paneEl}
	class="{paneSizeClass} {!resizing
		? isHorizontal
			? 'transition-[width] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
			: 'transition-[height] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
		: ''} {extraClass}"
	style:width={!disabled && responsive === 'always' && isHorizontal && effectivePx !== null
		? `${effectivePx}px`
		: undefined}
	style:height={!disabled && responsive === 'always' && !isHorizontal && effectivePx !== null
		? `${effectivePx}px`
		: undefined}
	style:--resizable-size={!disabled && responsive !== 'always' && effectivePx !== null
		? `${effectivePx}px`
		: undefined}
>
	{@render children?.()}
</div>

{#if edge === 'end'}
	{@render resizeHandle()}
{/if}
