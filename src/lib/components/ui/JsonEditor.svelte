<script lang="ts">
	import { onMount } from 'svelte';
	import {
		JSONEditor,
		Mode,
		isTextContent,
		type Content,
		type MenuButton,
		type MenuItem,
		type OnChangeStatus,
		type RenderMenuContext
	} from 'svelte-jsoneditor';

	interface Props {
		value: string;
		readOnly?: boolean;
		mode?: Mode;
		escapeUnicodeCharacters?: boolean;
		indentation?: number | string;
		ariaLabel?: string;
		class?: string;
		border?: boolean;
		onChange?: (text: string, hasErrors: boolean) => void;
	}

	let {
		value,
		readOnly = false,
		mode = $bindable<Mode>(Mode.tree),
		escapeUnicodeCharacters = $bindable(false),
		indentation = 2,
		ariaLabel = 'JSON editor',
		class: extraClass = '',
		border = true,
		onChange
	}: Props = $props();

	let mounted = $state(false);
	let content = $state<Content>({ text: '' });
	let lastEmittedText: string | null = null;

	onMount(() => {
		mounted = true;
	});

	function toEditorContent(raw: string): Content {
		const trimmed = raw.trim();
		if (!trimmed) return { text: '' };
		try {
			return { json: JSON.parse(raw) };
		} catch {
			return { text: raw };
		}
	}

	function serializeContent(next: Content): string {
		if (isTextContent(next)) {
			return next.text;
		}
		if (next.json === undefined) return '';
		try {
			return JSON.stringify(next.json, null, typeof indentation === 'number' ? indentation : 2);
		} catch {
			return '';
		}
	}

	$effect(() => {
		const incoming = value;
		if (incoming === lastEmittedText) return;
		lastEmittedText = incoming;
		content = toEditorContent(incoming);
	});

	function handleChange(
		updatedContent: Content,
		_previousContent: Content,
		status: OnChangeStatus
	) {
		content = updatedContent;
		const nextText = serializeContent(updatedContent);
		lastEmittedText = nextText;
		const hasErrors = Boolean(
			status.contentErrors &&
				('parseError' in status.contentErrors ||
					('validationErrors' in status.contentErrors &&
						status.contentErrors.validationErrors.length > 0))
		);
		onChange?.(nextText, hasErrors);
	}

	let handleRenderMenu = $derived.by(() => {
		const isEscaping = escapeUnicodeCharacters;
		return (items: MenuItem[], _context: RenderMenuContext): MenuItem[] => {
			const unicodeToggle: MenuButton = {
				type: 'button',
				text: '\\u',
				title: isEscaping
					? 'Escape Unicode characters: ON (click to show raw Unicode)'
					: 'Escape Unicode characters: OFF (click to escape \\uXXXX)',
				className: isEscaping
					? 'bench-jse-unicode-btn bench-jse-unicode-active'
					: 'bench-jse-unicode-btn',
				onClick: () => {
					escapeUnicodeCharacters = !escapeUnicodeCharacters;
				}
			};

			const hasSpace = items.some((item) => item.type === 'space');
			if (hasSpace) {
				return [...items, unicodeToggle];
			}
			return [...items, { type: 'space' }, unicodeToggle];
		};
	});
</script>

<div
	class="bench-jse flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--sheet)] text-[var(--ink)] antialiased {extraClass} {border ? "rounded-[var(--r2)] border border-[var(--line)]" : ""}"
