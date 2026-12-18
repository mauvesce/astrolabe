<script lang="ts">
	import { PANEL_IN, PANEL_OUT, subtleShift } from './ui/transitions';

	interface Props {
		value: string;
		suggestions: string[];
		typeMap?: Record<string, string>;
		ariaLabel?: string;
		placeholder?: string;
		onChange: (val: string) => void;
	}

	let {
		value,
		suggestions,
		typeMap = {},
		ariaLabel = '',
		placeholder = '',
		onChange
	}: Props = $props();

	let open = $state<boolean>(false);
	let highlightIndex = $state<number>(0);
	let anchorEl = $state<HTMLDivElement | null>(null);
	let menuEl = $state<HTMLDivElement | null>(null);
	let lastPointer: { x: number; y: number } | null = null;
	let menuStyle = $state<{
		left: number;
		top?: number;
		bottom?: number;
		width: number;
		maxHeight: number;
	}>({ left: 0, top: 0, width: 240, maxHeight: 192 });

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	function updatePosition() {
		if (!anchorEl) return;
		const rect = anchorEl.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const margin = 8;

		const width = Math.min(Math.max(Math.round(rect.width), 200), vw - margin * 2);
		let left = rect.left;
		if (left + width > vw - margin) {
			left = rect.right - width;
		}
		left = Math.max(margin, Math.min(left, vw - width - margin));

		const spaceBelow = vh - rect.bottom - margin - 4;
		const spaceAbove = rect.top - margin - 4;
		const openUpward = spaceBelow < 168 && spaceAbove > spaceBelow;
		const maxHeight = Math.max(96, Math.min(192, openUpward ? spaceAbove : spaceBelow));

		menuStyle = {
			left,
			...(openUpward
				? { bottom: Math.max(margin, vh - rect.top + 4) }
				: { top: Math.max(margin, rect.bottom + 4) }),
			width,
			maxHeight
		};
	}

	$effect(() => {
		if (!open || filteredSuggestions.length === 0) return;
		updatePosition();
		const handleViewportChange = (e: Event) => {
			if (e.type === 'scroll' && e.target instanceof Node && menuEl?.contains(e.target)) {
				return;
			}
			updatePosition();
		};
		window.addEventListener('resize', handleViewportChange);
		window.addEventListener('scroll', handleViewportChange, true);
		return () => {
			window.removeEventListener('resize', handleViewportChange);
			window.removeEventListener('scroll', handleViewportChange, true);
		};
	});

	let activeToken = $derived.by(() => {
		const idx = value.lastIndexOf('{{');
		if (idx === -1) return null;
		const after = value.slice(idx + 2);
		if (after.includes('}}')) return null;
		return { start: idx, query: after.toLowerCase() };
	});

	let filteredSuggestions = $derived.by(() => {
		if (!activeToken) return suggestions;
		return suggestions.filter((s) => s.toLowerCase().includes(activeToken.query));
	});

	$effect(() => {
		if (highlightIndex >= filteredSuggestions.length) {
			highlightIndex = Math.max(0, filteredSuggestions.length - 1);
		}
	});

	function scrollHighlightedIntoView() {
		const el = menuEl?.querySelector<HTMLElement>(`[data-var-idx="${highlightIndex}"]`);
		el?.scrollIntoView({ block: 'nearest' });
	}

	function handleOptionPointerMove(e: PointerEvent, idx: number) {
		if (lastPointer && e.clientX === lastPointer.x && e.clientY === lastPointer.y) return;
		lastPointer = { x: e.clientX, y: e.clientY };
		if (highlightIndex !== idx) highlightIndex = idx;
	}

	function applySuggestion(path: string | undefined) {
		if (!path) return;
		const token = `{{${path}}}`;
		if (activeToken) {
			const next = value.slice(0, activeToken.start) + token;
			onChange(next);
		} else {
			onChange(value + token);
		}
		open = false;
	}

	function handleInput(e: Event) {
		const next = (e.currentTarget as HTMLInputElement).value;
		onChange(next);
		const idx = next.lastIndexOf('{{');
		if (idx !== -1 && !next.slice(idx + 2).includes('}}')) {
			open = true;
			highlightIndex = 0;
			lastPointer = null;
		} else {
			open = false;
		}
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (!open || filteredSuggestions.length === 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			highlightIndex = (highlightIndex + 1) % filteredSuggestions.length;
			requestAnimationFrame(scrollHighlightedIntoView);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			highlightIndex =
				(highlightIndex - 1 + filteredSuggestions.length) % filteredSuggestions.length;
			requestAnimationFrame(scrollHighlightedIntoView);
		} else if (e.key === 'Enter' || e.key === 'Tab') {
			e.preventDefault();
			e.stopPropagation();
			const target = filteredSuggestions[highlightIndex] ?? filteredSuggestions[0];
			applySuggestion(target);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			open = false;
		}
	}
</script>

<div bind:this={anchorEl} class="relative min-w-0">
	<input
		class="bench-input font-mono"
		aria-label={ariaLabel}
		{placeholder}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck={false}
		{value}
		oninput={handleInput}
		onkeydown={handleKeyDown}
		onblur={() => {
			setTimeout(() => {
				open = false;
			}, 140);
		}}
	/>

	{#if open && filteredSuggestions.length > 0}
		<div
			use:portal
			bind:this={menuEl}
			in:subtleShift={PANEL_IN}
			out:subtleShift={PANEL_OUT}
			class="fixed z-50 overflow-auto rounded-r2 bg-sheet p-1 shadow-pop"
			style:transform-origin={menuStyle.bottom !== undefined ? 'bottom left' : 'top left'}
			style:left="{menuStyle.left}px"
			style:top={menuStyle.top !== undefined ? `${menuStyle.top}px` : undefined}
			style:bottom={menuStyle.bottom !== undefined ? `${menuStyle.bottom}px` : undefined}
			style:width="{menuStyle.width}px"
			style:max-height="{menuStyle.maxHeight}px"
			role="listbox"
		>
			{#each filteredSuggestions as item, idx (item)}
				<button
					type="button"
					role="option"
					data-var-idx={idx}
					aria-selected={idx === highlightIndex}
					class="flex w-full items-center justify-between gap-2 rounded-r1 px-2.5 py-1.5 text-left font-mono text-xs transition-colors duration-100 ease-ui {idx === highlightIndex
						? 'bg-sel text-ink'
						: 'text-ink-muted hover:bg-hover hover:text-ink'}"
					onpointermove={(e) => handleOptionPointerMove(e, idx)}
					onmousedown={(e) => {
						e.preventDefault();
						applySuggestion(item);
					}}
				>
					<span class="min-w-0 truncate">{`{{${item}}}`}</span>
					{#if typeMap[item]}
						<span class="flex-none text-ink-muted opacity-80">{typeMap[item]}</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
</div>
