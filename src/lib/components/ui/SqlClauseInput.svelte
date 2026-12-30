<script lang="ts">
	import { onDestroy } from 'svelte';
	import { EditorView } from 'codemirror';
	import { Prec, type Extension } from '@codemirror/state';
	import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
	import { keymap } from '@codemirror/view';
	import { MSSQL, MySQL, PostgreSQL, SQLite, StandardSQL, sql } from '@codemirror/lang-sql';
	import { createSqlSmartPasteExtension } from '$lib/codemirror/sql';
	import * as m from '$lib/paraglide/messages';
	import PhIcon from '../PhIcon.svelte';
	import CodeMirror from './CodeMirror.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './transitions';

	export interface SqlSuggestion {
		label: string;
		insertText?: string;
		meta?: string;
		kind: 'column' | 'keyword' | 'operator' | 'function';
	}

	export type SqlClauseDialect = 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'standard';

	interface Props {
		prefix: 'WHERE' | 'GROUP BY' | 'ORDER BY';
		value?: string;
		placeholder?: string;
		suggestions?: SqlSuggestion[];
		dialect?: SqlClauseDialect;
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
		dialect = 'standard',
		variant = 'flush',
		disabled = false,
		onApply,
		onChange,
		class: extraClass = ''
	}: Props = $props();

	let view = $state<EditorView | null>(null);
	let anchorEl = $state<HTMLDivElement | null>(null);
	let menuEl = $state<HTMLDivElement | null>(null);
	let open = $state<boolean>(false);
	let activeIdx = $state<number>(0);
	let cursorPos = $state<number>(0);
	let suppressNextDocOpen = false;
	let blurTimer: ReturnType<typeof setTimeout> | null = null;
	let menuStyle = $state<{
		left: number;
		top?: number;
		bottom?: number;
		width: number;
		maxHeight: number;
	}>({ left: 0, top: 0, width: 240, maxHeight: 208 });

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

		const width = Math.min(Math.max(Math.round(rect.width), 220), vw - margin * 2);
		let left = rect.left;
		if (left + width > vw - margin) {
			left = rect.right - width;
		}
		left = Math.max(margin, Math.min(left, vw - width - margin));

		const spaceBelow = vh - rect.bottom - margin - 4;
		const spaceAbove = rect.top - margin - 4;
		const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
		const maxHeight = Math.max(96, Math.min(208, openUpward ? spaceAbove : spaceBelow));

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

	onDestroy(() => {
		if (blurTimer) clearTimeout(blurTimer);
	});

	function resolveSqlExtension(d: SqlClauseDialect): Extension {
		switch (d) {
			case 'postgres':
				return sql({ dialect: PostgreSQL });
			case 'mysql':
				return sql({ dialect: MySQL });
			case 'mssql':
				return sql({ dialect: MSSQL });
			case 'sqlite':
				return sql({ dialect: SQLite });
			default:
				return sql({ dialect: StandardSQL });
		}
	}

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
		const currentDoc = view ? view.state.doc.toString() : value;
		const caret = view ? view.state.selection.main.head : cursorPos;
		const { start, end } = getActiveToken(currentDoc, caret);
		const ins = s.insertText ?? s.label;
		const suffix = s.kind === 'column' ? ' ' : s.kind === 'keyword' || s.kind === 'operator' ? ' ' : '';
		const inserted = ins + suffix;
		const nextCaret = start + inserted.length;
		const next = currentDoc.slice(0, start) + inserted + currentDoc.slice(end);
		value = next;
		cursorPos = nextCaret;
		open = false;

		if (view) {
			suppressNextDocOpen = true;
			view.dispatch({
				changes: { from: start, to: end, insert: inserted },
				selection: { anchor: nextCaret }
			});
			view.focus();
		}
		onChange?.(next);
	}

	const clauseInteractions: Extension = [
		Prec.highest(
			keymap.of([
				{
					key: 'Enter',
					run: () => {
						if (open && filteredSuggestions.length > 0) {
							const target = filteredSuggestions[activeIdx] ?? filteredSuggestions[0];
							if (target) {
								acceptSuggestion(target);
								return true;
							}
						}
						open = false;
						onApply?.();
						return true;
					}
				},
				{
					key: 'Ctrl-Space',
					run: (v) => {
						cursorPos = v.state.selection.main.head;
						if (suggestions.length > 0) open = true;
						return true;
					}
				},
				{
					key: 'ArrowDown',
					run: () => {
						if (open && filteredSuggestions.length > 0) {
							activeIdx = (activeIdx + 1) % filteredSuggestions.length;
							return true;
						}
						return false;
					}
				},
				{
					key: 'ArrowUp',
					run: () => {
						if (open && filteredSuggestions.length > 0) {
							activeIdx = (activeIdx - 1 + filteredSuggestions.length) % filteredSuggestions.length;
							return true;
						}
						return false;
					}
				},
				{
					key: 'Tab',
					run: () => {
						if (open && filteredSuggestions.length > 0) {
							acceptSuggestion(filteredSuggestions[activeIdx]);
							return true;
						}
						return false;
					}
				},
				{
					key: 'Escape',
					run: () => {
						if (open && filteredSuggestions.length > 0) {
							open = false;
							return true;
						}
						return false;
					}
				}
			])
		),
		EditorView.domEventHandlers({
			focus: (_e, v) => {
				if (blurTimer) {
					clearTimeout(blurTimer);
					blurTimer = null;
				}
				const doc = v.state.doc.toString();
				cursorPos = v.state.selection.main.head;
				if (suggestions.length > 0 && (doc.trim() === '' || getActiveToken(doc, cursorPos).token.length > 0)) {
					open = true;
				}
			},
			blur: () => {
				blurTimer = setTimeout(() => {
					open = false;
					blurTimer = null;
				}, 130);
			}
		}),
		EditorView.updateListener.of((update) => {
			if (update.selectionSet || update.docChanged) {
				cursorPos = update.state.selection.main.head;
			}
			if (update.docChanged) {
				if (suppressNextDocOpen) {
					suppressNextDocOpen = false;
					return;
				}
				if (update.view.hasFocus && suggestions.length > 0) {
					const doc = update.state.doc.toString();
					const { token } = getActiveToken(doc, update.state.selection.main.head);
					open = token.length > 0 && !/^\d+$/.test(token);
				}
			}
		})
	];

	let editorExtensions = $derived<Extension[]>([
		resolveSqlExtension(dialect),
		closeBrackets(),
		keymap.of(closeBracketsKeymap),
		Prec.high(createSqlSmartPasteExtension()),
		clauseInteractions
	]);
