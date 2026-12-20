<script lang="ts">
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { ThemeBase, ThemePalette, ThemeSyntax, UserTheme } from '$lib/types/theme';
	import {
		BUILT_IN_THEMES,
		exportThemeJson,
		isReservedThemeId,
		isSafeCssValue,
		sanitizeThemeId,
		validateAndNormalizeTheme
	} from '$lib/utils/themes';
	import { untrack } from 'svelte';
	import type { TransitionConfig } from 'svelte/transition';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		ConfirmModal,
		Field,
		Input,
		SegmentedControl,
		StatusNotice,
		type SegmentedItem
	} from './ui';
	import { easeDrawer } from './ui/transitions';

	interface Props {
		store: WorkspaceStore;
		mode: 'create' | 'edit';
		initialTheme: UserTheme | null;
		onClose: () => void;
		onBackToSettings?: () => void;
		onSaved?: (theme: UserTheme) => void;
	}

	let { store, mode, initialTheme, onClose, onBackToSettings, onSaved }: Props = $props();

	function drawerSlide(_node: Element, { duration = 260 }: { duration?: number } = {}): TransitionConfig {
		const reduced =
			typeof window !== 'undefined' &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (reduced) {
			return {
				duration: 120,
				css: (t) => `opacity: ${t};`
			};
		}
		return {
			duration,
			easing: easeDrawer,
			css: (t) => `transform: translate3d(${(1 - t) * 104}%, 0, 0);`
		};
	}

	let saving = $state<boolean>(false);
	let errorMsg = $state<string>('');
	let confirmingDiscard = $state<boolean>(false);
	let syntaxOpen = $state<boolean>(false);
	let jsonPreviewOpen = $state<boolean>(false);
	let copiedJson = $state<boolean>(false);

	const baseItems: SegmentedItem[] = [
		{ id: 'dark', label: 'Dark' },
		{ id: 'light', label: 'Light' }
	];

	const surfaceFields: { key: keyof ThemePalette; label: string }[] = [
		{ key: 'canvas', label: 'Canvas' },
		{ key: 'surface', label: 'Surface' },
		{ key: 'panel', label: 'Panel' },
		{ key: 'recessed', label: 'Recessed' },
		{ key: 'elevated', label: 'Elevated' }
	];

	const textFields: { key: keyof ThemePalette; label: string }[] = [
		{ key: 'ink', label: 'Primary ink' },
		{ key: 'inkStrong', label: 'Strong ink' },
		{ key: 'inkMuted', label: 'Muted ink' },
		{ key: 'inkSubtle', label: 'Subtle ink' }
	];

	const semanticFields: { key: keyof ThemePalette; label: string }[] = [
		{ key: 'accent', label: 'Accent' },
		{ key: 'accentInk', label: 'Accent ink' },
		{ key: 'success', label: 'Success' },
		{ key: 'warn', label: 'Warning' },
		{ key: 'info', label: 'Info' },
		{ key: 'danger', label: 'Danger' }
	];

	const syntaxFields: { key: keyof ThemeSyntax; label: string }[] = [
		{ key: 'keyword', label: 'Keyword' },
		{ key: 'string', label: 'String' },
		{ key: 'number', label: 'Number' },
		{ key: 'property', label: 'Property' },
		{ key: 'function', label: 'Function' },
		{ key: 'type', label: 'Type' },
		{ key: 'comment', label: 'Comment' },
		{ key: 'operator', label: 'Operator' }
	];

	function buildInitialDraft(
		source: UserTheme | null,
		editMode: 'create' | 'edit'
	): {
		id: string;
		name: string;
		author: string;
		base: ThemeBase;
		colors: Record<keyof ThemePalette, string>;
		syntax: Record<keyof ThemeSyntax, string>;
		overrides?: Record<string, string>;
	} {
		const isEdit = editMode === 'edit' && source && !source.builtIn;
		const base: ThemeBase = source?.base ?? 'dark';
		const name = isEdit
			? source.name
			: source
				? `${source.name} Copy`
				: 'Custom Theme';
		const id = isEdit ? source.id : sanitizeThemeId(name) || 'custom-theme';
		const colors: Record<keyof ThemePalette, string> = {
			canvas: source?.colors.canvas ?? '',
			surface: source?.colors.surface ?? '',
			panel: source?.colors.panel ?? '',
			recessed: source?.colors.recessed ?? '',
			elevated: source?.colors.elevated ?? '',
			ink: source?.colors.ink ?? '',
			inkStrong: source?.colors.inkStrong ?? '',
			inkMuted: source?.colors.inkMuted ?? '',
			inkSubtle: source?.colors.inkSubtle ?? '',
			accent: source?.colors.accent ?? '',
			accentInk: source?.colors.accentInk ?? '',
			success: source?.colors.success ?? '',
			warn: source?.colors.warn ?? '',
			info: source?.colors.info ?? '',
			danger: source?.colors.danger ?? ''
		};
		const syntax: Record<keyof ThemeSyntax, string> = {
			keyword: source?.syntax?.keyword ?? '',
			string: source?.syntax?.string ?? '',
			number: source?.syntax?.number ?? '',
			property: source?.syntax?.property ?? '',
			function: source?.syntax?.function ?? '',
			type: source?.syntax?.type ?? '',
			comment: source?.syntax?.comment ?? '',
			operator: source?.syntax?.operator ?? ''
		};
		return {
			id,
			name,
			author: isEdit ? (source.author ?? '') : '',
			base,
			colors,
			syntax,
			overrides: source?.overrides ? { ...source.overrides } : undefined
		};
	}

	const initialDraft = untrack(() => buildInitialDraft(initialTheme, mode));
	const initialSnapshot = JSON.stringify(initialDraft);

	let draftId = $state<string>(initialDraft.id);
	let idTouched = $state<boolean>(untrack(() => mode === 'edit'));
	let draftName = $state<string>(initialDraft.name);
	let draftAuthor = $state<string>(initialDraft.author);
	let draftBase = $state<ThemeBase>(initialDraft.base);
	let draftColors = $state<Record<keyof ThemePalette, string>>({ ...initialDraft.colors });
	let draftSyntax = $state<Record<keyof ThemeSyntax, string>>({ ...initialDraft.syntax });
	const preservedOverrides = initialDraft.overrides;

	let baseDefaults = $derived(
		BUILT_IN_THEMES.find((t) => t.id === (draftBase === 'light' ? 'obsidian-light' : 'obsidian'))!
	);

	function isInvalidColor(val: string): boolean {
		const trimmed = val.trim();
		if (!trimmed) return false;
		if (!isSafeCssValue(trimmed)) return true;
		if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
			return !CSS.supports('color', trimmed);
		}
		return false;
	}

	let invalidTokenCount = $derived.by(() => {
		let count = 0;
		for (const v of Object.values(draftColors)) {
			if (isInvalidColor(v)) count++;
		}
		for (const v of Object.values(draftSyntax)) {
			if (isInvalidColor(v)) count++;
		}
		return count;
	});

	function buildCandidateTheme(previewId?: string): UserTheme {
		const colors: ThemePalette = {};
		for (const [k, v] of Object.entries(draftColors) as [keyof ThemePalette, string][]) {
			const trimmed = v.trim();
			if (trimmed && !isInvalidColor(trimmed)) {
				colors[k] = trimmed;
			}
		}
		const syntax: ThemeSyntax = {};
		for (const [k, v] of Object.entries(draftSyntax) as [keyof ThemeSyntax, string][]) {
			const trimmed = v.trim();
			if (trimmed && !isInvalidColor(trimmed)) {
				syntax[k] = trimmed;
			}
		}
		return {
			id: previewId ?? (sanitizeThemeId(draftId || draftName) || 'custom-theme'),
			name: draftName.trim() || 'Untitled Theme',
			...(draftAuthor.trim() ? { author: draftAuthor.trim() } : {}),
			base: draftBase,
			colors,
			...(Object.keys(syntax).length > 0 ? { syntax } : {}),
			...(preservedOverrides ? { overrides: preservedOverrides } : {})
		};
	}

	let currentJson = $derived(exportThemeJson(buildCandidateTheme()));

	let dirty = $derived(
		JSON.stringify({
			id: draftId,
			name: draftName,
			author: draftAuthor,
			base: draftBase,
			colors: draftColors,
			syntax: draftSyntax,
			overrides: preservedOverrides
		}) !== initialSnapshot
	);

	let pendingCloseAction: (() => void) | null = null;

	// Only push live preview once the user edits a token (avoids a full-DOM :root style recalc during the enter animation)
	$effect(() => {
		if (!dirty) {
			store.previewTheme = null;
			return;
		}
		const candidate = buildCandidateTheme('__theme-preview__');
		store.previewTheme = candidate;
	});

	// Always clear preview when the drawer unmounts
	$effect(() => {
		return () => {
			store.previewTheme = null;
		};
	});

	function clearError() {
		if (errorMsg) errorMsg = '';
	}

	function handleNameInput(val: string) {
		clearError();
		draftName = val;
		if (mode === 'create' && !idTouched) {
			draftId = sanitizeThemeId(val) || 'custom-theme';
		}
	}

	function requestClose(afterClose: () => void = onClose) {
		if (dirty) {
			pendingCloseAction = afterClose;
			confirmingDiscard = true;
			return;
		}
		store.previewTheme = null;
		afterClose();
	}

	function handleKeydown(ev: KeyboardEvent) {
		if (ev.key === 'Escape' && !confirmingDiscard) {
			ev.preventDefault();
			ev.stopPropagation();
			requestClose();
		}
	}

	async function copyJson() {
		try {
			await navigator.clipboard.writeText(currentJson);
			copiedJson = true;
			setTimeout(() => (copiedJson = false), 1600);
		} catch {
			// clipboard unavailable
		}
	}

	async function handleSave() {
		errorMsg = '';
		if (invalidTokenCount > 0) {
			errorMsg = `Fix ${invalidTokenCount} invalid color ${invalidTokenCount === 1 ? 'value' : 'values'} highlighted in red before saving.`;
			return;
		}
		const candidate = buildCandidateTheme();
		if (isReservedThemeId(candidate.id)) {
			errorMsg = `File ID "${candidate.id}" is reserved by a built-in scheme. Choose a different ID.`;
			return;
		}
		const validated = validateAndNormalizeTheme(candidate);
		if (!validated.ok) {
			errorMsg = validated.error;
			return;
		}
		saving = true;
		try {
			const res = await store.saveCustomTheme(validated.theme);
			if (!res.ok || !res.theme) {
				errorMsg = res.error || 'Failed to save theme.';
				return;
			}
			store.previewTheme = null;
			await store.setCustomTheme(res.theme.id);
			onSaved?.(res.theme);
			onClose();
		} finally {
			saving = false;
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<aside
	aria-label={mode === 'edit' ? `Edit ${initialTheme?.name ?? 'theme'}` : 'New color theme'}
	in:drawerSlide|global={{ duration: 280 }}
	out:drawerSlide|global={{ duration: 200 }}
	onoutrostart={(e) => e.currentTarget.classList.add('pointer-events-none')}
	class="fixed inset-y-2.5 right-2.5 z-40 flex w-[460px] max-w-[94vw] flex-col overflow-hidden rounded-lg border border-line-overlay bg-surface-float shadow-[-20px_0_48px_rgba(0,0,0,0.45),0_0_0_1px_var(--border-overlay)] will-change-transform"
>
	<!-- Header -->
	<header class="flex flex-none items-start justify-between gap-2 border-b border-line bg-panel px-4 py-3">
		<div class="flex min-w-0 items-start gap-2">
			{#if onBackToSettings}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					class="mt-0.5 shrink-0"
					aria-label="Back to Settings"
					tooltip="Back to Settings"
					onclick={() => requestClose(onBackToSettings)}
				>
					<PhIcon name="arrow-left" size={15} />
				</Button>
			{/if}
			<div class="min-w-0">
				<h2 class="truncate text-sm font-semibold text-ink-strong">
					{mode === 'edit' ? `Edit "${initialTheme?.name ?? 'Theme'}"` : 'New Color Theme'}
				</h2>
				<p class="mt-0.5 text-[11px] text-ink-muted">
					Paste color values (hex, rgb, oklch) — empty fields inherit from Base.
				</p>
			</div>
		</div>
		<Button
			variant="ghost"
			size="sm"
			iconOnly
			aria-label="Close theme editor"
			tooltip="Close"
			onclick={() => requestClose()}
		>
			<PhIcon name="x" size={16} />
		</Button>
	</header>

	<!-- Scrollable Body -->
	<div class="flex min-h-0 flex-1 flex-col gap-5 overflow-auto p-4">
		<!-- Metadata (compact 2x2 grid) -->
		<div class="grid grid-cols-2 gap-3">
			<Field label="Theme name">
				<Input
					size="sm"
					value={draftName}
					placeholder="Gruvbox Dark"
					oninput={(e: Event) => handleNameInput((e.currentTarget as HTMLInputElement).value)}
				/>
			</Field>
			<Field label="File ID">
				<div class="flex items-center gap-1">
					<Input
						size="sm"
						mono
						class="min-w-0 flex-1"
						disabled={mode === 'edit'}
						value={draftId}
						placeholder="gruvbox-dark"
						oninput={(e: Event) => {
							clearError();
							idTouched = true;
							draftId = (e.currentTarget as HTMLInputElement).value;
						}}
					/>
					<span class="shrink-0 font-mono text-[11px] text-ink-subtle">.json</span>
				</div>
			</Field>
			<Field label="Author (optional)">
				<Input
					size="sm"
					value={draftAuthor}
					placeholder="Credit or your name"
					oninput={(e: Event) => {
						clearError();
						draftAuthor = (e.currentTarget as HTMLInputElement).value;
					}}
				/>
			</Field>
			<Field label="Base">
				<SegmentedControl
					items={baseItems}
					value={draftBase}
					ariaLabel="Base appearance"
					onChange={(id) => {
						clearError();
						draftBase = id as ThemeBase;
					}}
				/>
			</Field>
		</div>

		<!-- Surfaces -->
		<section class="border-t border-line pt-4">
			<div class="mb-2.5 text-xs font-semibold text-ink-strong">Surfaces</div>
			<div class="grid grid-cols-2 gap-2.5">
				{#each surfaceFields as field (field.key)}
					{@const val = draftColors[field.key]}
					{@const invalid = isInvalidColor(val)}
					{@const fallback = baseDefaults.colors[field.key] ?? ''}
					<label class="flex flex-col gap-1">
						<span class="flex items-center justify-between text-[11px] font-medium text-ink-muted">
							<span>{field.label}</span>
							{#if invalid}
								<span class="text-[10px] text-danger">Invalid</span>
							{/if}
						</span>
						<div class="flex items-center gap-1.5">
							<span
								class="h-6 w-6 shrink-0 rounded-md border {invalid ? 'border-danger' : 'border-line'}"
								style:background-color={invalid ? 'transparent' : val.trim() || fallback}
								aria-hidden="true"
							></span>
							<Input
								size="sm"
								mono
								class="min-w-0 flex-1 {invalid ? 'border-danger focus-visible:border-danger' : ''}"
								value={val}
								placeholder={fallback}
								oninput={(e: Event) => {
									clearError();
									draftColors[field.key] = (e.currentTarget as HTMLInputElement).value;
								}}
							/>
						</div>
					</label>
				{/each}
			</div>
		</section>

		<!-- Text -->
		<section class="border-t border-line pt-4">
			<div class="mb-2.5 text-xs font-semibold text-ink-strong">Text</div>
			<div class="grid grid-cols-2 gap-2.5">
				{#each textFields as field (field.key)}
					{@const val = draftColors[field.key]}
					{@const invalid = isInvalidColor(val)}
					{@const fallback = baseDefaults.colors[field.key] ?? ''}
					<label class="flex flex-col gap-1">
						<span class="flex items-center justify-between text-[11px] font-medium text-ink-muted">
							<span>{field.label}</span>
							{#if invalid}
								<span class="text-[10px] text-danger">Invalid</span>
							{/if}
						</span>
						<div class="flex items-center gap-1.5">
							<span
								class="h-6 w-6 shrink-0 rounded-md border {invalid ? 'border-danger' : 'border-line'}"
								style:background-color={invalid ? 'transparent' : val.trim() || fallback}
								aria-hidden="true"
							></span>
							<Input
								size="sm"
								mono
								class="min-w-0 flex-1 {invalid ? 'border-danger focus-visible:border-danger' : ''}"
								value={val}
								placeholder={fallback}
								oninput={(e: Event) => {
									clearError();
									draftColors[field.key] = (e.currentTarget as HTMLInputElement).value;
								}}
							/>
						</div>
					</label>
				{/each}
			</div>
		</section>

		<!-- Accents & Semantic -->
		<section class="border-t border-line pt-4">
			<div class="mb-2.5 text-xs font-semibold text-ink-strong">Accents & Semantic</div>
			<div class="grid grid-cols-2 gap-2.5">
				{#each semanticFields as field (field.key)}
					{@const val = draftColors[field.key]}
					{@const invalid = isInvalidColor(val)}
					{@const fallback = baseDefaults.colors[field.key] ?? ''}
					<label class="flex flex-col gap-1">
						<span class="flex items-center justify-between text-[11px] font-medium text-ink-muted">
							<span>{field.label}</span>
							{#if invalid}
								<span class="text-[10px] text-danger">Invalid</span>
							{/if}
						</span>
						<div class="flex items-center gap-1.5">
							<span
								class="h-6 w-6 shrink-0 rounded-md border {invalid ? 'border-danger' : 'border-line'}"
								style:background-color={invalid ? 'transparent' : val.trim() || fallback}
								aria-hidden="true"
							></span>
							<Input
								size="sm"
								mono
								class="min-w-0 flex-1 {invalid ? 'border-danger focus-visible:border-danger' : ''}"
								value={val}
								placeholder={fallback}
								oninput={(e: Event) => {
									clearError();
									draftColors[field.key] = (e.currentTarget as HTMLInputElement).value;
								}}
							/>
						</div>
					</label>
				{/each}
			</div>
		</section>

		<!-- Collapsible Syntax -->
		<section class="border-t border-line pt-3">
			<button
				type="button"
				class="flex w-full items-center justify-between rounded-r1 px-1 py-1 text-left text-xs font-semibold text-ink-strong transition-transform duration-150 ease-ui hover:text-ink active:scale-[0.99]"
				aria-expanded={syntaxOpen}
				onclick={() => (syntaxOpen = !syntaxOpen)}
			>
				<span>Syntax tokens <span class="font-normal text-ink-subtle">(8 optional)</span></span>
				<PhIcon
					name="caret-right"
					size={14}
					class="text-ink-muted transition-transform duration-150 ease-ui {syntaxOpen ? 'rotate-90' : ''}"
				/>
			</button>
			{#if syntaxOpen}
				<div class="mt-2.5 grid grid-cols-2 gap-2.5">
					{#each syntaxFields as field (field.key)}
						{@const val = draftSyntax[field.key]}
						{@const invalid = isInvalidColor(val)}
						{@const fallback = baseDefaults.syntax?.[field.key] ?? ''}
						<label class="flex flex-col gap-1">
							<span class="flex items-center justify-between text-[11px] font-medium text-ink-muted">
								<span>{field.label}</span>
								{#if invalid}
									<span class="text-[10px] text-danger">Invalid</span>
								{/if}
							</span>
							<div class="flex items-center gap-1.5">
								<span
									class="h-6 w-6 shrink-0 rounded-md border {invalid ? 'border-danger' : 'border-line'}"
									style:background-color={invalid ? 'transparent' : val.trim() || fallback}
									aria-hidden="true"
								></span>
								<Input
									size="sm"
									mono
									class="min-w-0 flex-1 {invalid ? 'border-danger focus-visible:border-danger' : ''}"
									value={val}
									placeholder={fallback}
									oninput={(e: Event) => {
										clearError();
										draftSyntax[field.key] = (e.currentTarget as HTMLInputElement).value;
									}}
								/>
							</div>
						</label>
					{/each}
				</div>
			{/if}
		</section>

		<!-- Collapsible JSON Schema Preview -->
		<section class="border-t border-line pt-3">
			<div class="flex items-center justify-between gap-2">
				<button
					type="button"
					class="flex flex-1 items-center gap-1.5 rounded-r1 px-1 py-1 text-left text-xs font-semibold text-ink-strong transition-transform duration-150 ease-ui hover:text-ink active:scale-[0.99]"
					aria-expanded={jsonPreviewOpen}
					onclick={() => (jsonPreviewOpen = !jsonPreviewOpen)}
				>
					<PhIcon
						name="caret-right"
						size={14}
						class="text-ink-muted transition-transform duration-150 ease-ui {jsonPreviewOpen ? 'rotate-90' : ''}"
					/>
					<span>Generated JSON</span>
				</button>
				<Button variant="ghost" size="xs" onclick={copyJson}>
					<PhIcon name={copiedJson ? 'check' : 'copy'} size={13} />
					{copiedJson ? 'Copied' : 'Copy JSON'}
				</Button>
			</div>
			{#if jsonPreviewOpen}
				<pre
					class="mt-2 max-h-56 overflow-auto rounded-r2 border border-line-subtle bg-recessed p-3 font-mono text-[11.5px] leading-relaxed text-ink-muted">{currentJson}</pre>
			{/if}
		</section>
	</div>

	<!-- Pinned Error Banner (never scrolled off-screen) -->
	{#if errorMsg}
		<div class="flex-none border-t border-line px-4 pt-3">
			<StatusNotice tone="error" compact>{errorMsg}</StatusNotice>
		</div>
	{/if}

	<!-- Footer -->
	<footer class="flex flex-none items-center justify-between gap-2 border-t border-line bg-panel px-4 py-3">
		<span class="truncate font-mono text-[11px] text-ink-subtle">
			{sanitizeThemeId(draftId || draftName) || 'custom-theme'}.json
		</span>
		<div class="flex shrink-0 items-center gap-2">
			<Button variant="ghost" onclick={() => requestClose()}>Cancel</Button>
			<Button variant="primary" disabled={saving} onclick={handleSave}>
				{saving ? 'Saving…' : 'Save & apply'}
			</Button>
		</div>
	</footer>
</aside>

<ConfirmModal
	open={confirmingDiscard}
	danger
	title="Discard theme changes?"
	message="Your unsaved token edits will be lost and the previous theme will be restored."
	confirmLabel="Discard"
	onCancel={() => {
		confirmingDiscard = false;
		pendingCloseAction = null;
	}}
	onConfirm={() => {
		confirmingDiscard = false;
		store.previewTheme = null;
		const next = pendingCloseAction ?? onClose;
		pendingCloseAction = null;
		next();
	}}
/>
