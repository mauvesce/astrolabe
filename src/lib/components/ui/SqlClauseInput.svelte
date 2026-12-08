<script lang="ts">
	import PhIcon from '../PhIcon.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './transitions';

	export interface SqlSuggestion {
		label: string;
		insertText?: string;
		meta?: string;
		kind: 'column' | 'keyword' | 'operator' | 'function';
	}

	interface Props {
		prefix: 'WHERE' | 'GROUP BY' | 'ORDER BY';
		value?: string;
		placeholder?: string;
		suggestions?: SqlSuggestion[];
		variant?: 'field' | 'flush';
		disabled?: boolean;
		onApply?: () => void;
		onChange?: (val: string) => void;
		class?: string;
	}

	let {
		prefix,
		value = $bindable(''),
		placeholder = '',
		suggestions = [],
		variant = 'flush',
		disabled = false,
		onApply,
		onChange,
		class: extraClass = ''
	}: Props = $props();

	let inputEl = $state<HTMLInputElement | null>(null);
	let open = $state<boolean>(false);
	let activeIdx = $state<number>(0);
	let cursorPos = $state<number>(0);

	function getActiveToken(text: string, caret: number): { start: number; end: number; token: string } {
		const before = text.slice(0, caret);
		const m = before.match(/([\w.]+)$/);
		const start = m ? caret - m[1].length : caret;
		return { start, end: caret, token: m ? m[1] : '' };
	}

	let filteredSuggestions = $derived.by(() => {
		const { token } = getActiveToken(value, cursorPos);
		const q = token.toLowerCase();
		if (!q) {
			return suggestions.slice(0, 14);
		}
		return suggestions
			.filter(
				(s) =>
					s.label.toLowerCase().includes(q) ||
					(s.meta && s.meta.toLowerCase().includes(q))
			)
			.sort((a, b) => {
				const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
				const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
				if (aStarts !== bStarts) return aStarts - bStarts;
				return a.label.localeCompare(b.label);
			})
			.slice(0, 14);
	});

	$effect(() => {
		if (activeIdx >= filteredSuggestions.length) {
			activeIdx = 0;
		}
	});

	function acceptSuggestion(s: SqlSuggestion) {
		const { start, end } = getActiveToken(value, cursorPos);
		const ins = s.insertText ?? s.label;
		const suffix = s.kind === 'column' ? ' ' : s.kind === 'keyword' || s.kind === 'operator' ? ' ' : '';
		const next = value.slice(0, start) + ins + suffix + value.slice(end);
		value = next;
		onChange?.(next);
		const nextCaret = start + ins.length + suffix.length;
		cursorPos = nextCaret;
		open = false;
		requestAnimationFrame(() => {
			if (inputEl) {
				inputEl.focus();
				inputEl.setSelectionRange(nextCaret, nextCaret);
			}
		});
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
			e.preventDefault();
			open = false;
			onApply?.();
			return;
		}
		if (e.ctrlKey && e.key === ' ') {
			e.preventDefault();
			cursorPos = inputEl?.selectionStart ?? value.length;
			open = true;
			return;
		}
		if (open && filteredSuggestions.length > 0) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				activeIdx = (activeIdx + 1) % filteredSuggestions.length;
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				activeIdx = (activeIdx - 1 + filteredSuggestions.length) % filteredSuggestions.length;
				return;
			}
			if (e.key === 'Tab') {
				e.preventDefault();
				acceptSuggestion(filteredSuggestions[activeIdx]);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				open = false;
				return;
			}
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			open = false;
			onApply?.();
		}
	}
</script>

<div class="relative min-w-0 {extraClass}">
	<div
		class="flex items-center gap-1.5 transition-[box-shadow,background-color] {variant === 'field'
			? 'h-7 rounded-r1 bg-field px-2 shadow-inset-field hover:bg-field-hover focus-within:shadow-inset-focus'
			: 'h-8 bg-transparent px-2.5 focus-within:bg-hover/40'} {disabled
			? 'pointer-events-none opacity-45'
			: ''}"
	>
		<span class="shrink-0 select-none font-mono text-method font-semibold text-acc">
			{prefix}
		</span>
		<input
			bind:this={inputEl}
			type="text"
			{disabled}
			autocomplete="off"
			spellcheck={false}
			aria-label={`${prefix} clause`}
			{placeholder}
			{value}
			class="min-w-0 flex-1 border-0 bg-transparent font-mono text-xs text-ink placeholder:text-ink-muted/80 focus:outline-none"
			onfocus={() => {
				cursorPos = inputEl?.selectionStart ?? value.length;
				if (suggestions.length > 0) open = true;
			}}
			onblur={() => {
				setTimeout(() => {
					open = false;
				}, 130);
			}}
			oninput={(e) => {
				const target = e.currentTarget as HTMLInputElement;
				value = target.value;
				cursorPos = target.selectionStart ?? value.length;
				onChange?.(value);
				if (suggestions.length > 0) open = true;
			}}
			onclick={() => {
				cursorPos = inputEl?.selectionStart ?? value.length;
			}}
			onkeydown={handleKeydown}
		/>
		{#if value}
			<button
				type="button"
				class="relative flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.96] after:absolute after:-inset-2"
				aria-label={`Clear ${prefix}`}
				data-tip={`Clear ${prefix}`}
				onmousedown={(e) => e.preventDefault()}
				onclick={() => {
					value = '';
					onChange?.('');
					onApply?.();
				}}
			>
				<PhIcon name="x" size={11} />
			</button>
		{/if}
	</div>

	{#if open && filteredSuggestions.length > 0}
		<div
			in:subtleShift={PANEL_IN}
			out:subtleShift={PANEL_OUT}
			class="absolute left-0 right-0 top-full z-40 mt-1 max-h-52 overflow-y-auto rounded-r2 bg-sheet p-1 shadow-pop"
			role="listbox"
			aria-label={`${prefix} suggestions`}
		>
			{#each filteredSuggestions as sug, idx (`${sug.kind}-${sug.label}-${idx}`)}
				<button
					type="button"
					role="option"
					aria-selected={idx === activeIdx}
					class="flex w-full items-center justify-between gap-2 rounded-r1 px-2 py-1 text-left text-xs transition-colors duration-100 ease-ui {idx ===
					activeIdx
						? 'bg-sel text-ink'
						: 'text-ink hover:bg-hover'}"
					onmousedown={(e) => {
						e.preventDefault();
						acceptSuggestion(sug);
					}}
					onmouseenter={() => (activeIdx = idx)}
				>
					<span class="flex min-w-0 items-center gap-1.5 truncate font-mono">
						<PhIcon
							name={sug.kind === 'column'
								? 'columns'
								: sug.kind === 'function'
									? 'function'
									: 'code'}
							size={12}
							class="shrink-0 text-ink-muted"
						/>
						<span class="truncate">{sug.label}</span>
					</span>
					{#if sug.meta}
						<span class="shrink-0 font-mono text-method text-ink-muted">{sug.meta}</span>
					{/if}
				</button>
			{/each}
			<div class="mt-0.5 px-2 py-0.5 font-mono text-method text-ink-muted shadow-inset-top">
				Tab to complete · Enter to run
			</div>
		</div>
	{/if}
</div>
