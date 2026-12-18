<script lang="ts">
	import { tick } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Kbd from './Kbd.svelte';
	import Modal from './Modal.svelte';
	import SearchInput from './SearchInput.svelte';

	export interface CommandPaletteItem {
		id: string;
		label: string;
		pathSegments: string[]; // e.g. [connectionName, databaseName, objectName] for dot-notation matching
		category: string;
		icon?: string;
		meta?: string;
		shortcut?: string;
		keywords?: string;
		isCommand?: boolean;
	}

	interface Props {
		open: boolean;
		items: CommandPaletteItem[];
		placeholder?: string;
		emptyText?: string;
		hintText?: string;
		ariaLabel?: string;
		onSelect?: (item: CommandPaletteItem) => void;
		onClose?: () => void;
	}

	let {
		open = $bindable(false),
		items,
		placeholder = 'Search actions, tables, endpoints, workspaces…',
		emptyText = 'No matches.',
		hintText = '> actions · conn.db.table',
		ariaLabel = 'Command palette',
		onSelect,
		onClose
	}: Props = $props();

	let query = $state<string>('');
	let activeIdx = $state<number>(0);
	let inputEl = $state<HTMLInputElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);
	let lastPointer: { x: number; y: number } | null = null;

	function handleItemPointerMove(e: PointerEvent, idx: number) {
		if (lastPointer && e.clientX === lastPointer.x && e.clientY === lastPointer.y) {
			return;
		}
		lastPointer = { x: e.clientX, y: e.clientY };
		if (activeIdx !== idx) {
			activeIdx = idx;
		}
	}

	function scoreSubstringMatch(haystack: string, needle: string): number {
		if (!needle) return 1;
		const h = haystack.toLowerCase();
		const n = needle.toLowerCase();
		if (h === n) return 120;
		if (h.startsWith(n)) return 95;
		const idx = h.indexOf(n);
		if (idx < 0) return -1;
		const prevChar = h[idx - 1];
		const atBoundary = prevChar === '_' || prevChar === '-' || prevChar === '.' || prevChar === ' ';
		return (atBoundary ? 80 : 65) - Math.min(15, idx);
	}

	function scoreItem(item: CommandPaletteItem, rawQuery: string): number {
		let q = rawQuery.trim().toLowerCase();
		const commandsOnly = q.startsWith('>');
		if (commandsOnly) {
			if (!item.isCommand) return -1;
			q = q.slice(1).trim();
		}
		if (!q) return 1;

		const segments = item.pathSegments.map((s) => s.toLowerCase());
		const label = item.label.toLowerCase();
		const category = item.category.toLowerCase();
		const keywords = (item.keywords ?? '').toLowerCase();

		// Dot or slash notation: match parts in segment order using exact substrings
		if (!commandsOnly && (q.includes('.') || q.includes('/'))) {
			const qParts = q.split(/[./]+/).filter(Boolean);
			if (qParts.length === 0) return 1;

			let segIdx = 0;
			let totalScore = 0;
			for (let qi = 0; qi < qParts.length; qi++) {
				const part = qParts[qi];
				let bestForPart = -1;
				let bestSegIdx = -1;
				for (let si = segIdx; si < segments.length; si++) {
					const s = scoreSubstringMatch(segments[si], part);
					if (s > 0) {
						const objectBias = qi === qParts.length - 1 && si === segments.length - 1 ? 30 : 0;
						if (s + objectBias > bestForPart) {
							bestForPart = s + objectBias;
							bestSegIdx = si;
						}
					}
				}
				if (bestForPart < 0) return -1;
				totalScore += bestForPart;
				segIdx = bestSegIdx + 1;
			}
			return totalScore + 40;
		}

		// Space-separated exact substring matching across label, path segments, category, and keywords
		const tokens = q.split(/\s+/).filter(Boolean);
		let score = 0;
		for (const tok of tokens) {
			const labelScore = scoreSubstringMatch(label, tok);
			const catScore = scoreSubstringMatch(category, tok);
			const kwScore = keywords ? scoreSubstringMatch(keywords, tok) : -1;
			let bestSegmentScore = -1;
			for (let si = 0; si < segments.length; si++) {
				const s = scoreSubstringMatch(segments[si], tok);
				if (s > bestSegmentScore) bestSegmentScore = s;
			}
			const best = Math.max(
				labelScore > 0 ? labelScore * 1.5 : -1,
				bestSegmentScore,
				catScore > 0 ? catScore * 0.85 : -1,
				kwScore > 0 ? kwScore * 0.75 : -1
			);
			if (best < 0) return -1;
			score += best;
		}
		return score;
	}

	let matches = $derived.by(() => {
		const q = query.trim();
		const scored = items
			.map((item) => ({ item, score: scoreItem(item, q) }))
			.filter((entry) => entry.score > 0);
		if (q) {
			scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
		}
		return scored.slice(0, 60).map((s) => s.item);
	});

	$effect(() => {
		if (open) {
			query = '';
			activeIdx = 0;
			lastPointer = null;
			void tick().then(() => inputEl?.focus());
		}
	});

	$effect(() => {
		if (activeIdx >= matches.length) {
			activeIdx = Math.max(0, matches.length - 1);
		}
	});

	function scrollActiveIntoView() {
		if (!listEl) return;
		const el = listEl.querySelector<HTMLElement>(`[data-cp-idx="${activeIdx}"]`);
		el?.scrollIntoView({ block: 'nearest' });
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (matches.length > 0) {
				activeIdx = (activeIdx + 1) % matches.length;
				scrollActiveIntoView();
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (matches.length > 0) {
				activeIdx = (activeIdx - 1 + matches.length) % matches.length;
				scrollActiveIntoView();
			}
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const picked = matches[activeIdx];
			if (picked) {
				onSelect?.(picked);
				open = false;
				onClose?.();
			}
		}
	}