>
	{#if mounted}
		<JSONEditor
			{content}
			{mode}
			{readOnly}
			{indentation}
			{escapeUnicodeCharacters}
			statusBar={false}
			mainMenuBar={true}
			navigationBar={true}
			{ariaLabel}
			onChangeMode={(nextMode) => (mode = nextMode)}
			onChange={handleChange}
			onRenderMenu={handleRenderMenu}
		/>
	{/if}
</div>

<style>
	.bench-jse {
		/* Typography */
		--jse-font-family: var(--font-sans);
		--jse-font-family-mono: var(--font-mono);
		--jse-font-size: 13px;
		--jse-font-size-mono: 13px;
		--jse-font-size-main-menu: 12px;
		--jse-font-size-text-mode-search: 13px;

		/* Core surfaces & text */
		--jse-theme: light;
		--jse-theme-color: var(--sheet-h);
		--jse-theme-color-highlight: var(--hover);
		--jse-background-color: var(--sheet);
		--jse-text-color: var(--ink);
		--jse-text-color-inverse: var(--acc-ink);
		--jse-menu-color: var(--ink2);
		--jse-main-border: none;

		/* Panels & navigation bar */
		--jse-panel-background: var(--sheet-h);
		--jse-panel-background-border: 1px solid var(--line);
		--jse-panel-color: var(--ink);
		--jse-panel-color-readonly: var(--ink2);
		--jse-panel-border: 1px solid var(--line);
		--jse-panel-button-color: var(--ink2);
		--jse-panel-button-background: transparent;
		--jse-panel-button-color-highlight: var(--ink);
		--jse-panel-button-background-highlight: var(--hover);
		--jse-navigation-bar-background: var(--sheet);
		--jse-navigation-bar-background-highlight: var(--hover);
		--jse-navigation-bar-dropdown-color: var(--ink);

		/* Context menu & tooltips */
		--jse-context-menu-background: var(--sheet);
		--jse-context-menu-background-highlight: var(--hover);
		--jse-context-menu-separator-color: var(--line);
		--jse-context-menu-color: var(--ink);
		--jse-context-menu-pointer-background: var(--sel);
		--jse-context-menu-pointer-background-highlight: var(--acc-soft);
		--jse-context-menu-pointer-color: var(--ink);
		--jse-tooltip-color: var(--tip-ink);
		--jse-tooltip-background: var(--tip-bg);
		--jse-tooltip-border: 1px solid var(--line);
		--jse-tooltip-action-button-color: var(--acc-ink);
		--jse-tooltip-action-button-background: var(--acc);

		/* JSON syntax tokens */
		--jse-key-color: var(--jk);
		--jse-value-color: var(--ink);
		--jse-value-color-number: var(--jn);
		--jse-value-color-boolean: var(--jb);
		--jse-value-color-null: var(--ink2);
		--jse-value-color-string: var(--js);
		--jse-value-color-url: var(--acc);
		--jse-delimiter-color: var(--ink2);
		--jse-edit-outline: 1.5px solid var(--acc);

		/* Selection, hover, collapsed badges & search */
		--jse-selection-background-color: var(--acc-soft);
		--jse-selection-background-inactive-color: var(--sel);
		--jse-hover-background-color: var(--hover);
		--jse-active-line-background-color: var(--hover);
		--jse-search-match-background-color: var(--hover);
		--jse-search-match-color: var(--acc-soft);
		--jse-search-match-outline: 1px solid var(--acc);
		--jse-search-match-active-color: var(--acc-soft);
		--jse-search-match-active-outline: 1.5px solid var(--acc);
		--jse-collapsed-items-background-color: var(--field);
		--jse-collapsed-items-selected-background-color: var(--acc-soft);
		--jse-collapsed-items-link-color: var(--ink2);
		--jse-collapsed-items-link-color-highlight: var(--acc);
		--jse-tag-background: var(--sel);
		--jse-tag-color: var(--ink2);

		/* Table mode */
		--jse-table-header-background: var(--sheet-h);
		--jse-table-header-background-highlight: var(--hover);
		--jse-table-row-odd-background: var(--field);

		/* Inputs, buttons & modals */
		--jse-input-background: var(--field);
		--jse-input-border: 1px solid var(--fline);
		--jse-button-background: var(--acc);
		--jse-button-background-highlight: var(--acc-h);
		--jse-button-color: var(--acc-ink);
		--jse-button-secondary-background: var(--field);
		--jse-button-secondary-background-highlight: var(--field-h);
		--jse-button-secondary-background-disabled: var(--field);
		--jse-button-secondary-color: var(--ink);
		--jse-a-color: var(--acc);
		--jse-a-color-highlight: var(--acc-h);
		--jse-modal-background: var(--sheet);
		--jse-modal-overlay-background: var(--scrim);
		--jse-modal-code-background: var(--field);
		--jse-error-color: var(--danger);
		--jse-warning-color: var(--put);
		--jse-info-color: var(--acc);

		/* Message banners (derived from Astrolabe semantic tokens) */
		--jse-message-error-background: color-mix(in srgb, var(--danger) 10%, var(--sheet));
		--jse-message-error-color: var(--danger);
		--jse-message-warning-background: color-mix(in srgb, var(--put) 11%, var(--sheet));
		--jse-message-warning-color: var(--put);
		--jse-message-success-background: color-mix(in srgb, var(--get) 10%, var(--sheet));
		--jse-message-success-color: var(--get);
		--jse-message-info-background: color-mix(in srgb, var(--acc) 10%, var(--sheet));
		--jse-message-info-color: var(--acc);
		--jse-message-action-background: color-mix(in srgb, currentColor 11%, transparent);
		--jse-message-action-background-highlight: color-mix(in srgb, currentColor 19%, transparent);

		/* Sizing & radii */
		--jse-menu-height: 40px;
		--jse-padding: 10px;
		--jse-box-shadow: var(--pop);
		--jse-border-radius: var(--r2);
	}

	:global(:root[data-theme='dark']) .bench-jse {
		--jse-theme: dark;
		--jse-message-error-background: color-mix(in srgb, var(--danger) 14%, var(--sheet));
		--jse-message-warning-background: color-mix(in srgb, var(--put) 14%, var(--sheet));
		--jse-message-success-background: color-mix(in srgb, var(--get) 13%, var(--sheet));
		--jse-message-info-background: color-mix(in srgb, var(--acc) 15%, var(--sheet));
		--jse-message-action-background: color-mix(in srgb, currentColor 14%, transparent);
		--jse-message-action-background-highlight: color-mix(in srgb, currentColor 22%, transparent);
	}

	/* Layout */
	.bench-jse :global(.jse-main) {
		flex: 1 1 auto;
		min-height: 0;
		height: 100%;
	}

	.bench-jse :global(.jse-contents) {
		border: 0;
		background: var(--sheet);
	}

	/* Main toolbar (shadcn toolbar + ghost buttons + segmented tabs) */
	.bench-jse :global(.jse-menu) {
		height: 40px;
		padding: 0 8px;
		gap: 3px;
		align-items: center;
		background: var(--sheet-h);
		border-bottom: 1px solid var(--line);
		box-shadow: none;
	}

	.bench-jse :global(.jse-menu .jse-button) {
		height: 28px;
		min-width: 28px;
		padding: 0 8px;
		border-radius: var(--r1);
		color: var(--ink2);
		font-size: 12px;
		font-weight: 500;
		letter-spacing: -0.01em;
		transition:
			background-color 140ms var(--ease),
			color 140ms var(--ease),
			box-shadow 140ms var(--ease),
			transform 100ms var(--ease);
	}

	.bench-jse :global(.jse-menu .jse-button:hover:not(:disabled)) {
		background: var(--hover);
		color: var(--ink);
	}

	.bench-jse :global(.jse-menu .jse-button:active:not(:disabled)) {
		transform: scale(0.97);
	}

	.bench-jse :global(.jse-menu .jse-button:focus-visible) {
		outline: 2px solid var(--acc);
		outline-offset: -2px;
	}

	.bench-jse :global(.jse-menu .jse-button:disabled) {
		opacity: 0.45;
	}

	/* Segmented mode tabs (Tree / Text / Table) matching Astrolabe SegmentedControl */
	.bench-jse :global(.jse-menu button.jse-button.jse-group-button) {
		width: auto;
		height: 26px;
		padding: 0 10px;
		margin: 0;
		border: 0;
		border-radius: 0;
		color: var(--ink2);
		background: var(--sel);
		font-size: 12px;
		font-weight: 500;
		text-transform: capitalize;
		box-shadow: none;
		transition:
			background-color 120ms var(--ease),
			color 120ms var(--ease),
			box-shadow 120ms var(--ease);
	}

	.bench-jse :global(.jse-menu button.jse-button.jse-group-button.jse-first) {
		margin-left: 0;
		padding-left: 11px;
		border-top-left-radius: var(--r1);
		border-bottom-left-radius: var(--r1);
	}

	.bench-jse :global(.jse-menu button.jse-button.jse-group-button.jse-last) {
		margin-right: 4px;
		padding-right: 11px;
		border-top-right-radius: var(--r1);
		border-bottom-right-radius: var(--r1);
	}

	.bench-jse :global(.jse-menu button.jse-button.jse-group-button:hover:not(.jse-selected)) {
		background: var(--sel);
		color: var(--ink);
	}

	.bench-jse :global(.jse-menu button.jse-button.jse-group-button.jse-selected) {
		position: relative;
		z-index: 1;
		background: var(--sheet);
		color: var(--ink);
		font-weight: 600;
		border-radius: var(--r1);
		box-shadow:
			inset 0 0 0 2px var(--sel),
			var(--elev-s);
	}

	.bench-jse :global(.jse-menu .jse-separator) {
		width: 1px;
		height: 16px;
		margin: 0 4px;
		background: var(--line);
		opacity: 1;
	}

	/* Unicode toggle button matching Astrolabe ToggleChip */
	.bench-jse :global(.jse-menu button.jse-button.bench-jse-unicode-btn) {
		width: auto;
		height: 24px;
		min-width: 0;
		padding: 0 8px;
		border-radius: var(--r1);
		background: var(--field);
		color: var(--ink2);
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: -0.02em;
		box-shadow: inset 0 0 0 1px var(--fline);
	}

	.bench-jse :global(.jse-menu button.jse-button.bench-jse-unicode-btn:hover) {
		background: var(--field-h);
		color: var(--ink);
	}

	.bench-jse :global(.jse-menu button.jse-button.bench-jse-unicode-btn.bench-jse-unicode-active) {
		background: var(--acc);
		color: var(--acc-ink);
		box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.12);
	}

	.bench-jse :global(.jse-menu button.jse-button.bench-jse-unicode-btn.bench-jse-unicode-active:hover) {
		background: var(--acc-h);
		color: var(--acc-ink);
	}

	.bench-jse :global(.jse-menu .jse-sort), .bench-jse :global(.jse-menu .jse-undo), .bench-jse :global(.jse-menu .jse-redo), .bench-jse :global(.jse-menu .jse-contextmenu) {
		display: none;
	}

	/* Navigation bar (shadcn Breadcrumb) */
	.bench-jse :global(.jse-navigation-bar) {
		height: 30px;
		padding: 0 8px;
		background: var(--sheet);
		color: var(--ink2);
		font-family: var(--font-mono);
		font-size: 11px;
		border-bottom: 1px solid var(--line);
		box-shadow: none;
		display: none;
	}

	.bench-jse :global(.jse-navigation-bar .jse-navigation-bar-button),
	.bench-jse :global(.jse-navigation-bar .jse-navigation-bar-item) {
		border-radius: var(--r1);
		transition:
			background-color 140ms var(--ease),
			color 140ms var(--ease);
	}

	.bench-jse :global(.jse-navigation-bar .jse-navigation-bar-button:hover),
	.bench-jse :global(.jse-navigation-bar .jse-navigation-bar-item:hover) {
		background: var(--hover);
		color: var(--ink);
	}

	/* Search box & inline inputs (shadcn Input) */
	.bench-jse :global(.jse-search-box) {
		padding: 6px 8px;
		gap: 6px;
		background: var(--sheet);
		border: 1px solid var(--line);
		border-radius: var(--r2);
		box-shadow: var(--pop);
	}

	.bench-jse :global(.jse-search-box input),
	.bench-jse :global(.jse-modal input),
	.bench-jse :global(.jse-modal select),
	.bench-jse :global(.jse-modal textarea) {
		border-radius: var(--r1);
		border: 1px solid var(--fline);
		background: var(--field);
		color: var(--ink);
		font-size: 13px;
		transition:
			border-color 140ms var(--ease),
			box-shadow 140ms var(--ease);
	}

	.bench-jse :global(.jse-search-box input:focus),
	.bench-jse :global(.jse-modal input:focus),
	.bench-jse :global(.jse-modal select:focus),
	.bench-jse :global(.jse-modal textarea:focus) {
		outline: none;
		border-color: var(--acc);
		box-shadow: 0 0 0 1px var(--acc);
	}

	.bench-jse :global(.jse-search-box button) {
		border-radius: var(--r1);
		transition:
			background-color 140ms var(--ease),
			color 140ms var(--ease);
	}

	/* Context menus & navigation dropdowns (shadcn DropdownMenu / ContextMenu) */
	.bench-jse :global(.jse-contextmenu),
	.bench-jse :global(.jse-navigation-bar-dropdown) {
		padding: 4px;
		background: var(--sheet);
		border: 1px solid var(--line);
		border-radius: var(--r2);
		box-shadow: var(--pop);
		animation: bench-jse-pop 140ms var(--ease);
	}

	.bench-jse :global(.jse-contextmenu button) {
		border-radius: var(--r1);
		font-size: 13px;
		font-weight: 400;
		transition:
			background-color 120ms var(--ease),
			color 120ms var(--ease);
	}

	.bench-jse :global(.jse-contextmenu .jse-separator) {
		background: var(--line);
		margin: 4px 0;
	}

	/* Tree mode nodes & badges */
	.bench-jse :global(.jse-tree-mode .jse-tag),
	.bench-jse :global(.jse-tree-mode .jse-collapsed-items) {
		border-radius: var(--r1);
		font-size: 11px;
		font-weight: 500;
	}

	/* Text mode (CodeMirror gutters) */
	.bench-jse :global(.jse-text-mode .cm-gutters) {
		background: var(--sheet);
		border-right: 1px solid var(--line);
		color: var(--ink2);
	}

	/* Table mode (shadcn Table) */
	.bench-jse :global(.jse-table-mode table) {
		border-collapse: collapse;
		font-size: 13px;
	}

	.bench-jse :global(.jse-table-mode th) {
		background: var(--sheet-h);
		color: var(--ink2);
		font-size: 12px;
		font-weight: 500;
		border-bottom: 1px solid var(--line);
	}

	.bench-jse :global(.jse-table-mode td) {
		border-bottom: 1px solid var(--line);
	}

	/* Modals (shadcn Dialog) */
	.bench-jse :global(.jse-modal) {
		background: var(--sheet);
		border: 1px solid var(--line);
		border-radius: var(--r2);
		box-shadow: var(--pop);
		overflow: hidden;
		animation: bench-jse-pop 150ms var(--ease);
	}

	.bench-jse :global(.jse-modal .jse-header) {
		background: var(--sheet);
		color: var(--ink);
		font-weight: 600;
		border-bottom: 1px solid var(--line);
	}

	.bench-jse :global(.jse-modal .jse-actions button) {
		height: 32px;
		padding: 0 12px;
		border-radius: var(--r1);
		font-size: 13px;
		font-weight: 500;
		transition:
			background-color 140ms var(--ease),
			color 140ms var(--ease),
			transform 100ms var(--ease);
	}

	.bench-jse :global(.jse-modal .jse-actions button:active:not(:disabled)) {
		transform: scale(0.98);
	}

	.bench-jse :global(.jse-modal .jse-actions button.jse-secondary) {
		border: 1px solid var(--fline);
	}

	/* Status / error banners */
	.bench-jse :global(.jse-message) {
		padding: 6px 10px;
		gap: 8px;
		font-size: 12px;
		font-weight: 500;
		line-height: 1.4;
		border-top: 1px solid color-mix(in srgb, currentColor 22%, var(--line));
	}

	.bench-jse :global(.jse-message .jse-actions) {
		gap: 6px;
	}

	.bench-jse :global(.jse-message .jse-actions button.jse-action) {
		height: 24px;
		padding: 0 9px;
		border-radius: var(--r1);
		color: currentColor;
		font-size: 11.5px;
		font-weight: 500;
		box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 24%, transparent);
		transition:
			background-color 140ms var(--ease),
			transform 100ms var(--ease);
	}

	.bench-jse :global(.jse-message .jse-actions button.jse-action:active:not(:disabled)) {
		transform: scale(0.97);
	}

	@keyframes bench-jse-pop {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
		to {
			opacity: 1;
			transform: scale(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.bench-jse :global(.jse-contextmenu),
		.bench-jse :global(.jse-navigation-bar-dropdown),
		.bench-jse :global(.jse-modal) {
			animation: none;
		}
	}
</style>