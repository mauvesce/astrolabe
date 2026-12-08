<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { DbExplorerRowRecord, DbExplorerValueFormat } from '$lib/types/db-explorer';
	import {
		decodeJwtParts,
		inferValueFormat,
		isLongOrStructuredValue
	} from '$lib/utils/db-explorer-engine';
	import JsonTreeNode from '../JsonTreeNode.svelte';
	import PhIcon from '../PhIcon.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from '../ui/transitions';
	import {
		Button,
		CodeMirror,
		Input,
		Modal,
		SearchInput,
		SegmentedControl,
		Select,
		StatusNotice,
		type CodeMirrorLanguage,
		type SelectOption
	} from '../ui';

	interface Props {
		explorer: DbExplorerStore;
	}

	let { explorer }: Props = $props();

	let insp = $derived(explorer.inspector);
	let tab = $derived(explorer.tabs.find((t) => t.id === insp.tabId));
	let allRows = $derived.by((): DbExplorerRowRecord[] => {
		if (!tab?.result) return [];
		return [...tab.insertedRows, ...tab.result.rows];
	});
	let rowIndex = $derived(allRows.findIndex((r) => r.__rowKey === insp.rowKey));
	let activeRow = $derived(rowIndex >= 0 ? allRows[rowIndex] : undefined);
	let columns = $derived(tab?.result?.columns ?? []);
	let editable = $derived(Boolean(tab?.result?.editable));

	let activeColumnName = $derived(insp.column || columns[0]?.name || '');
	let activeColDef = $derived(columns.find((c) => c.name === activeColumnName));

	function getCellValue(colName: string): unknown {
		if (!tab || !activeRow) return null;
		const staged = tab.cellEdits[activeRow.__rowKey]?.[colName];
		if (staged !== undefined) return staged.newValue;
		return activeRow[colName];
	}

	let rawFieldValue = $derived(getCellValue(activeColumnName));

	// Format selector & editor draft
	let formatChoice = $state<DbExplorerValueFormat>('auto');
	let fieldViewMode = $state<'structured' | 'editor'>('structured');
	let draftText = $state<string>('');
	let draftIsNull = $state<boolean>(false);
	let jsonFilter = $state<string>('');
	let expandSignal = $state<number>(0);
	let validationError = $state<string | null>(null);

	let inferredFormat = $derived(inferValueFormat(rawFieldValue));
	let effectiveFormat = $derived(formatChoice === 'auto' ? inferredFormat : formatChoice);

	// Sync draft whenever inspected cell changes
	$effect(() => {
		const _rk = insp.rowKey;
		const _col = activeColumnName;
		const _open = insp.open;
		void _rk;
		void _col;
		void _open;
		const val = rawFieldValue;
		draftIsNull = val === null || val === undefined;
		if (draftIsNull) {
			draftText = '';
		} else if (typeof val === 'object') {
			draftText = JSON.stringify(val, null, 2);
		} else {
			const s = String(val);
			if (inferValueFormat(s) === 'json') {
				try {
					draftText = JSON.stringify(JSON.parse(s), null, 2);
				} catch {
					draftText = s;
				}
			} else {
				draftText = s;
			}
		}
		formatChoice = 'auto';
		validationError = null;
		fieldViewMode = inferValueFormat(val) === 'json' || inferValueFormat(val) === 'jwt' ? 'structured' : 'editor';
	});

	let parsedJson = $derived.by(() => {
		if (effectiveFormat !== 'json' || draftIsNull) return null;
		try {
			return JSON.parse(draftText);
		} catch {
			return null;
		}
	});

	let decodedJwt = $derived.by(() => {
		if (effectiveFormat !== 'jwt' || draftIsNull) return null;
		return decodeJwtParts(draftText);
	});

	let cmLanguage = $derived.by((): CodeMirrorLanguage => {
		if (effectiveFormat === 'json') return 'json';
		if (effectiveFormat === 'xml' || effectiveFormat === 'html') return 'xml';
		if (effectiveFormat === 'yaml') return 'yaml';
		if (effectiveFormat === 'sql') return 'sql';
		return 'text';
	});

	const formatOptions: SelectOption[] = [
		{ value: 'auto', label: 'Auto-detect' },
		{ value: 'json', label: 'JSON', mono: true },
		{ value: 'xml', label: 'XML', mono: true },
		{ value: 'jwt', label: 'JWT Token', mono: true },
		{ value: 'yaml', label: 'YAML', mono: true },
		{ value: 'sql', label: 'SQL', mono: true },
		{ value: 'html', label: 'HTML', mono: true },
		{ value: 'text', label: 'Plain text' }
	];

	function formatPretty() {
		if (effectiveFormat === 'json') {
			try {
				draftText = JSON.stringify(JSON.parse(draftText), null, 2);
				validationError = null;
			} catch (e) {
				validationError = e instanceof Error ? e.message : 'Invalid JSON';
			}
		}
	}

	function formatMinify() {
		if (effectiveFormat === 'json') {
			try {
				draftText = JSON.stringify(JSON.parse(draftText));
				validationError = null;
			} catch (e) {
				validationError = e instanceof Error ? e.message : 'Invalid JSON';
			}
		}
	}

	function applyFieldChanges() {
		if (!tab || !activeRow || !editable) return;
		if (!draftIsNull && effectiveFormat === 'json') {
			try {
				JSON.parse(draftText);
				validationError = null;
			} catch (e) {
				validationError = e instanceof Error ? e.message : 'Invalid JSON syntax';
				return;
			}
		}
		explorer.stageCellEdit(tab.id, activeRow.__rowKey, activeColumnName, draftIsNull ? null : draftText);
		explorer.showToast(`Updated ${activeColumnName}`, 'success');
	}

	function stepRow(delta: -1 | 1) {
		const nextIdx = rowIndex + delta;
		if (nextIdx >= 0 && nextIdx < allRows.length) {
			explorer.inspector.rowKey = allRows[nextIdx].__rowKey;
		}
	}

	async function copyDraft() {
		try {
			await navigator.clipboard?.writeText(draftIsNull ? 'NULL' : draftText);
			explorer.showToast('Copied to clipboard', 'info');
		} catch {
			// ignore
		}
	}

	function close() {
		explorer.inspector.open = false;
		explorer.inspector.fullScreen = false;
	}