</script>

<Modal
	{open}
	onClose={() => {
		open = false;
		onClose?.();
	}}
	size="sm"
	transitionPreset="palette"
	showClose={false}
	{ariaLabel}
	class="!max-w-[600px]"
>
	{#snippet header()}
		<div class="flex items-center gap-2 border-b border-line px-3 py-2.5">
			<SearchInput
				bind:value={query}
				bind:inputEl
				size="md"
				class="flex-1"
				{placeholder}
				ariaLabel={placeholder}
				onkeydown={handleKeydown}
			/>
			<Kbd>ESC</Kbd>
		</div>
	{/snippet}

	<div bind:this={listEl} class="max-h-96 min-h-36 overflow-y-auto p-1.5" role="listbox">
		{#if matches.length === 0}
			<div class="px-4 py-10 text-center text-xs text-ink-subtle">
				{emptyText}
			</div>
		{:else}
			{#each matches as item, idx (item.id)}
				{@const active = idx === activeIdx}
				<button
					type="button"
					role="option"
					aria-selected={active}
					data-cp-idx={idx}
					class="flex min-h-[36px] w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] transition-colors duration-100 ease-ui {active
						? 'bg-sel text-ink-strong'
						: 'text-ink hover:bg-hover'}"
					onpointermove={(e) => handleItemPointerMove(e, idx)}
					onclick={() => {
						onSelect?.(item);
						open = false;
						onClose?.();
					}}
				>
					{#if item.icon}
						<PhIcon
							name={item.icon}
							size={15}
							class="shrink-0 {active ? 'text-ink-strong' : 'text-ink-muted'}"
						/>
					{/if}
					<div class="min-w-0 flex-1">
						<div class="flex items-center gap-2">
							<span class="truncate font-mono text-[12.5px] font-medium text-ink-strong">{item.label}</span>
							{#if item.category && item.category !== 'Table'}
								<span class="shrink-0 text-[11px] text-ink-subtle">{item.category}</span>
							{/if}
						</div>
						{#if item.pathSegments.length > 1}
							<div class="mt-0.5 truncate font-mono text-[11px] text-ink-subtle">
								{item.pathSegments.slice(0, -1).join(' / ')}
							</div>
						{/if}
					</div>
					<div class="flex shrink-0 items-center gap-2">
						{#if item.meta}
							<span class="font-mono text-[11px] tabular-nums text-ink-subtle">
								{item.meta}
							</span>
						{/if}
						{#if item.shortcut}
							<Kbd>{item.shortcut}</Kbd>
						{/if}
					</div>
				</button>
			{/each}
		{/if}
	</div>

	<div class="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-[11.5px] text-ink-subtle">
		<span class="flex items-center gap-3">
			<span class="inline-flex items-center gap-1"><Kbd>↑↓</Kbd> navigate</span>
			<span class="inline-flex items-center gap-1"><Kbd>↵</Kbd> open</span>
			{#if hintText}
				<span class="font-mono">{hintText}</span>
			{/if}
		</span>
		<span class="shrink-0 font-mono tabular-nums">
			{query.trim() ? `${matches.length} / ${items.length}` : `${matches.length}`}
		</span>
	</div>
</Modal>
