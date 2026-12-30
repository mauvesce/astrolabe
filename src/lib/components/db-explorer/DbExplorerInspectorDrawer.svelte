<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { quoteEngineIdentifier } from '$lib/utils/sql-engines';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type {
		DbExplorerColumn,
		DbExplorerRowRecord,
		DbExplorerValueFormat
	} from '$lib/types/db-explorer';
	import {
		decodeJwtParts,
		formatSqlLiteral,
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
		JsonEditor,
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

	// Drawer sizing & record-mode UX state
	let wideDrawer = $state<boolean>(false);
	let fieldSearch = $state<string>('');
	let collapsedBlocks = $state<Record<string, boolean>>({});
	let saving = $state<boolean>(false);
	let recordScrollEl = $state<HTMLDivElement | null>(null);

	function getCellValue(colName: string): unknown {
		if (!tab || !activeRow) return null;
		const staged = tab.cellEdits[activeRow.__rowKey]?.[colName];
		if (staged !== undefined) return staged.newValue;
		return activeRow[colName];
	}

	function isColumnModified(colName: string): boolean {
		if (!tab || !activeRow) return false;
		return Boolean(tab.cellEdits[activeRow.__rowKey]?.[colName]);
	}

	let rowModifiedCols = $derived.by((): string[] => {
		if (!tab || !activeRow) return [];
		return Object.keys(tab.cellEdits[activeRow.__rowKey] ?? {});
	});

	let tabPendingCount = $derived(tab ? explorer.getPendingCount(tab) : 0);

	let primaryKeySummary = $derived.by((): string => {
		if (!tab || !activeRow) return '';
		if (activeRow.__isNew) return m.dbe_insp_new_row();
		const pkCols = tab.result?.primaryKeyColumns ?? [];
		if (pkCols.length === 0) return m.dbe_insp_row_num({ num: String(rowIndex + 1) });
		return pkCols
			.map((pk) => {
				const v = activeRow![pk];
				const s = v === null || v === undefined ? 'NULL' : String(v);
				return `${pk} = ${s.length > 24 ? `${s.slice(0, 24)}…` : s}`;
			})
			.join(' · ');
	});

	let rawFieldValue = $derived(getCellValue(activeColumnName));

	type TemporalKind = 'date' | 'datetime' | null;

	function hasSchemaDefault(col?: DbExplorerColumn): boolean {
		if (!col) return false;
		return Boolean(
			col.autoIncrement ||
				(col.defaultValue !== null && col.defaultValue !== undefined && col.defaultValue.trim() !== '')
		);
	}

	function isCellUsingDefault(row: DbExplorerRowRecord, col: DbExplorerColumn, val: unknown): boolean {
		return Boolean(row.__isNew && hasSchemaDefault(col) && val === undefined);
	}

	function isBooleanColumn(col: DbExplorerColumn): boolean {
		return /\bbool(ean)?\b/i.test(col.type || '');
	}

	function isNumericColumn(col: DbExplorerColumn): boolean {
		return /(int|numeric|decimal|float|double|real|serial)/i.test(col.type || '');
	}

	function isJsonColumn(col: DbExplorerColumn, val: unknown): boolean {
		if (/\bjsonb?\b/i.test(col.type || '')) return true;
		if (val !== null && val !== undefined && typeof val === 'object') return true;
		if (typeof val === 'string' && inferValueFormat(val) === 'json') return true;
		return false;
	}

	function isComplexColumn(col: DbExplorerColumn, val: unknown): boolean {
		const t = (col.type || '').toLowerCase();
		if (
			/\b(json|jsonb|text|tinytext|mediumtext|longtext|ntext|clob|xml|bytea|blob|tinyblob|mediumblob|longblob|geometry|geography|tsvector|hstore)\b|\[\]/i.test(
				t
			)
		) {
			return true;
		}
		if (val !== null && val !== undefined) {
			if (typeof val === 'object') return true;
			if (isLongOrStructuredValue(val)) return true;
			const s = String(val);
			if (s.includes('\n') || s.length > 80) return true;
		}
		return false;
	}

	function getTemporalKind(col?: DbExplorerColumn): TemporalKind {
		if (!col) return null;
		const t = col.type.toLowerCase();
		if (
			/\b(timestamp|timestamptz|datetime|datetime2|smalldatetime|datetimeoffset)\b/.test(t) ||
			t.includes('timestamp') ||
			t.includes('datetime')
		) {
			return 'datetime';
		}
		if (t === 'date' || /\bdate\b/.test(t)) {
			return 'date';
		}
		return null;
	}

	function parseTemporalParts(raw: string): {
		date: string;
		time: string;
		tz: string;
		useT: boolean;
	} {
		const trimmed = raw.trim();
		if (!trimmed) return { date: '', time: '', tz: '', useT: false };
		const match = trimmed.match(
			/^(\d{4}-\d{2}-\d{2})(?:([T ])(\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i
		);
		if (match) {
			const rawTime = match[3] || '';
			const time = rawTime.length === 5 ? `${rawTime}:00` : rawTime;
			return {
				date: match[1],
				time,
				tz: match[4] || '',
				useT: match[2]?.toUpperCase() === 'T'
			};
		}
		const d = new Date(trimmed);
		if (!Number.isNaN(d.getTime())) {
			const pad = (n: number) => String(n).padStart(2, '0');
			return {
				date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
				time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
				tz: '',
				useT: false
			};
		}
		return { date: '', time: '', tz: '', useT: false };
	}

	function composeTemporalDraft(
		kind: 'date' | 'datetime',
		date: string,
		time: string,
		tz: string,
		useT: boolean
	): string {
		if (!date) return '';
		if (kind === 'date') return date;
		return `${date}${useT ? 'T' : ' '}${time || '00:00:00'}${tz}`;
	}

	function todayIsoDate(): string {
		const now = new Date();
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
	}

	function formatValueAsText(val: unknown): string {
		if (val === null || val === undefined) return '';
		if (typeof val === 'object') {
			try {
				return JSON.stringify(val, null, 2);
			} catch {
				return String(val);
			}
		}
		const s = String(val);
		if (inferValueFormat(s) === 'json') {
			try {
				return JSON.stringify(JSON.parse(s), null, 2);
			} catch {
				return s;
			}
		}
		return s;
	}

	function codeMirrorLanguageFor(col: DbExplorerColumn, val: unknown): CodeMirrorLanguage {
		const fmt = inferValueFormat(val);
		if (fmt === 'json' || /\bjsonb?\b/i.test(col.type || '')) return 'json';
		if (fmt === 'xml' || fmt === 'html' || /\bxml\b/i.test(col.type || '')) return 'xml';
		if (fmt === 'yaml') return 'yaml';
		if (fmt === 'sql') return 'sql';
		return 'text';
	}

	function openFkTable(col: DbExplorerColumn, val: unknown) {
		if (!tab || !col.foreignKeyRef || val === null || val === undefined) return;
		const lastDot = col.foreignKeyRef.lastIndexOf('.');
		if (lastDot <= 0 || lastDot >= col.foreignKeyRef.length - 1) return;
		const refTable = col.foreignKeyRef.slice(0, lastDot);
		const refColumn = col.foreignKeyRef.slice(lastDot + 1);
		const conn = explorer.getConnection(tab.connectionId);
		const qCol = quoteEngineIdentifier(refColumn, conn?.engine ?? 'postgres');
		const whereClause = `${qCol} = ${formatSqlLiteral(val)}`;
		void explorer.openTableTab(tab.connectionId, tab.database, refTable, { whereClause });
	}

	function stageTypedScalar(col: DbExplorerColumn, raw: string) {
		if (!tab || !activeRow) return;
		if (activeRow.__isNew && hasSchemaDefault(col) && raw.trim() === '') {
			explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, undefined);
			return;
		}
		let parsed: unknown = raw;
		if (isNumericColumn(col) && raw.trim() !== '') {
			const n = Number(raw);
			if (!Number.isNaN(n)) parsed = n;
		} else if (isBooleanColumn(col)) {
			if (raw.toLowerCase() === 'true') parsed = true;
			if (raw.toLowerCase() === 'false') parsed = false;
		}
		explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, parsed);
	}

	// Filtered & visually-grouped columns for Full Row mode
	let filteredColumns = $derived.by((): DbExplorerColumn[] => {
		const q = fieldSearch.trim().toLowerCase();
		if (!q) return columns;
		return columns.filter(
			(c) => c.name.toLowerCase().includes(q) || c.type.toLowerCase().includes(q)
		);
	});

	let groupedColumns = $derived.by(() => {
		const scalars: DbExplorerColumn[] = [];
		const complex: DbExplorerColumn[] = [];
		for (const col of filteredColumns) {
			// Classify using original row value so a field never jumps sections mid-typing
			const baseVal = activeRow ? activeRow[col.name] : null;
			if (isComplexColumn(col, baseVal)) {
				complex.push(col);
			} else {
				scalars.push(col);
			}
		}
		return { scalars, complex };
	});

	// Format selector & editor draft (Field mode)
	let formatChoice = $state<DbExplorerValueFormat>('auto');
	let fieldViewMode = $state<'structured' | 'editor'>('structured');
	let draftText = $state<string>('');
	let draftIsNull = $state<boolean>(false);
	let draftIsDefault = $state<boolean>(false);
	let draftDatePart = $state<string>('');
	let draftTimePart = $state<string>('');
	let draftTzSuffix = $state<string>('');
	let draftUseT = $state<boolean>(false);
	let validationError = $state<string | null>(null);

	let activeTemporalKind = $derived(getTemporalKind(activeColDef));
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
		const isDef = Boolean(activeRow && activeColDef && isCellUsingDefault(activeRow, activeColDef, val));
		draftIsDefault = isDef;
		draftIsNull = !isDef && (val === null || val === undefined);
		draftText = draftIsDefault || draftIsNull ? '' : formatValueAsText(val);
		const tKind = getTemporalKind(activeColDef);
		const parts = tKind ? parseTemporalParts(draftText) : { date: '', time: '', tz: '', useT: false };
		if (tKind === 'date' && parts.date) {
			draftText = parts.date;
		}
		draftDatePart = parts.date;
		draftTimePart = parts.time;
		draftTzSuffix = parts.tz;
		draftUseT = parts.useT;
		formatChoice = 'auto';
		validationError = null;
		fieldViewMode = inferValueFormat(val) === 'jwt' ? 'structured' : 'editor';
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

	let formatOptions = $derived<SelectOption[]>([
		{ value: 'auto', label: m.dbe_insp_fmt_auto() },
		{ value: 'json', label: 'JSON', mono: true },
		{ value: 'xml', label: 'XML', mono: true },
		{ value: 'jwt', label: m.dbe_insp_fmt_jwt(), mono: true },
		{ value: 'yaml', label: 'YAML', mono: true },
		{ value: 'sql', label: 'SQL', mono: true },
		{ value: 'html', label: 'HTML', mono: true },
		{ value: 'text', label: m.dbe_insp_fmt_text() }
	]);

	function applyFieldChanges() {
		if (!tab || !activeRow || !editable) return;
		const useDefault =
			draftIsDefault ||
			(Boolean(activeRow.__isNew) &&
				hasSchemaDefault(activeColDef) &&
				!draftIsNull &&
				draftText.trim() === '');

		if (!useDefault && !draftIsNull && effectiveFormat === 'json') {
			try {
				JSON.parse(draftText);
				validationError = null;
			} catch (e) {
				validationError = e instanceof Error ? e.message : m.dbe_insp_invalid_json();
				return;
			}
		}
		const nextVal = useDefault ? undefined : draftIsNull ? null : draftText;
		explorer.stageCellEdit(tab.id, activeRow.__rowKey, activeColumnName, nextVal);
		explorer.showToast(m.dbe_insp_updated_col_toast({ col: activeColumnName }), 'success');
	}

	function discardRowChanges() {
		if (!tab || !activeRow) return;
		if (activeRow.__isNew) {
			explorer.toggleDeleteSelectedRows(tab.id, [activeRow.__rowKey]);
			close();
			return;
		}
		for (const colName of rowModifiedCols) {
			explorer.revertCellEdit(tab.id, activeRow.__rowKey, colName);
		}
		explorer.showToast(m.dbe_insp_discarded_row_toast(), 'info');
	}

	async function saveChanges() {
		if (!tab || saving) return;
		saving = true;
		try {
			await explorer.commitTabChanges(tab.id);
		} finally {
			saving = false;
		}
	}

	function stepRow(delta: -1 | 1) {
		const nextIdx = rowIndex + delta;
		if (nextIdx >= 0 && nextIdx < allRows.length) {
			explorer.inspector.rowKey = allRows[nextIdx].__rowKey;
			if (recordScrollEl) recordScrollEl.scrollTop = 0;
		}
	}

	async function copyTextValue(val: unknown, label?: string) {
		try {
			const text =
				val === undefined
					? 'DEFAULT'
					: val === null
						? 'NULL'
						: typeof val === 'object'
							? JSON.stringify(val, null, 2)
							: String(val);
			await navigator.clipboard?.writeText(text);
			explorer.showToast(label ?? m.dbe_insp_copied_clipboard(), 'info');
		} catch {
			explorer.showToast(m.dbe_fk_clipboard_unavailable(), 'error');
		}
	}

	async function copyDraft() {
		await copyTextValue(draftIsDefault ? undefined : draftIsNull ? null : draftText);
	}

	function toggleBlock(colName: string) {
		collapsedBlocks = { ...collapsedBlocks, [colName]: !collapsedBlocks[colName] };
	}

	function close() {
		explorer.inspector.open = false;
		explorer.inspector.fullScreen = false;
	}
</script>

{#snippet inspectorBody()}
	{#if !tab || !activeRow}
		<div class="flex flex-1 items-center justify-center p-6 text-xs text-ink-muted">
			{m.dbe_insp_select_empty()}
		</div>
	{:else}
		<!-- Sticky Header: Row Identity + Mode + Navigation + Sizing -->
		<div class="flex flex-none flex-col gap-2 bg-sheet-hover px-3.5 py-2.5 shadow-inset-line">
			<div class="flex items-center justify-between gap-2">
				<div class="flex min-w-0 items-center gap-2">
					<span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-r1 bg-sheet text-acc shadow-elev-s">
						<PhIcon name="table" size={13} />
					</span>
					<div class="min-w-0">
						<div class="flex items-center gap-1.5">
							<span class="truncate font-mono text-xs font-semibold text-ink">
								{tab.objectName || tab.title}
							</span>
							{#if activeRow.__isNew}
								<span class="shrink-0 rounded bg-method-get/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-method-get">
									{m.dbe_insp_new_row()}
								</span>
							{:else if primaryKeySummary}
								<span
									class="truncate rounded bg-sel px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-muted"
									title={primaryKeySummary}
								>
									{primaryKeySummary}
								</span>
							{/if}
							{#if rowModifiedCols.length > 0}
								<span class="shrink-0 rounded bg-method-put/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-method-put tabular-nums">
									{m.dbe_insp_edited_count({ count: String(rowModifiedCols.length) })}
								</span>
							{/if}
						</div>
					</div>
				</div>

				<div class="flex shrink-0 items-center gap-1">
					{#if !insp.fullScreen}
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label={wideDrawer ? m.dbe_insp_narrow_drawer() : m.dbe_insp_widen_drawer()}
							tooltip={wideDrawer ? m.dbe_insp_compact_width() : m.dbe_insp_wide_drawer()}
							onclick={() => (wideDrawer = !wideDrawer)}
						>
							<PhIcon
								name={wideDrawer ? 'arrows-in-line-horizontal' : 'arrows-out-line-horizontal'}
								size={14}
							/>
						</Button>
					{/if}
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label={insp.fullScreen ? m.dbe_insp_dock_drawer() : m.dbe_insp_expand_fullscreen()}
						tooltip={insp.fullScreen ? m.dbe_insp_dock_drawer() : m.dbe_insp_fullscreen()}
						onclick={() => (explorer.inspector.fullScreen = !explorer.inspector.fullScreen)}
					>
						<PhIcon name="arrows-out" activeName="arrows-in" active={insp.fullScreen} size={14} />
					</Button>
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label={m.dbe_insp_close_aria()}
						tooltip={m.common_close()}
						onclick={close}
					>
						<PhIcon name="x" size={14} />
					</Button>
				</div>
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2">
				<SegmentedControl
					size="xs"
					ariaLabel={m.dbe_insp_mode_aria()}
					items={[
						{ id: 'record', label: m.dbe_insp_mode_record() },
						{ id: 'field', label: m.dbe_insp_mode_field() }
					]}
					value={insp.mode}
					onChange={(id) => (explorer.inspector.mode = id as 'field' | 'record')}
				/>

				<div class="flex items-center gap-1">
					{#if insp.mode === 'record' && columns.length > 6}
						<SearchInput
							bind:value={fieldSearch}
							size="sm"
							class="w-36 sm:w-44"
							placeholder={m.dbe_insp_filter_fields_placeholder()}
							ariaLabel={m.dbe_insp_filter_cols_aria()}
						/>
					{/if}
					<div class="flex items-center gap-0.5 rounded-r1 bg-sheet px-1 py-0.5 shadow-elev-s">
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							disabled={rowIndex <= 0}
							aria-label={m.dbe_insp_prev_row()}
							tooltip={m.dbe_insp_prev_row()}
							onclick={() => stepRow(-1)}
						>
							<PhIcon name="caret-left" size={12} />
						</Button>
						<span class="px-1 font-mono text-[11px] tabular-nums text-ink-muted">
							{rowIndex + 1} / {allRows.length}
						</span>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							disabled={rowIndex >= allRows.length - 1}
							aria-label={m.dbe_insp_next_row()}
							tooltip={m.dbe_insp_next_row()}
							onclick={() => stepRow(1)}
						>
							<PhIcon name="caret-right" size={12} />
						</Button>
					</div>
				</div>
			</div>
		</div>

		{#if insp.mode === 'field'}
			<!-- Field selector + format selector -->
			<div class="flex flex-none flex-wrap items-center justify-between gap-2 bg-field/50 px-3.5 py-2 shadow-inset-line">
				<div class="flex min-w-0 items-center gap-1.5">
					<Select
						size="sm"
						mono
						searchable={columns.length > 6}
						class="w-44"
						aria-label={m.dbe_insp_field_col_aria()}
						options={columns.map((c) => ({ value: c.name, label: c.name, meta: c.type, mono: true }))}
						value={activeColumnName}
						onChange={(val) => (explorer.inspector.column = val)}
					/>
					<Select
						size="sm"
						class="w-32"
						aria-label={m.dbe_insp_renderer_aria()}
						options={formatOptions}
						value={formatChoice}
						onChange={(val) => {
							formatChoice = val as DbExplorerValueFormat;
							if (formatChoice === 'jwt') {
								fieldViewMode = 'structured';
							} else if (formatChoice !== 'auto') {
								fieldViewMode = 'editor';
							}
						}}
					/>
					{#if formatChoice === 'auto'}
						<span class="font-mono text-method uppercase text-ink-muted">
							{inferredFormat}
						</span>
					{/if}
				</div>

				<div class="flex items-center gap-1">
					{#if effectiveFormat === 'jwt'}
						<SegmentedControl
							size="xs"
							ariaLabel={m.dbe_insp_field_view_aria()}
							items={[
								{ id: 'structured', label: m.dbe_insp_view_tree() },
								{ id: 'editor', label: m.dbe_insp_view_edit() }
							]}
							value={fieldViewMode}
							onChange={(id) => (fieldViewMode = id as 'structured' | 'editor')}
						/>
					{/if}
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label={m.dbe_insp_copy_field_aria()}
						tooltip={m.dbe_insp_copy_value_tip()}
						onclick={copyDraft}
					>
						<PhIcon name="copy" size={13} />
					</Button>
				</div>
			</div>

			{#if validationError}
				<div class="flex-none px-3.5 pt-2">
					<StatusNotice tone="error">{validationError}</StatusNotice>
				</div>
			{/if}

			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				{#if draftIsDefault}
					<div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-ink-muted">
						<span class="font-mono italic">&lt;default&gt;</span>
						{#if activeColDef?.defaultValue}
							<span class="font-mono text-[11px] opacity-80">{activeColDef.defaultValue}</span>
						{/if}
						{#if editable}
							<Button
								size="sm"
								onclick={() => {
									draftIsDefault = false;
									if (effectiveFormat === 'json' && !draftText.trim()) {
										draftText = '{}';
									}
									fieldViewMode = 'editor';
								}}
							>
								{m.dbe_insp_enter_value()}
							</Button>
						{/if}
					</div>
				{:else if draftIsNull && (effectiveFormat === 'json' || activeTemporalKind !== null || fieldViewMode === 'structured')}
					<div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-ink-muted">
						<span class="font-mono italic">NULL</span>
						{#if editable}
							<Button
								size="sm"
								onclick={() => {
									draftIsNull = false;
									if (effectiveFormat === 'json' && !draftText.trim()) {
										draftText = '{}';
									}
									fieldViewMode = 'editor';
								}}
							>
								{m.dbe_insp_enter_value()}
							</Button>
						{/if}
					</div>
				{:else if activeTemporalKind === 'date' && formatChoice === 'auto'}
					<div class="flex flex-1 flex-col gap-3 p-4">
						<label class="flex flex-col gap-1.5 text-xs text-ink-muted">
							<span class="font-medium text-ink">{m.dbe_insp_date()}</span>
							<Input
								type="date"
								size="md"
								mono
								disabled={!editable}
								value={draftDatePart}
								aria-label={m.dbe_insp_edit_date_aria({ col: activeColumnName })}
								oninput={(e: Event) => {
									const v = (e.currentTarget as HTMLInputElement).value;
									draftDatePart = v;
									draftText = v;
									draftIsNull = false;
									draftIsDefault = false;
								}}
							/>
						</label>
					</div>
				{:else if activeTemporalKind === 'datetime' && formatChoice === 'auto'}
					<div class="flex flex-1 flex-col gap-3 p-4">
						<div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
							<label class="flex flex-col gap-1.5 text-xs text-ink-muted">
								<span class="font-medium text-ink">{m.dbe_insp_date()}</span>
								<Input
									type="date"
									size="md"
									mono
									disabled={!editable}
									value={draftDatePart}
									aria-label={m.dbe_insp_edit_date_aria({ col: activeColumnName })}
									oninput={(e: Event) => {
										const nextDate = (e.currentTarget as HTMLInputElement).value;
										draftDatePart = nextDate;
										draftIsNull = false;
										draftIsDefault = false;
										draftText = composeTemporalDraft(
											'datetime',
											nextDate,
											draftTimePart,
											draftTzSuffix,
											draftUseT
										);
									}}
								/>
							</label>
							<label class="flex flex-col gap-1.5 text-xs text-ink-muted">
								<span class="font-medium text-ink">{m.dbe_insp_time()}</span>
								<Input
									type="time"
									step="1"
									size="md"
									mono
									disabled={!editable}
									value={draftTimePart}
									aria-label={m.dbe_insp_edit_time_aria({ col: activeColumnName })}
									oninput={(e: Event) => {
										const nextTime = (e.currentTarget as HTMLInputElement).value;
										draftTimePart = nextTime;
										draftIsNull = false;
										draftIsDefault = false;
										if (!draftDatePart) draftDatePart = todayIsoDate();
										draftText = composeTemporalDraft(
											'datetime',
											draftDatePart,
											nextTime,
											draftTzSuffix,
											draftUseT
										);
									}}
								/>
							</label>
						</div>
						<label class="flex flex-col gap-1.5 text-xs text-ink-muted">
							<span class="font-medium text-ink">{m.dbe_insp_raw_timestamp()}</span>
							<Input
								type="text"
								size="md"
								mono
								disabled={!editable}
								placeholder="YYYY-MM-DD HH:MM:SS"
								value={draftText}
								aria-label={m.dbe_insp_edit_ts_aria({ col: activeColumnName })}
								oninput={(e: Event) => {
									const v = (e.currentTarget as HTMLInputElement).value;
									draftText = v;
									draftIsNull = false;
									draftIsDefault = false;
									const parts = parseTemporalParts(v);
									draftDatePart = parts.date;
									draftTimePart = parts.time;
									draftTzSuffix = parts.tz;
									draftUseT = parts.useT;
								}}
							/>
						</label>
					</div>
				{:else if effectiveFormat === 'json'}
					{#key `${insp.rowKey}:${activeColumnName}`}
						<div class="flex min-h-0 flex-1 flex-col p-2.5">
							<JsonEditor
								value={draftText}
								readOnly={!editable}
								ariaLabel={m.dbe_insp_edit_col_aria({ col: activeColumnName })}
								onChange={(nextText, hasErrors) => {
									draftText = nextText;
									draftIsNull = false;
									draftIsDefault = false;
									validationError = hasErrors ? m.dbe_insp_invalid_json() : null;
								}}
							/>
						</div>
					{/key}
				{:else if effectiveFormat === 'jwt' && fieldViewMode === 'structured' && decodedJwt}
					<div class="min-h-0 flex-1 space-y-3 overflow-auto overscroll-contain p-3.5">
						<div>
							<div class="mb-1 text-xs font-semibold text-ink-muted">{m.dbe_insp_jwt_header()}</div>
							<div class="jt rounded-r1 bg-field p-2">
								<JsonTreeNode value={decodedJwt.header} interactive={false} />
							</div>
						</div>
						<div>
							<div class="mb-1 text-xs font-semibold text-ink-muted">{m.dbe_insp_jwt_payload()}</div>
							<div class="jt rounded-r1 bg-field p-2">
								<JsonTreeNode value={decodedJwt.payload} interactive={false} />
							</div>
						</div>
						<div>
							<div class="mb-1 text-xs font-semibold text-ink-muted">{m.dbe_insp_jwt_signature()}</div>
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
						ariaLabel={m.dbe_insp_edit_col_aria({ col: activeColumnName })}
						onChange={(val) => {
							draftText = val;
							draftIsNull = false;
							draftIsDefault = false;
							validationError = null;
						}}
					/>
				{/if}
			</div>

			<!-- Sticky Footer (Field mode) -->
			<div class="flex flex-none items-center justify-between gap-2 bg-sheet px-3.5 py-2.5 shadow-inset-top">
				<div class="flex items-center gap-1.5">
					{#if editable && activeColDef?.nullable}
						<Button
							size="sm"
							variant="ghost"
							onclick={() => {
								draftIsNull = true;
								draftIsDefault = false;
								draftText = '';
								draftDatePart = '';
								draftTimePart = '';
								applyFieldChanges();
							}}
						>
							{m.dbe_insp_set_null()}
						</Button>
					{/if}
					{#if editable && hasSchemaDefault(activeColDef)}
						<Button
							size="sm"
							variant="ghost"
							tooltip={activeRow.__isNew
								? m.dbe_insp_reset_default_tip({
										def: activeColDef?.defaultValue ? ` (${activeColDef.defaultValue})` : ''
									})
								: m.dbe_insp_clear_value_tip()}
							onclick={() => {
								if (activeRow.__isNew) {
									draftIsDefault = true;
									draftIsNull = false;
									draftText = '';
									draftDatePart = '';
									draftTimePart = '';
									applyFieldChanges();
								} else {
									draftText = '';
									draftIsNull = false;
									draftIsDefault = false;
									draftDatePart = '';
									draftTimePart = '';
								}
							}}
						>
							{m.db_mig_clear()}
						</Button>
					{/if}
				</div>
				<div class="flex items-center gap-1.5">
					<Button size="sm" onclick={close}>{m.common_close()}</Button>
					{#if editable}
						<Button size="sm" variant="primary" onclick={applyFieldChanges}>
							<PhIcon name="check" size={14} />
							<span>{m.dbe_insp_apply_cell()}</span>
						</Button>
					{/if}
				</div>
			</div>
		{:else}
			<!-- Scrollable Full-Row Adaptive Detail Body -->
			<div bind:this={recordScrollEl} class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3">
				{#if filteredColumns.length === 0}
					<div class="flex flex-col items-center justify-center gap-1.5 py-12 text-xs text-ink-muted">
						<span>{m.dbe_insp_no_cols_match({ query: fieldSearch })}</span>
						<Button size="xs" variant="ghost" onclick={() => (fieldSearch = '')}>
							{m.dbe_insp_clear_filter()}
						</Button>
					</div>
				{:else}
					<div class="flex flex-col gap-5">
						<!-- Section 1: Compact Scalar Fields -->
						{#if groupedColumns.scalars.length > 0}
							<section aria-label={m.dbe_insp_scalar_fields_aria()} class="flex flex-col gap-2.5">
								<div class="flex items-center justify-between">
									<h3 class="text-[11px] font-semibold text-ink-muted">
										{m.dbe_insp_fields_heading()}
										<span class="ml-1 font-mono font-normal tabular-nums opacity-75">
											{groupedColumns.scalars.length}
										</span>
									</h3>
								</div>

								<div
									class="grid grid-cols-1 gap-2.5 {insp.fullScreen
										? 'sm:grid-cols-2 lg:grid-cols-3'
										: wideDrawer
											? 'sm:grid-cols-2'
											: 'sm:grid-cols-2'}"
								>
									{#each groupedColumns.scalars as col (col.name)}
										{@const val = getCellValue(col.name)}
										{@const isDefault = isCellUsingDefault(activeRow, col, val)}
										{@const isNull = !isDefault && (val === null || val === undefined)}
										{@const modified = isColumnModified(col.name)}
										{@const colHasDefault = hasSchemaDefault(col)}
										{@const temporalKind = getTemporalKind(col)}
										{@const isBool = isBooleanColumn(col)}
										{@const tParts =
											temporalKind && !isNull && !isDefault
												? parseTemporalParts(String(val))
												: { date: '', time: '', tz: '', useT: false }}

										<div
											class="group/field flex min-w-0 flex-col gap-1.5 rounded-r2 p-2.5 transition-colors duration-150 ease-ui {temporalKind ===
											'datetime'
												? 'sm:col-span-2'
												: ''} {modified
												? 'bg-acc-soft/35 shadow-[inset_0_0_0_1px_var(--acc)]'
												: 'bg-field/65 shadow-[inset_0_0_0_1px_var(--line)]'}"
										>
											<!-- Field label + metadata badges + quick actions -->
											<div class="flex items-start justify-between gap-1.5">
												<div class="min-w-0">
													<div class="flex flex-wrap items-center gap-1">
														{#if col.primaryKey}
															<PhIcon name="key" size={11} class="shrink-0 text-method-put" />
														{:else if col.isForeignKey}
															<PhIcon name="link-simple" size={11} class="shrink-0 text-acc" />
														{/if}
														<span class="truncate font-mono text-xs font-medium text-ink">
															{col.name}
														</span>
														{#if modified}
															<span
																class="shrink-0 rounded-[5px] bg-warn-soft px-1.5 py-px font-mono text-[10px] font-medium text-warn"
																title={m.dbe_insp_modified_title()}
															>{m.dbe_insp_modified_badge()}</span>
														{/if}
													</div>
													<div class="mt-0.5 flex flex-wrap items-center gap-1 font-mono text-[10px] text-ink-muted">
														<span class="rounded bg-sel px-1 py-px">
															{col.type}{col.length ? `(${col.length})` : ''}
														</span>
														{#if col.nullable}
															<span class="opacity-75">null</span>
														{/if}
														{#if colHasDefault}
															<span
																class="truncate max-w-[120px] opacity-75"
																title={col.defaultValue
																	? m.dbe_insp_default_title({ val: col.defaultValue })
																	: m.dbe_insp_auto_default_title()}
															>
																def{col.defaultValue ? `: ${col.defaultValue}` : ''}
															</span>
														{/if}
														{#if col.isForeignKey && col.foreignKeyRef}
															<button
																type="button"
																disabled={isNull || isDefault}
																class="inline-flex items-center gap-0.5 rounded bg-acc-soft px-1 py-px text-acc transition-opacity hover:opacity-85 disabled:pointer-events-none disabled:opacity-45"
																data-tip={m.dbe_insp_open_fk_tip({ ref: col.foreignKeyRef })}
																onclick={() => openFkTable(col, val)}
															>
																<span>→ {col.foreignKeyRef.split('.')[0]}</span>
																<PhIcon name="arrow-square-out" size={9} />
															</button>
														{/if}
													</div>
												</div>

												<!-- Quiet hover/focus quick actions -->
												<div class="flex shrink-0 items-center gap-0.5">
													{#if editable && col.nullable && !isNull}
														<Button
															size="xs"
															variant="ghost"
															tooltip={m.dbe_insp_set_null()}
															aria-label={m.dbe_insp_set_col_null_aria({ col: col.name })}
															onclick={() =>
																explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, null)}
														>
															NULL
														</Button>
													{/if}
													{#if editable && colHasDefault && !(activeRow.__isNew && isDefault)}
														<Button
															size="xs"
															variant="ghost"
															tooltip={activeRow.__isNew
																? m.dbe_insp_reset_default_tip({
																		def: col.defaultValue ? ` (${col.defaultValue})` : ''
																	})
																: m.dbe_insp_clear_value_tip()}
															aria-label={m.dbe_insp_clear_col_aria({ col: col.name })}
															onclick={() =>
																explorer.stageCellEdit(
																	tab.id,
																	activeRow.__rowKey,
																	col.name,
																	activeRow.__isNew ? undefined : ''
																)}
														>
															{m.db_mig_clear()}
														</Button>
													{/if}
													<Button
														size="xs"
														variant="ghost"
														iconOnly
														aria-label={m.dbe_insp_focus_field_aria({ col: col.name })}
														tooltip={m.dbe_insp_focus_field_tip()}
														onclick={() => {
															explorer.inspector.column = col.name;
															explorer.inspector.mode = 'field';
														}}
													>
														<PhIcon name="arrows-out-simple" size={11} />
													</Button>
												</div>
											</div>

											<!-- Control -->
											{#if isBool}
												<div class="flex items-center justify-between gap-2 pt-0.5">
													<SegmentedControl
														size="xs"
														ariaLabel={m.dbe_insp_bool_aria({ col: col.name })}
														items={[
															{ id: 'true', label: 'true', disabled: !editable },
															{ id: 'false', label: 'false', disabled: !editable }
														]}
														value={isNull || isDefault
															? ''
															: val === true || String(val).toLowerCase() === 'true'
																? 'true'
																: 'false'}
														onChange={(next) => {
															if (!editable) return;
															explorer.stageCellEdit(
																tab.id,
																activeRow.__rowKey,
																col.name,
																next === 'true'
															);
														}}
													/>
													{#if isDefault}
														<span class="font-mono text-[11px] italic text-ink-muted">&lt;default&gt;</span>
													{:else if isNull}
														<span class="font-mono text-[11px] italic text-ink-muted">NULL</span>
													{/if}
												</div>
											{:else if temporalKind === 'date'}
												<Input
													type="date"
													size="sm"
													mono
													class="w-full"
													disabled={!editable}
													value={isNull || isDefault ? '' : tParts.date}
													aria-label={m.dbe_insp_edit_date_aria({ col: col.name })}
													oninput={(e: Event) => {
														const next = (e.currentTarget as HTMLInputElement).value;
														const staged =
															activeRow.__isNew && colHasDefault && next.trim() === ''
																? undefined
																: next;
														explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, staged);
													}}
												/>
											{:else if temporalKind === 'datetime'}
												<div class="grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_132px]">
													<Input
														type="date"
														size="sm"
														mono
														class="w-full"
														disabled={!editable}
														value={isNull || isDefault ? '' : tParts.date}
														aria-label={m.dbe_insp_edit_date_aria({ col: col.name })}
														oninput={(e: Event) => {
															const nextDate = (e.currentTarget as HTMLInputElement).value;
															const next = composeTemporalDraft(
																'datetime',
																nextDate,
																tParts.time,
																tParts.tz,
																tParts.useT
															);
															const staged =
																activeRow.__isNew && colHasDefault && next.trim() === ''
																	? undefined
																	: next;
															explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, staged);
														}}
													/>
													<Input
														type="time"
														step="1"
														size="sm"
														mono
														class="w-full"
														disabled={!editable}
														value={isNull || isDefault ? '' : tParts.time}
														aria-label={m.dbe_insp_edit_time_aria({ col: col.name })}
														oninput={(e: Event) => {
															const nextTime = (e.currentTarget as HTMLInputElement).value;
															const baseDate = tParts.date || todayIsoDate();
															const next = composeTemporalDraft(
																'datetime',
																baseDate,
																nextTime,
																tParts.tz,
																tParts.useT
															);
															explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, next);
														}}
													/>
												</div>
											{:else}
												<Input
													size="sm"
													mono
													class="w-full"
													disabled={!editable}
													placeholder={isDefault ? '<default>' : isNull ? 'NULL' : ''}
													value={isDefault || isNull ? '' : String(val)}
													oninput={(e: Event) =>
														stageTypedScalar(col, (e.currentTarget as HTMLInputElement).value)}
												/>
											{/if}
										</div>
									{/each}
								</div>
							</section>
						{/if}

						<!-- Section 2: Complex / Wide Types (JSON, TEXT, Arrays, Long Strings) -->
						{#if groupedColumns.complex.length > 0}
							<section aria-label={m.dbe_insp_rich_fields_aria()} class="flex flex-col gap-2.5">
								<div class="flex items-center justify-between">
									<h3 class="text-[11px] font-semibold text-ink-muted">
										{m.dbe_insp_rich_heading()}
										<span class="ml-1 font-mono font-normal tabular-nums opacity-75">
											{groupedColumns.complex.length}
										</span>
									</h3>
								</div>

								<div class="flex flex-col gap-3">
									{#each groupedColumns.complex as col (col.name)}
										{@const val = getCellValue(col.name)}
										{@const isDefault = isCellUsingDefault(activeRow, col, val)}
										{@const isNull = !isDefault && (val === null || val === undefined)}
										{@const modified = isColumnModified(col.name)}
										{@const colHasDefault = hasSchemaDefault(col)}
										{@const isJson = isJsonColumn(col, val)}
										{@const fmt = inferValueFormat(val)}
										{@const isCollapsed = Boolean(collapsedBlocks[col.name])}
										{@const textVal = isDefault || isNull ? '' : formatValueAsText(val)}

										<div
											class="flex flex-col overflow-hidden rounded-r2 bg-sheet transition-shadow duration-150 ease-ui {modified
												? 'shadow-[0_0_0_1px_var(--acc)]'
												: 'shadow-elev-s'}"
										>
											<!-- Block Header -->
											<div class="flex items-center justify-between gap-2 bg-sheet-hover px-3 py-2 shadow-inset-line">
												<button
													type="button"
													class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
													aria-expanded={!isCollapsed}
													onclick={() => toggleBlock(col.name)}
												>
													<PhIcon
														name="caret-down"
														size={12}
														class="shrink-0 text-ink-muted transition-transform duration-150 ease-ui {isCollapsed
															? '-rotate-90'
															: ''}"
													/>
													<span class="truncate font-mono text-xs font-semibold text-ink">
														{col.name}
													</span>
													{#if modified}
														<span
															class="shrink-0 rounded-[5px] bg-warn-soft px-1.5 py-px font-mono text-[10px] font-medium text-warn"
															title={m.dbe_insp_modified_title()}
														>{m.dbe_insp_modified_badge()}</span>
													{/if}
													<span class="shrink-0 rounded bg-sel px-1.5 py-px font-mono text-[10px] text-ink-muted">
														{col.type}
													</span>
													{#if isJson}
														<span class="shrink-0 rounded bg-acc-soft px-1.5 py-px font-mono text-[10px] font-medium text-acc">
															JSON
														</span>
													{:else if fmt !== 'text'}
														<span class="shrink-0 rounded bg-acc-soft px-1.5 py-px font-mono text-[10px] font-medium uppercase text-acc">
															{fmt}
														</span>
													{/if}
													{#if col.nullable}
														<span class="shrink-0 font-mono text-[10px] text-ink-muted opacity-70">
															null
														</span>
													{/if}
												</button>

												<div class="flex shrink-0 items-center gap-0.5">
													<Button
														size="xs"
														variant="ghost"
														iconOnly
														aria-label={m.dbe_insp_copy_col_aria({ col: col.name })}
														tooltip={m.dbe_insp_copy_value_tip()}
														onclick={() =>
															void copyTextValue(val, m.dbe_insp_copied_col_toast({ col: col.name }))}
													>
														<PhIcon name="copy" size={12} />
													</Button>
													{#if editable && col.nullable && !isNull}
														<Button
															size="xs"
															variant="ghost"
															tooltip={m.dbe_insp_set_null()}
															aria-label={m.dbe_insp_set_col_null_aria({ col: col.name })}
															onclick={() =>
																explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, null)}
														>
															NULL
														</Button>
													{/if}
													{#if editable && colHasDefault && !(activeRow.__isNew && isDefault)}
														<Button
															size="xs"
															variant="ghost"
															tooltip={activeRow.__isNew
																? m.dbe_insp_reset_default_tip({
																		def: col.defaultValue ? ` (${col.defaultValue})` : ''
																	})
																: m.dbe_insp_clear_value_tip()}
															aria-label={m.dbe_insp_clear_col_aria({ col: col.name })}
															onclick={() =>
																explorer.stageCellEdit(
																	tab.id,
																	activeRow.__rowKey,
																	col.name,
																	activeRow.__isNew ? undefined : ''
																)}
														>
															{m.db_mig_clear()}
														</Button>
													{/if}
													<Button
														size="xs"
														variant="ghost"
														iconOnly
														aria-label={m.dbe_insp_expand_editor_aria({ col: col.name })}
														tooltip={m.dbe_insp_open_full_editor_tip()}
														onclick={() => {
															explorer.inspector.column = col.name;
															explorer.inspector.mode = 'field';
														}}
													>
														<PhIcon name="arrows-out-simple" size={12} />
													</Button>
												</div>
											</div>

											<!-- Block Body -->
											{#if !isCollapsed}
												{#if isDefault}
													<div class="flex items-center justify-between gap-2 px-3 py-4 text-xs text-ink-muted">
														<span class="font-mono italic">
															&lt;default&gt;{col.defaultValue ? ` · ${col.defaultValue}` : ''}
														</span>
														{#if editable}
															<Button
																size="xs"
																onclick={() =>
																	explorer.stageCellEdit(
																		tab.id,
																		activeRow.__rowKey,
																		col.name,
																		isJson ? '{}' : ''
																	)}
															>
																{m.dbe_insp_enter_value()}
															</Button>
														{/if}
													</div>
												{:else if isNull}
													<div class="flex items-center justify-between gap-2 px-3 py-4 text-xs text-ink-muted">
														<span class="font-mono italic">NULL</span>
														{#if editable}
															<Button
																size="xs"
																onclick={() =>
																	explorer.stageCellEdit(
																		tab.id,
																		activeRow.__rowKey,
																		col.name,
																		isJson ? '{}' : ''
																	)}
															>
																{m.dbe_insp_enter_value()}
															</Button>
														{/if}
													</div>
												{:else if isJson}
													{#key `${activeRow.__rowKey}:${col.name}`}
														<div class="flex h-[300px] flex-col">
															<JsonEditor
																value={textVal}
																readOnly={!editable}
																ariaLabel={m.dbe_insp_edit_json_aria({ col: col.name })}
																border={false}
																onChange={(nextText, hasErrors) => {
																	if (!editable || hasErrors) return;
																	explorer.stageCellEdit(
																		tab.id,
																		activeRow.__rowKey,
																		col.name,
																		nextText
																	);
																}}
															/>
														</div>
													{/key}
												{:else if fmt === 'jwt'}
													{@const decoded = decodeJwtParts(textVal)}
													{#if decoded}
														<div class="space-y-2.5 p-3">
															<div>
																<div class="mb-1 text-[11px] font-medium text-ink-muted">{m.dbe_insp_jwt_header()}</div>
																<div class="jt rounded-r1 bg-field p-2">
																	<JsonTreeNode value={decoded.header} interactive={false} />
																</div>
															</div>
															<div>
																<div class="mb-1 text-[11px] font-medium text-ink-muted">{m.dbe_insp_jwt_payload()}</div>
																<div class="jt rounded-r1 bg-field p-2">
																	<JsonTreeNode value={decoded.payload} interactive={false} />
																</div>
															</div>
														</div>
													{/if}
												{:else}
													<div class="flex h-[200px] flex-col">
														<CodeMirror
															value={textVal}
															language={codeMirrorLanguageFor(col, val)}
															surface="transparent"
															readonly={!editable}
															lineWrapping
															class="min-h-0 flex-1"
															ariaLabel={m.dbe_insp_edit_col_aria({ col: col.name })}
															onChange={(nextVal) => {
																if (!editable) return;
																const staged =
																	activeRow.__isNew && colHasDefault && nextVal.trim() === ''
																		? undefined
																		: nextVal;
																explorer.stageCellEdit(tab.id, activeRow.__rowKey, col.name, staged);
															}}
														/>
													</div>
												{/if}
											{/if}
										</div>
									{/each}
								</div>
							</section>
						{/if}
					</div>
				{/if}
			</div>

			<!-- Sticky Footer (Full Row mode) -->
			<div class="flex flex-none items-center justify-between gap-2 bg-sheet px-3.5 py-2.5 shadow-inset-top">
				<div class="flex min-w-0 items-center gap-2">
					{#if activeRow.__isNew}
						<span class="truncate text-xs text-method-get">{m.dbe_insp_new_row_ready()}</span>
					{:else if rowModifiedCols.length > 0}
						<span class="truncate text-xs tabular-nums text-method-put">
							{rowModifiedCols.length === 1
								? m.dbe_insp_unsaved_one()
								: m.dbe_insp_unsaved_other({ count: String(rowModifiedCols.length) })}
						</span>
					{:else if !editable}
						<span class="truncate text-xs text-ink-muted">{m.dbe_insp_readonly_view()}</span>
					{:else}
						<span class="truncate text-xs text-ink-muted">{m.dbe_insp_no_pending_row()}</span>
					{/if}
				</div>

				<div class="flex shrink-0 items-center gap-1.5">
					{#if editable && (rowModifiedCols.length > 0 || activeRow.__isNew)}
						<Button size="sm" variant="ghost" onclick={discardRowChanges}>
							{m.common_discard()}
						</Button>
					{/if}
					<Button size="sm" onclick={close}>{m.common_close()}</Button>
					{#if editable}
						<Button
							size="sm"
							variant="primary"
							disabled={tabPendingCount === 0 || saving}
							onclick={() => void saveChanges()}
						>
							<PhIcon name="floppy-disk" size={14} />
							<span>{saving ? m.common_saving() : m.common_save()}</span>
						</Button>
					{/if}
				</div>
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
			ariaLabel={m.dbe_insp_modal_aria()}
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
			class="flex min-h-0 w-full flex-none flex-col overflow-hidden bg-sheet shadow-inset-top transition-[width] duration-200 ease-ui motion-reduce:transition-none lg:shadow-[inset_1px_0_var(--line)] {wideDrawer
				? 'lg:w-[740px] xl:w-[840px] lg:max-w-[76%]'
				: 'lg:w-[540px] xl:w-[580px] lg:max-w-[60%]'}"
		>
			{@render inspectorBody()}
		</aside>
	{/if}
{/if}
