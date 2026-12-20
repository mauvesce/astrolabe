<script lang="ts">
	import { onMount } from 'svelte';
	import { basicSetup, minimalSetup, EditorView } from 'codemirror';
	import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
	import { keymap, placeholder as cmPlaceholder, tooltips } from '@codemirror/view';
	import { indentWithTab } from '@codemirror/commands';
	import { acceptCompletion, closeCompletion, completionStatus } from '@codemirror/autocomplete';
	import { HighlightStyle, indentUnit, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
	import { languages } from '@codemirror/language-data';
	import { tags as t } from '@lezer/highlight';

	export type CodeMirrorLanguage =
		| 'auto'
		| 'sql'
		| 'javascript'
		| 'typescript'
		| 'json'
		| 'xml'
		| 'php'
		| 'yaml'
		| 'text'
		| (string & {});

	export type CodeMirrorSurface = 'transparent' | 'field' | 'sheet';

	interface Props {
		value?: string;
		language?: CodeMirrorLanguage;
		filename?: string;
		placeholder?: string;
		readonly?: boolean;
		editable?: boolean;
		lineWrapping?: boolean;
		lineNumbers?: boolean;
		singleLine?: boolean;
		tabSize?: number;
		compact?: boolean;
		surface?: CodeMirrorSurface;
		ariaLabel?: string;
		id?: string;
		class?: string;
		extensions?: Extension | Extension[];
		view?: EditorView | null;
		onReady?: (view: EditorView) => void;
		onChange?: (val: string) => void;
		onModEnter?: () => void;
	}

	let {
		value = $bindable(''),
		language = 'text',
		filename,
		placeholder = '',
		readonly = false,
		editable = true,
		lineWrapping = false,
		lineNumbers = true,
		singleLine = false,
		tabSize = 2,
		compact = false,
		surface = 'transparent',
		ariaLabel = 'Code editor',
		id,
		class: extraClass = '',
		extensions,
		view = $bindable<EditorView | null>(null),
		onReady,
		onChange,
		onModEnter
	}: Props = $props();

	let hostEl = $state<HTMLDivElement | null>(null);
	let langLoadToken = 0;

	const themeCompartment = new Compartment();
	const langCompartment = new Compartment();
	const readonlyCompartment = new Compartment();
	const wrappingCompartment = new Compartment();
	const placeholderCompartment = new Compartment();
	const modEnterCompartment = new Compartment();
	const ariaCompartment = new Compartment();
	const extraExtensionsCompartment = new Compartment();

	let autoDetectedLanguage = $derived.by((): string => {
		if (language !== 'auto') return language;
		const trimmed = (value ?? '').trimStart();
		if (trimmed.startsWith('<')) return 'xml';
		if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
		return 'text';
	});

	function matchLanguageDescription(
		lang: string,
		fname?: string
	): LanguageDescription | null {
		if (fname) {
			const base = fname.split('/').pop() ?? fname;
			const byFile = LanguageDescription.matchFilename(languages, base);
			if (byFile) return byFile;
			if (/^\.env(\..+)?$/i.test(base)) {
				return LanguageDescription.matchLanguageName(languages, 'shell', true);
			}
			if (/\.conf$/i.test(base)) {
				return LanguageDescription.matchLanguageName(languages, 'nginx', true);
			}
		}

		const normalized = lang.trim().toLowerCase();
		if (!normalized || normalized === 'text' || normalized === 'plaintext' || normalized === 'auto') {
			return null;
		}
		return LanguageDescription.matchLanguageName(languages, normalized, true);
	}

	async function applyLanguageAsync(lang: string, fname?: string) {
		const targetView = view;
		if (!targetView) return;
		const token = ++langLoadToken;
		const desc = matchLanguageDescription(lang, fname);
		if (!desc) {
			targetView.dispatch({ effects: langCompartment.reconfigure([]) });
			return;
		}
		try {
			const support = await desc.load();
			if (token !== langLoadToken || view !== targetView) return;
			targetView.dispatch({ effects: langCompartment.reconfigure(support) });
		} catch {
			if (token !== langLoadToken || view !== targetView) return;
			targetView.dispatch({ effects: langCompartment.reconfigure([]) });
		}
	}

	const tooltipThemeSpec = {
		'&:not(.cm-editor)': {
			flex: 'none',
			width: '0',
			height: '0',
			overflow: 'visible'
		},
		'& .cm-tooltip': {
			backgroundColor: 'var(--surface-overlay)',
			color: 'var(--ink-primary)',
			border: '1px solid var(--border-overlay)',
			borderRadius: '12px',
			boxShadow: 'var(--pop)',
			fontFamily: 'var(--font-sans)',
			fontSize: '12px',
			lineHeight: '1.45',
			maxWidth: '420px',
			zIndex: '500'
		},
		'& .cm-tooltip:not(.cm-tooltip-autocomplete)': {
			padding: '8px 12px'
		},
		'& .cm-tooltip-below': {
			marginTop: '6px'
		},
		'& .cm-tooltip-above': {
			marginTop: '-6px'
		},
		'& .cm-tooltip .cm-tooltip-section': {
			padding: '6px 0'
		},
		'& .cm-tooltip .cm-tooltip-section:first-child': {
			paddingTop: '0'
		},
		'& .cm-tooltip .cm-tooltip-section:last-child': {
			paddingBottom: '0'
		},
		'& .cm-tooltip .cm-tooltip-section:not(:first-child)': {
			borderTop: '1px solid var(--line)'
		},
		'& .cm-tooltip code, & .cm-tooltip pre': {
			fontFamily: 'var(--font-mono)',
			fontSize: '11.5px'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete': {
			padding: '6px',
			backgroundColor: 'var(--surface-overlay)',
			border: '1px solid var(--border-overlay)',
			borderRadius: '12px',
			boxShadow: 'var(--pop)'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete > ul': {
			fontFamily: 'var(--font-mono)',
			fontSize: '12px',
			minWidth: '260px',
			maxWidth: '420px',
			maxHeight: '240px',
			padding: '0',
			margin: '0',
			display: 'flex',
			flexDirection: 'column',
			gap: '2px'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete > ul > li': {
			display: 'flex',
			alignItems: 'center',
			gap: '8px',
			minHeight: '28px',
			padding: '5px 10px',
			borderRadius: 'var(--r1)',
			lineHeight: '1.35',
			color: 'var(--ink)',
			cursor: 'pointer',
			transition: 'background-color 100ms var(--ease)'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete > ul > li:hover': {
			backgroundColor: 'var(--hover)'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
			backgroundColor: 'var(--sel)',
			color: 'var(--ink)'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete .cm-completionIcon': {
			width: '16px',
			height: '16px',
			display: 'inline-flex',
			alignItems: 'center',
			justifyContent: 'center',
			padding: '0',
			margin: '0',
			fontSize: '12px',
			color: 'var(--ink2)',
			opacity: '0.75',
			flexShrink: '0'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete .cm-completionLabel': {
			flex: '1 1 auto',
			minWidth: '0',
			overflow: 'hidden',
			textOverflow: 'ellipsis',
			whiteSpace: 'nowrap'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete .cm-completionMatchedText': {
			textDecoration: 'none',
			fontWeight: '600',
			color: 'var(--acc)'
		},
		'& .cm-tooltip.cm-tooltip-autocomplete .cm-completionDetail': {
			marginLeft: 'auto',
			paddingLeft: '14px',
			fontStyle: 'normal',
			fontFamily: 'var(--font-mono)',
			fontSize: '11px',
			color: 'var(--ink2)',
			opacity: '0.8',
			flexShrink: '0'
		},
		'& .cm-tooltip.cm-completionInfo': {
			padding: '8px 12px',
			fontFamily: 'var(--font-sans)',
			fontSize: '12px',
			lineHeight: '1.45',
			color: 'var(--ink2)',
			backgroundColor: 'var(--sheet)',
			border: 'none',
			borderRadius: 'var(--r2)',
			boxShadow: 'var(--pop)'
		}
	};

	const tokenHighlightStyle = HighlightStyle.define([
		{ tag: [t.keyword, t.modifier, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--cm-keyword)' },
		{ tag: [t.operatorKeyword, t.operator, t.compareOperator, t.logicOperator, t.arithmeticOperator, t.bitwiseOperator, t.updateOperator], color: 'var(--cm-operator)' },
		{ tag: [t.string, t.special(t.string), t.regexp, t.escape], color: 'var(--cm-string)' },
		{ tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom], color: 'var(--cm-number)' },
		{ tag: [t.propertyName, t.attributeName, t.labelName, t.tagName], color: 'var(--cm-property)' },
		{ tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: 'var(--cm-function)' },
		{ tag: [t.typeName, t.className, t.namespace, t.macroName, t.standard(t.typeName)], color: 'var(--cm-type)' },
		{ tag: [t.variableName, t.self, t.special(t.variableName)], color: 'var(--cm-variable)' },
		{ tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--cm-comment)', fontStyle: 'italic' },
		{ tag: [t.punctuation, t.separator, t.bracket, t.angleBracket, t.squareBracket, t.paren, t.brace], color: 'var(--cm-punctuation)' },
		{ tag: [t.meta, t.processingInstruction], color: 'var(--info)' },
		{ tag: [t.heading, t.strong], color: 'var(--ink-strong)', fontWeight: '600' },
		{ tag: t.emphasis, fontStyle: 'italic' },
		{ tag: t.link, color: 'var(--accent)', textDecoration: 'underline' },
		{ tag: t.invalid, color: 'var(--cm-invalid)' }
	]);

	const tokenSyntaxExt = syntaxHighlighting(tokenHighlightStyle);

	function buildThemeExt(
		isDark: boolean,
		isCompact: boolean,
		showGutter: boolean,
		isSingleLine: boolean
	): Extension {
		if (isSingleLine) {
			const singleLineTheme = EditorView.theme(
				{
					'&.cm-editor': {
						backgroundColor: 'transparent',
						color: 'var(--ink)',
						fontFamily: 'var(--font-mono)',
						fontSize: '0.75rem',
						width: '100%'
					},
					'&.cm-focused': {
						outline: 'none'
					},
					'.cm-scroller': {
						fontFamily: 'var(--font-mono)',
						lineHeight: '1.25rem',
						overflowX: 'auto',
						overflowY: 'hidden',
						scrollbarWidth: 'none'
					},
					'.cm-scroller::-webkit-scrollbar': {
						display: 'none'
					},
					'.cm-content': {
						padding: '0',
						caretColor: 'var(--ink)'
					},
					'.cm-cursor, .cm-dropCursor': {
						borderLeftColor: 'var(--ink-strong)'
					},
					'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
						backgroundColor: 'var(--cm-selection)'
					},
					'.cm-line': {
						padding: '0'
					},
					'.cm-placeholder': {
						color: 'var(--ink2)',
						opacity: '0.8'
					},
					...tooltipThemeSpec
				},
				{ dark: isDark }
			);
			return [tokenSyntaxExt, Prec.highest(singleLineTheme)];
		}

		// Override only backgrounds and font integration to fit the app's design tokens seamlessly
		const bgOverride = EditorView.theme(
			{
				'&.cm-editor': {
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
					padding: isCompact ? '6px 0' : '10px 0',
					caretColor: 'var(--ink-strong)'
				},
				'.cm-cursor, .cm-dropCursor': {
					borderLeftColor: 'var(--ink-strong)'
				},
				'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
					backgroundColor: 'var(--cm-selection)'
				},
				'.cm-selectionMatch': {
					backgroundColor: 'var(--accent-soft)'
				},
				'&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
					backgroundColor: 'var(--surface-active)',
					outline: '1px solid var(--border-interactive)'
				},
				'.cm-searchMatch': {
					backgroundColor: 'var(--warn-soft)',
					outline: '1px solid var(--warn-border)'
				},
				'.cm-searchMatch.cm-searchMatch-selected': {
					backgroundColor: 'var(--accent-soft)',
					outline: '1px solid var(--accent-border)'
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
				...tooltipThemeSpec,
				'.cm-placeholder': {
					color: 'var(--ink2)',
					opacity: '0.8'
				}
			},
			{ dark: isDark }
		);
		return [tokenSyntaxExt, Prec.highest(bgOverride)];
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
		if (typeof document === 'undefined') return true;
		return document.documentElement.dataset.theme !== 'light';
	}

	let containerClass = $derived.by(() => {
		const base =
			surface === 'field'
				? 'flex flex-col overflow-hidden rounded-[9px] border border-line-subtle bg-recessed transition-[border-color,background-color,box-shadow] hover:border-line-interactive focus-within:border-line-focus focus-within:bg-field-hover'
				: surface === 'sheet'
					? 'flex flex-col overflow-hidden bg-panel'
					: 'flex flex-col overflow-hidden bg-transparent';
		return [base, extraClass].filter(Boolean).join(' ');
	});

	const singleLineFilter = EditorState.transactionFilter.of((tr) => {
		if (!tr.docChanged || tr.newDoc.lines <= 1) return tr;
		const collapsed = tr.newDoc.toString().replace(/\r?\n+/g, ' ');
		const anchor = Math.min(tr.newSelection.main.anchor, collapsed.length);
		const head = Math.min(tr.newSelection.main.head, collapsed.length);
		return [
			tr,
			{
				changes: { from: 0, to: tr.newDoc.length, insert: collapsed },
				selection: { anchor, head }
			}
		];
	});

	function buildAriaExt(label: string): Extension {
		return EditorView.contentAttributes.of({
			'aria-label': label,
			autocomplete: 'off',
			autocorrect: 'off',
			autocapitalize: 'off',
			spellcheck: 'false'
		});
	}

	onMount(() => {
		if (!hostEl) return;

		const setup = lineNumbers && !singleLine ? basicSetup : minimalSetup;

		view = new EditorView({
			state: EditorState.create({
				doc: value ?? '',
				extensions: [
					setup,
					tooltips({
						parent: document.body,
						tooltipSpace: (editorView) => {
							const docEl = editorView.dom.ownerDocument.documentElement;
							const margin = 8;
							return {
								top: margin,
								left: margin,
								right: Math.max(margin, docEl.clientWidth - margin),
								bottom: Math.max(margin, docEl.clientHeight - margin)
							};
						}
					}),
					Prec.highest(
						EditorView.domEventHandlers({
							keydown(e, editorView) {
								if (e.key === 'Escape' && completionStatus(editorView.state) !== null) {
									closeCompletion(editorView);
									e.preventDefault();
									e.stopPropagation();
									return true;
								}
								// Unbind CodeMirror's default Mod+Shift+K (deleteLine) so the app's Command Palette handles it
								if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === 'KeyK') {
									return true;
								}
								return false;
							}
						})
					),
					Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
					...(singleLine ? [singleLineFilter] : [keymap.of([indentWithTab])]),
					indentUnit.of(' '.repeat(Math.max(1, tabSize))),
					EditorState.tabSize.of(Math.max(1, tabSize)),
					ariaCompartment.of(buildAriaExt(ariaLabel)),
					themeCompartment.of(buildThemeExt(isDarkTheme(), compact, lineNumbers, singleLine)),
					langCompartment.of([]),
					readonlyCompartment.of([
						EditorState.readOnly.of(readonly),
						EditorView.editable.of(editable)
					]),
					wrappingCompartment.of(
						singleLine ? [] : lineWrapping ? EditorView.lineWrapping : []
					),
					...(singleLine ? [] : [EditorView.lineWrapping]),
					placeholderCompartment.of(placeholder ? cmPlaceholder(placeholder) : []),
					modEnterCompartment.of(buildModEnterExt(onModEnter)),
					extraExtensionsCompartment.of(extensions ?? []),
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

		onReady?.(view);

		void applyLanguageAsync(autoDetectedLanguage, filename);

		const observer = new MutationObserver(() => {
			if (!view) return;
			view.dispatch({
				effects: themeCompartment.reconfigure(
					buildThemeExt(isDarkTheme(), compact, lineNumbers, singleLine)
				)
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
		const nextLang = autoDetectedLanguage;
		const nextFilename = filename;
		if (!view) return;
		void applyLanguageAsync(nextLang, nextFilename);
	});

	$effect(() => {
		const nextReadonly = readonly;
		const nextEditable = editable;
		if (!view) return;
		view.dispatch({
			effects: readonlyCompartment.reconfigure([
				EditorState.readOnly.of(nextReadonly),
				EditorView.editable.of(nextEditable)
			])
		});
	});

	$effect(() => {
		const nextWrap = lineWrapping;
		const isSingle = singleLine;
		if (!view) return;
		view.dispatch({
			effects: wrappingCompartment.reconfigure(
				isSingle ? [] : nextWrap ? EditorView.lineWrapping : []
			)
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

	$effect(() => {
		const nextLabel = ariaLabel;
		if (!view) return;
		view.dispatch({
			effects: ariaCompartment.reconfigure(buildAriaExt(nextLabel))
		});
	});

	$effect(() => {
		const nextExts = extensions;
		if (!view) return;
		view.dispatch({
			effects: extraExtensionsCompartment.reconfigure(nextExts ?? [])
		});
	});
</script>

<div {id} bind:this={hostEl} class={containerClass}></div>
