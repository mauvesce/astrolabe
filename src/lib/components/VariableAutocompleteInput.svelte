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

	function applySuggestion(path: string) {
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
		} else {
			open = false;
		}
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (!open || filteredSuggestions.length === 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			highlightIndex = (highlightIndex + 1) % filteredSuggestions.length;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			highlightIndex =
				(highlightIndex - 1 + filteredSuggestions.length) % filteredSuggestions.length;
		} else if (e.key === 'Enter' || e.key === 'Tab') {
			e.preventDefault();
			applySuggestion(filteredSuggestions[highlightIndex]);
		} else if (e.key === 'Escape') {
			open = false;
		}
	}
</script>

<div class="relative min-w-0">
	<input
		class="bench-input font-mono"
		aria-label={ariaLabel}
		{placeholder}
		autocomplete="off"
		spellcheck="false"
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
			in:subtleShift={PANEL_IN}
			out:subtleShift={PANEL_OUT}
			class="absolute left-0 right-0 top-9 z-20 max-h-48 overflow-auto rounded-r2 bg-sheet p-1 shadow-pop"
			role="listbox"
		>
			{#each filteredSuggestions as item, idx (item)}
				<button
					type="button"
					role="option"
					aria-selected={idx === highlightIndex}
					class="flex w-full items-center justify-between gap-2 rounded-r1 px-2.5 py-1.5 text-left font-mono text-xs transition-colors duration-100 ease-ui {idx === highlightIndex
						? 'bg-sel text-ink'
						: 'text-ink-muted hover:bg-hover hover:text-ink'}"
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
