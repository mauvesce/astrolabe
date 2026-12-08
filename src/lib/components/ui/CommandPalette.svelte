<script lang="ts">
	import { tick } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Modal from './Modal.svelte';
	import SearchInput from './SearchInput.svelte';

	export interface CommandPaletteItem {
		id: string;
		label: string;
		pathSegments: string[]; // e.g. [connectionName, databaseName, objectName] for dot-notation matching
		category: string;
		icon?: string;
		meta?: string;
		keywords?: string;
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
		placeholder = 'Jump to table, view, or custom from… (try prod.orders)',
		emptyText = 'No matching objects found.',
		hintText = 'Tip: use dot notation like prod.com.ord to match connection.database.table',
		ariaLabel = 'Quick jump',
		onSelect,
		onClose
	}: Props = $props();

	let query = $state<string>('');
	let activeIdx = $state<number>(0);
	let inputEl = $state<HTMLInputElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);

	function scoreSegmentMatch(haystack: string, needle: string): number {
		if (!needle) return 1;
		const h = haystack.toLowerCase();
		const n = needle.toLowerCase();
		if (h === n) return 120;
		if (h.startsWith(n)) return 90;
		const idx = h.indexOf(n);
		if (idx >= 0) return 65 - Math.min(20, idx);

		// Subsequence fuzzy score
		let hi = 0;
		let ni = 0;
		let consecutive = 0;
		let bonus = 0;
		while (hi < h.length && ni < n.length) {
			if (h[hi] === n[ni]) {
				ni++;
				consecutive++;
				bonus += consecutive * 3;
			} else {
				consecutive = 0;
			}
			hi++;
		}
		return ni === n.length ? 25 + bonus : -1;
	}

	function scoreItem(item: CommandPaletteItem, rawQuery: string): number {
		const q = rawQuery.trim().toLowerCase();
		if (!q) return 1;

		const segments = item.pathSegments.map((s) => s.toLowerCase());
		const fullDotPath = segments.join('.');

		// Dot-notation matching: split query on '.' or '/'
		if (q.includes('.') || q.includes('/')) {
			const qParts = q.split(/[./]+/).filter(Boolean);
			if (qParts.length === 0) return 1;

			// Try matching qParts sequentially against pathSegments (allows skipping middle segment e.g. prod.orders -> [Prod Core, commerce_prod, orders])
			let segIdx = 0;
			let totalScore = 0;
			for (let qi = 0; qi < qParts.length; qi++) {
				const part = qParts[qi];
				let bestForPart = -1;
				let bestSegIdx = -1;
				// If last query token, prefer matching the last segment (object name)
				for (let si = segIdx; si < segments.length; si++) {
					const s = scoreSegmentMatch(segments[si], part);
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

		// Multi-word space-separated matching
		const tokens = q.split(/\s+/).filter(Boolean);
		const combined = `${item.label} ${fullDotPath} ${item.category} ${item.meta ?? ''} ${item.keywords ?? ''}`.toLowerCase();
		let score = 0;
		for (const tok of tokens) {
			const labelScore = scoreSegmentMatch(item.label, tok);
			const pathScore = scoreSegmentMatch(fullDotPath, tok);
			const anyIdx = combined.indexOf(tok);
			const best = Math.max(labelScore * 1.4, pathScore, anyIdx >= 0 ? 35 : -1);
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
	showClose={false}
	{ariaLabel}
	class="!max-w-[600px]"
>
	{#snippet header()}
		<div class="flex items-center gap-2 px-3 py-2.5 shadow-inset-line">
			<SearchInput
				bind:value={query}
				bind:inputEl
				size="md"
				class="flex-1"
				{placeholder}
				ariaLabel={placeholder}
				onkeydown={handleKeydown}
			/>
			<span class="shrink-0 font-mono text-method text-ink-muted">ESC</span>
		</div>
	{/snippet}

	<div bind:this={listEl} class="max-h-96 min-h-40 overflow-y-auto p-2" role="listbox">
		{#if matches.length === 0}
			<div class="px-4 py-10 text-center text-pretty text-xs text-ink-muted">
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
					class="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-xs transition-colors duration-100 ease-ui {active
						? 'bg-sel text-ink'
						: 'text-ink hover:bg-hover'}"
					onmouseenter={() => (activeIdx = idx)}
					onclick={() => {
						onSelect?.(item);
						open = false;
						onClose?.();
					}}
				>
					{#if item.icon}
						<PhIcon name={item.icon} size={15} class="shrink-0 text-ink-muted" />
					{/if}
					<div class="min-w-0 flex-1">
						<div class="flex items-center gap-2">
							<span class="truncate font-mono font-medium text-ink">{item.label}</span>
							<span class="shrink-0 text-ink-muted">· {item.category}</span>
						</div>
						{#if item.pathSegments.length > 1}
							<div class="mt-0.5 truncate font-mono text-method text-ink-muted">
								{item.pathSegments.slice(0, -1).join(' / ')}
							</div>
						{/if}
					</div>
					{#if item.meta}
						<span class="shrink-0 font-mono text-method text-ink-muted">{item.meta}</span>
					{/if}
				</button>
			{/each}
		{/if}
	</div>

	<div class="flex items-center justify-between gap-2 px-3 py-2 text-xs text-ink-muted shadow-inset-top">
		<span class="truncate">{hintText}</span>
		<span class="shrink-0 font-mono tabular-nums">{matches.length} shown</span>
	</div>
</Modal>