</script>

<div bind:this={anchorEl} class="relative min-w-0 {extraClass}">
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
		<CodeMirror
			bind:value
			bind:view
			singleLine
			lineNumbers={false}
			readonly={disabled}
			editable={!disabled}
			{placeholder}
			ariaLabel={m.sql_clause_aria({ prefix })}
			extensions={editorExtensions}
			{onChange}
			onModEnter={() => {
				open = false;
				onApply?.();
			}}
			class="min-w-0 flex-1"
		/>
		{#if value}
			<button
				type="button"
				tabindex="-1"
				class="relative flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.98] after:absolute after:-inset-2"
				aria-label={m.sql_clause_clear({ prefix })}
				data-tip={m.sql_clause_clear({ prefix })}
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
			use:portal
			bind:this={menuEl}
			in:subtleShift={PANEL_IN}
			out:subtleShift={PANEL_OUT}
			class="fixed z-50 overflow-y-auto rounded-r2 bg-sheet p-1 shadow-pop"
			style:transform-origin={menuStyle.bottom !== undefined ? 'bottom left' : 'top left'}
			style:left="{menuStyle.left}px"
			style:top={menuStyle.top !== undefined ? `${menuStyle.top}px` : undefined}
			style:bottom={menuStyle.bottom !== undefined ? `${menuStyle.bottom}px` : undefined}
			style:width="{menuStyle.width}px"
			style:max-height="{menuStyle.maxHeight}px"
			role="listbox"
			aria-label={m.sql_clause_suggestions_aria({ prefix })}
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
				{m.sql_clause_footer_hint()}
			</div>
		</div>
	{/if}
</div>