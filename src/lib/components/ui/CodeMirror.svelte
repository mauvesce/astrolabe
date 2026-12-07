<script lang="ts">
	import { onMount } from 'svelte';
	import { basicSetup, minimalSetup, EditorView } from 'codemirror';
	import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
	import { keymap, placeholder as cmPlaceholder } from '@codemirror/view';
	import { catppuccinLatte, catppuccinMocha } from '@catppuccin/codemirror';
	import { sql } from '@codemirror/lang-sql';
	import { javascript } from '@codemirror/lang-javascript';
	import { json } from '@codemirror/lang-json';
	import { xml } from '@codemirror/lang-xml';
	import { yaml } from '@codemirror/lang-yaml';

	export type CodeMirrorLanguage =
		| 'auto'
		| 'sql'
		| 'javascript'
		| 'typescript'
		| 'json'
		| 'xml'
		| 'yaml'
		| 'text';

	export type CodeMirrorSurface = 'transparent' | 'field' | 'sheet';

	interface Props {
		value?: string;
		language?: CodeMirrorLanguage;
		placeholder?: string;
		readonly?: boolean;
		lineWrapping?: boolean;
		lineNumbers?: boolean;
		compact?: boolean;
		surface?: CodeMirrorSurface;
		ariaLabel?: string;
		id?: string;
		class?: string;
		onChange?: (val: string) => void;
		onModEnter?: () => void;
	}

	let {
		value = $bindable(''),
		language = 'text',
		placeholder = '',
		readonly = false,
		lineWrapping = false,
		lineNumbers = true,
		compact = false,
		surface = 'transparent',
		ariaLabel = 'Code editor',
		id,
		class: extraClass = '',
		onChange,
		onModEnter
	}: Props = $props();

	let hostEl = $state<HTMLDivElement | null>(null);
	let view: EditorView | null = null;

	const themeCompartment = new Compartment();
	const langCompartment = new Compartment();
	const readonlyCompartment = new Compartment();
	const wrappingCompartment = new Compartment();
	const placeholderCompartment = new Compartment();
	const modEnterCompartment = new Compartment();

	let resolvedLanguage = $derived.by((): Exclude<CodeMirrorLanguage, 'auto'> => {
		if (language !== 'auto') return language;
		const trimmed = (value ?? '').trimStart();
		if (trimmed.startsWith('<')) return 'xml';
		if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
		return 'text';
	});

	function buildLanguageExt(lang: Exclude<CodeMirrorLanguage, 'auto'>): Extension {
		switch (lang) {
			case 'sql':
				return sql();
			case 'javascript':
				return javascript();
			case 'typescript':
				return javascript({ typescript: true });
			case 'json':
				return json();
			case 'xml':
				return xml();
			case 'yaml':
				return yaml();
			default:
				return [];
		}
	}

	function buildThemeExt(isDark: boolean, isCompact: boolean, showGutter: boolean): Extension {
		const catppuccin = isDark ? catppuccinMocha : catppuccinLatte;
		// Override only backgrounds and font integration to fit the app's design tokens seamlessly
		console.log("Building theme");
		const bgOverride = EditorView.theme(
			{
				'&': {
					backgroundColor: 'transparent',
					color: 'var(--ink)',
					fontFamily: 'var(--font-mono)',
					fontSize: '12.5px',
					flex: '1 1 auto',
					minHeight: '0',
					width: '100%'
				},
				'&.cm-focused': {
					outline: 'none'
				},
				'.cm-scroller': {
					fontFamily: 'var(--font-mono)',
					lineHeight: '1.55',
					overflow: 'auto',
					minHeight: '0'
				},
				'.cm-content': {
					padding: isCompact ? '6px 0' : '10px 0'
				},
				'.cm-line': {
					paddingLeft: showGutter ? '8px' : '10px',
					paddingRight: '12px'
				},
				'& .cm-gutters': {
					backgroundColor: 'transparent',
					color: 'var(--ink2)',
					border: 'none',
					paddingLeft: '4px',
					userSelect: 'none'
				},
				'& .cm-activeLine': {
					backgroundColor: 'var(--hover)'
				},
				'& .cm-activeLineGutter': {
					backgroundColor: 'var(--hover)',
					color: 'var(--ink)'
				},
				'& .cm-panels': {
					backgroundColor: 'var(--sheet-h)',
					color: 'var(--ink)',
					borderColor: 'var(--line)'
				},
				'& .cm-panels.cm-panels-top': {
					borderBottom: '1px solid var(--line)'
				},
				'& .cm-panels.cm-panels-bottom': {
					borderTop: '1px solid var(--line)'
				},
				'& .cm-tooltip': {
					backgroundColor: 'var(--sheet-h)',
					border: '1px solid var(--line)',
					borderRadius: 'var(--r1)'
				},
				'.cm-placeholder': {
					color: 'var(--ink2)',
					opacity: '0.8'
				}
			},
			{ dark: isDark }
		);
		return [catppuccin, Prec.highest(bgOverride)];
	}

	function buildModEnterExt(handler?: () => void): Extension {
		if (!handler) return [];
		return Prec.highest(
			keymap.of([
				{
					key: 'Mod-Enter',
					run: () => {
						handler();
						return true;
					}
				}
			])
		);
	}

	function isDarkTheme(): boolean {
		if (typeof document === 'undefined') return false;
		return document.documentElement.dataset.theme === 'dark';
	}

	let containerClass = $derived.by(() => {
		const base =
			surface === 'field'
				? 'flex flex-col overflow-hidden rounded-r1 bg-field shadow-inset-field transition-[box-shadow,background-color] hover:bg-field-hover focus-within:shadow-inset-focus'
				: surface === 'sheet'
					? 'flex flex-col overflow-hidden bg-sheet'
					: 'flex flex-col overflow-hidden bg-transparent';
		return [base, extraClass].filter(Boolean).join(' ');
	});

	onMount(() => {
		if (!hostEl) return;

		const setup = lineNumbers ? basicSetup : minimalSetup;

		view = new EditorView({
			state: EditorState.create({
				doc: value ?? '',
				extensions: [
					setup,
					EditorView.contentAttributes.of({
						'aria-label': ariaLabel
					}),
					themeCompartment.of(buildThemeExt(isDarkTheme(), compact, lineNumbers)),
					langCompartment.of(buildLanguageExt(resolvedLanguage)),
					readonlyCompartment.of(EditorState.readOnly.of(readonly)),
					wrappingCompartment.of(lineWrapping ? EditorView.lineWrapping : []),
					placeholderCompartment.of(placeholder ? cmPlaceholder(placeholder) : []),
					modEnterCompartment.of(buildModEnterExt(onModEnter)),
					EditorView.lineWrapping,
					EditorView.updateListener.of((update) => {
						if (update.docChanged) {
							const next = update.state.doc.toString();
							if (next !== value) {
								value = next;
								onChange?.(next);
							}
						}
					})
				]
			}),
			parent: hostEl
		});

		const observer = new MutationObserver(() => {
			if (!view) return;
			view.dispatch({
				effects: themeCompartment.reconfigure(buildThemeExt(isDarkTheme(), compact, lineNumbers))
			});
		});

		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme']
		});

		return () => {
			observer.disconnect();
			view?.destroy();
			view = null;
		};
	});

	$effect(() => {
		const nextDoc = value ?? '';
		if (!view) return;
		const currentDoc = view.state.doc.toString();
		if (nextDoc !== currentDoc) {
			view.dispatch({
				changes: { from: 0, to: currentDoc.length, insert: nextDoc }
			});
		}
	});

	$effect(() => {
		const nextLang = resolvedLanguage;
		if (!view) return;
		view.dispatch({
			effects: langCompartment.reconfigure(buildLanguageExt(nextLang))
		});
	});

	$effect(() => {
		const nextReadonly = readonly;
		if (!view) return;
		view.dispatch({
			effects: readonlyCompartment.reconfigure(EditorState.readOnly.of(nextReadonly))
		});
	});

	$effect(() => {
		const nextWrap = lineWrapping;
		if (!view) return;
		view.dispatch({
			effects: wrappingCompartment.reconfigure(nextWrap ? EditorView.lineWrapping : [])
		});
	});

	$effect(() => {
		const nextPlaceholder = placeholder;
		if (!view) return;
		view.dispatch({
			effects: placeholderCompartment.reconfigure(
				nextPlaceholder ? cmPlaceholder(nextPlaceholder) : []
			)
		});
	});

	$effect(() => {
		const handler = onModEnter;
		if (!view) return;
		view.dispatch({
			effects: modEnterCompartment.reconfigure(buildModEnterExt(handler))
		});
	});
</script>

<div {id} bind:this={hostEl} class={containerClass}></div>