</script>

{#snippet inspectorBody()}
	{#if !tab || !activeRow}
		<div class="flex flex-1 items-center justify-center p-6 text-xs text-ink-muted">
			Select a cell or row to inspect.
		</div>
	{:else}
		<!-- Header bar -->
		<div class="flex flex-none flex-wrap items-center justify-between gap-2 px-3 py-2 shadow-inset-line">
			<div class="flex min-w-0 items-center gap-2">
				<SegmentedControl
					size="sm"
					ariaLabel="Inspector mode"
					items={[
						{ id: 'field', label: 'Field' },
						{ id: 'record', label: 'Full Row' }
					]}
					value={insp.mode}
					onChange={(id) => (explorer.inspector.mode = id as 'field' | 'record')}
				/>

				<div class="flex items-center gap-0.5">
					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={rowIndex <= 0}
						aria-label="Previous row"
						tooltip="Previous row"
						onclick={() => stepRow(-1)}
					>
						<PhIcon name="caret-left" size={13} />
					</Button>
					<span class="px-1 font-mono text-xs tabular-nums text-ink-muted">
						Row {rowIndex + 1}/{allRows.length}
					</span>
					<Button
						variant="ghost"
						size="sm"
						iconOnly
						disabled={rowIndex >= allRows.length - 1}
						aria-label="Next row"
						tooltip="Next row"
						onclick={() => stepRow(1)}
					>
						<PhIcon name="caret-right" size={13} />
					</Button>
				</div>
			</div>

			<div class="flex items-center gap-1">
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label={insp.fullScreen ? 'Dock side drawer' : 'Expand full screen'}
					tooltip={insp.fullScreen ? 'Exit full screen' : 'Full screen'}
					onclick={() => (explorer.inspector.fullScreen = !explorer.inspector.fullScreen)}
				>
					<PhIcon name="arrows-out" activeName="arrows-in" active={insp.fullScreen} size={14} />
				</Button>
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label="Close inspector"
					tooltip="Close"
					onclick={close}
				>
					<PhIcon name="x" size={14} />
				</Button>
			</div>
		</div>

		{#if insp.mode === 'field'}
			<!-- Field selector + format selector -->
			<div class="flex flex-none flex-wrap items-center justify-between gap-2 bg-field/50 px-3 py-2 shadow-inset-line">
				<div class="flex min-w-0 items-center gap-1.5">
					<Select
						size="sm"
						mono
						searchable={columns.length > 6}
						class="w-40"
						aria-label="Field column"
						options={columns.map((c) => ({ value: c.name, label: c.name, meta: c.type, mono: true }))}
						value={activeColumnName}
						onChange={(val) => (explorer.inspector.column = val)}
					/>
					<Select
						size="sm"
						class="w-32"
						aria-label="Renderer format"
						options={formatOptions}
						value={formatChoice}
						onChange={(val) => {
							formatChoice = val as DbExplorerValueFormat;
							if (formatChoice === 'json' || formatChoice === 'jwt') {
								fieldViewMode = 'structured';
							} else if (formatChoice !== 'auto') {
								fieldViewMode = 'editor';
							}
						}}
					/>
					{#if formatChoice === 'auto'}
						<span class="font-mono text-method uppercase text-ink-muted">
							inferred: {inferredFormat}
						</span>
					{/if}
				</div>

				<div class="flex items-center gap-1">
					{#if effectiveFormat === 'json' || effectiveFormat === 'jwt'}
						<SegmentedControl
							size="xs"
							ariaLabel="Field view"
							items={[
								{ id: 'structured', label: 'Tree' },
								{ id: 'editor', label: 'Edit' }
							]}
							value={fieldViewMode}
							onChange={(id) => (fieldViewMode = id as 'structured' | 'editor')}
						/>
					{/if}
					{#if effectiveFormat === 'json' && fieldViewMode === 'editor'}
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Prettify JSON"
							tooltip="Pretty format JSON"
							onclick={formatPretty}
						>
							<PhIcon name="text-indent" size={13} />
						</Button>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Minify JSON"
							tooltip="Minify JSON"
							onclick={formatMinify}
						>
							<PhIcon name="text-align-justify" size={13} />
						</Button>
					{/if}
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label="Copy field value"
						tooltip="Copy value"
						onclick={copyDraft}
					>
						<PhIcon name="copy" size={13} />
					</Button>
				</div>
			</div>

			{#if validationError}
				<div class="px-3 pt-2">
					<StatusNotice tone="error">{validationError}</StatusNotice>
				</div>
			{/if}

			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				{#if draftIsNull && fieldViewMode === 'structured'}
					<div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-ink-muted">
						<span class="font-mono italic">NULL</span>
						{#if editable}
							<Button
								size="sm"
								onclick={() => {
									draftIsNull = false;
									fieldViewMode = 'editor';
								}}
							>
								Enter value
							</Button>
						{/if}
					</div>
				{:else if effectiveFormat === 'json' && fieldViewMode === 'structured' && parsedJson !== null}
					<div class="flex items-center gap-1.5 px-3 py-1.5 shadow-inset-line">
						<SearchInput
							bind:value={jsonFilter}
							size="sm"
							class="flex-1"
							placeholder="Filter JSON keys & values…"
							ariaLabel="Filter JSON"
						/>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Expand all"
							tooltip="Expand all"
							onclick={() => (expandSignal = Math.abs(expandSignal) + 1)}
						>
							<PhIcon name="caret-double-down" size={13} />
						</Button>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Collapse all"
							tooltip="Collapse all"
							onclick={() => (expandSignal = -(Math.abs(expandSignal) + 1))}
						>
							<PhIcon name="caret-double-up" size={13} />
						</Button>
					</div>
					<div class="jt min-h-0 flex-1 overflow-auto px-3 py-2">
						<JsonTreeNode
							value={parsedJson}
							query={jsonFilter}
							{expandSignal}
							onCopyNode={async (ev) => {
								await navigator.clipboard?.writeText(ev.text);
								explorer.showToast(`Copied ${ev.kind}`, 'info');
							}}
						/>
					</div>
				{:else if effectiveFormat === 'jwt' && fieldViewMode === 'structured' && decodedJwt}
					<div class="min-h-0 flex-1 space-y-3 overflow-auto p-3">
						<div>
							<div class="mb-1 text-xs font-semibold text-ink-muted">Header</div>
							<div class="jt rounded-r1 bg-field p-2">
								<JsonTreeNode value={decodedJwt.header} interactive={false} />
							</div>
						</div>
						<div>
							<div class="mb-1 text-xs font-semibold text-ink-muted">Payload</div>
							<div class="jt rounded-r1 bg-field p-2">
								<JsonTreeNode value={decodedJwt.payload} interactive={false} />
							</div>
						</div>
						<div>
							<div class="mb-1 text-xs font-semibold text-ink-muted">Signature</div>
							<div class="break-all rounded-r1 bg-field px-2.5 py-2 font-mono text-xs text-ink-muted">
								{decodedJwt.signature}
							</div>
						</div>
					</div>
				{:else}
					<CodeMirror
						value={draftText}
						language={cmLanguage}
						surface="transparent"
						readonly={!editable}
						lineWrapping
						class="min-h-0 flex-1"
						ariaLabel={`Edit ${activeColumnName}`}
						onChange={(val) => {
							draftText = val;
							draftIsNull = false;
							validationError = null;
						}}
					/>
				{/if}
			</div>

			{#if editable}
				<div class="flex flex-none items-center justify-between gap-2 px-3 py-2 shadow-inset-top">
					<div class="flex items-center gap-1.5">
						{#if activeColDef?.nullable}
							<Button
								size="sm"
								variant="ghost"
								onclick={() => {
									draftIsNull = true;
									draftText = '';
									applyFieldChanges();
								}}
							>
								Set NULL
							</Button>
						{/if}
					</div>
					<div class="flex items-center gap-1.5">
						<Button size="sm" onclick={close}>Close</Button>
						<Button size="sm" variant="primary" onclick={applyFieldChanges}>
							<PhIcon name="check" size={14} />
							<span>Apply to cell</span>
						</Button>
					</div>
				</div>
			{/if}
		{:else}
			<!-- Full Record Detail Editor -->
			<div class="min-h-0 flex-1 divide-y divide-line overflow-auto px-3 py-1">
				{#each columns as col (col.name)}
					{@const val = getCellValue(col.name)}
					{@const isNull = val === null || val === undefined}
					{@const isBig = isLongOrStructuredValue(val)}
					{@const fmt = inferValueFormat(val)}
					<div class="grid grid-cols-1 gap-1.5 py-2.5 sm:grid-cols-[150px_1fr] sm:items-start">
						<div class="min-w-0 pt-1">
							<div class="flex items-center gap-1 font-mono text-xs font-medium text-ink">
								{#if col.primaryKey}
									<PhIcon name="key" size={11} class="shrink-0 text-method-put" />
								{/if}
								<span class="truncate">{col.name}</span>
							</div>
							<div class="font-mono text-method text-ink-muted">
								{col.type}{col.length ? `(${col.length})` : ''}{col.nullable ? ' · null' : ''}
							</div>
						</div>

						<div class="flex min-w-0 items-center gap-1.5">
							{#if isBig}
								<div
									class="min-w-0 flex-1 truncate rounded-r1 bg-field px-2.5 py-1.5 font-mono text-xs text-ink"
								>
									{String(val).replace(/\s+/g, ' ').slice(0, 120)}
								</div>
								<Button
									size="sm"
									variant="default"
									onclick={() => {
										explorer.inspector.column = col.name;
										explorer.inspector.mode = 'field';
									}}
								>
									<PhIcon name="arrows-out-simple" size={13} />
									<span class="uppercase">{fmt === 'text' ? 'View' : fmt}</span>
								</Button>
							{:else}
								<Input
									size="sm"
									mono
									class="flex-1"
									disabled={!editable}
									placeholder={isNull ? 'NULL' : ''}
									value={isNull ? '' : String(val)}
									oninput={(e: Event) => {
										const next = (e.currentTarget as HTMLInputElement).value;
										explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, next);
									}}
								/>
								{#if editable && col.nullable && !isNull}
									<Button
										size="xs"
										variant="ghost"
										tooltip="Set NULL"
										aria-label={`Set ${col.name} to NULL`}
										onclick={() =>
											explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, null)}
									>
										NULL
									</Button>
								{/if}
								<Button
									size="xs"
									variant="ghost"
									iconOnly
									aria-label={`Open ${col.name} in field editor`}
									tooltip="Open field viewer"
									onclick={() => {
										explorer.inspector.column = col.name;
										explorer.inspector.mode = 'field';
									}}
								>
									<PhIcon name="arrows-out-simple" size={12} />
								</Button>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		{/if}
	{/if}
{/snippet}

{#if insp.open}
	{#if insp.fullScreen}
		<Modal
			open={true}
			onClose={close}
			size="full"
			showClose={false}
			ariaLabel="Record & field inspector"
		>
			{#snippet header()}{/snippet}
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				{@render inspectorBody()}
			</div>
		</Modal>
	{:else}
		<aside
			in:subtleShift={PANEL_IN}
			out:subtleShift={PANEL_OUT}
			class="flex min-h-0 w-full flex-none flex-col overflow-hidden bg-sheet shadow-inset-top lg:w-[440px] lg:shadow-[inset_1px_0_var(--line)]"
		>
			{@render inspectorBody()}
		</aside>
	{/if}
{/if}
