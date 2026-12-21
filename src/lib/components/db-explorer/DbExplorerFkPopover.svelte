<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { DbExplorerColumn, DbExplorerGridResult } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button, StatusNotice } from '../ui';
	import { MENU_IN, MENU_OUT, subtleShift } from '../ui/transitions';

	export interface FkTargetInfo {
		refDatabase: string;
		refTable: string;
		refColumn: string;
	}

	interface Props {
		explorer: DbExplorerStore;
		connectionId: string;
		txSessionId?: string | null;
		target: FkTargetInfo;
		value: unknown;
		mode: 'hover' | 'interactive';
		anchorRect: { top: number; left: number; bottom: number; right: number; width: number };
		cachedResult?: DbExplorerGridResult | null;
		onResultLoaded?: (result: DbExplorerGridResult) => void;
		onClose: () => void;
	}

	let {
		explorer,
		connectionId,
		txSessionId = null,
		target,
		value,
		mode,
		anchorRect,
		cachedResult = null,
		onResultLoaded,
		onClose
	}: Props = $props();

	let popoverEl = $state<HTMLDivElement | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let result = $state<DbExplorerGridResult | null>(null);
	let activeRowIndex = $state(0);

	let isHoverMode = $derived(mode === 'hover');

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	const POPOVER_WIDTH = 288;
	const EST_HEIGHT = 140;
	const MAX_DETAIL_FIELDS = 2;

	const EXCLUDED_COL_TYPE_RE =
		/\b(text|tinytext|mediumtext|longtext|ntext|clob|blob|tinyblob|mediumblob|longblob|bytea|varbinary|binary|image|json|jsonb|xml|geometry|geography|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection|box|circle|path|line|lseg|tsvector|tsquery|hstore)\b|\[\]/i;

	const ALLOWED_SCALAR_TYPE_RE =
		/\b(int|integer|bigint|smallint|tinyint|mediumint|serial|bigserial|smallserial|varchar|character varying|char|character|nvarchar|nchar|citext|bool|boolean|decimal|numeric|float|double|real|money|date|datetime|datetime2|smalldatetime|datetimeoffset|timestamp|timestamptz|time|year|uuid|uniqueidentifier|enum)\b/i;

	const STRING_SCALAR_TYPE_RE = /\b(varchar|character varying|char|character|nvarchar|nchar|citext)\b/i;

	const PRIORITY_TITLE_NAMES = [
		'name',
		'title',
		'label',
		'email',
		'slug',
		'full_name',
		'display_name',
		'username'
	];

	function isAllowedScalarColumn(col: DbExplorerColumn, val: unknown): boolean {
		const rawType = (col.type || '').trim();
		if (EXCLUDED_COL_TYPE_RE.test(rawType)) return false;
		if (val !== null && val !== undefined && typeof val === 'object') return false;
		if (rawType && !ALLOWED_SCALAR_TYPE_RE.test(rawType)) return false;
		return true;
	}

	let placement = $derived.by(() => {
		const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
		const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
		const spaceBelow = vh - anchorRect.bottom - 10;
		const flipAbove = spaceBelow < EST_HEIGHT && anchorRect.top > spaceBelow;
		const top = flipAbove
			? Math.max(10, anchorRect.top - EST_HEIGHT - 6)
			: Math.min(vh - 120, anchorRect.bottom + 6);
		const left = Math.max(10, Math.min(anchorRect.left, vw - POPOVER_WIDTH - 10));
		return {
			top,
			left,
			origin: flipAbove ? 'bottom left' : 'top left'
		};
	});

	let activeRow = $derived(result?.rows[activeRowIndex]);

	let scalarSummary = $derived.by(() => {
		if (!result || !activeRow) {
			return {
				titleCol: null as DbExplorerColumn | null,
				titleText: null as string | null,
				detailCols: [] as DbExplorerColumn[]
			};
		}

		const scalarCols = result.columns.filter((col) =>
			isAllowedScalarColumn(col, activeRow![col.name])
		);

		// Promote primary human-readable string column:
		// 1) exact priority name match (name, title, label, email, slug, ...)
		// 2) suffix/contains match on string scalar column
		// 3) first non-empty varchar/char column (preferring non-refColumn)
		let titleCol: DbExplorerColumn | null = null;

		const hasReadableValue = (col: DbExplorerColumn) => {
			const v = activeRow![col.name];
			return typeof v === 'string' && v.trim().length > 0;
		};

		for (const pref of PRIORITY_TITLE_NAMES) {
			const match = scalarCols.find(
				(c) => c.name.toLowerCase() === pref && hasReadableValue(c)
			);
			if (match) {
				titleCol = match;
				break;
			}
		}

		if (!titleCol) {
			titleCol =
				scalarCols.find(
					(c) =>
						STRING_SCALAR_TYPE_RE.test(c.type || '') &&
						/(name|title|label|email|slug)/i.test(c.name) &&
						hasReadableValue(c)
				) ?? null;
		}

		if (!titleCol) {
			titleCol =
				scalarCols.find(
					(c) =>
						STRING_SCALAR_TYPE_RE.test(c.type || '') &&
						c.name.toLowerCase() !== target.refColumn.toLowerCase() &&
						hasReadableValue(c)
				) ??
				scalarCols.find(
					(c) => STRING_SCALAR_TYPE_RE.test(c.type || '') && hasReadableValue(c)
				) ??
				null;
		}

		const titleText = titleCol ? String(activeRow[titleCol.name]).trim() : null;

		// Remaining scalar fields (exclude promoted title and redundant refColumn shown in header)
		const remaining = scalarCols.filter((c) => {
			if (titleCol && c.name === titleCol.name) return false;
			if (c.name.toLowerCase() === target.refColumn.toLowerCase()) return false;
			return true;
		});

		const detailCols = remaining.slice(0, MAX_DETAIL_FIELDS);

		return {
			titleCol,
			titleText,
			detailCols
		};
	});

	$effect(() => {
		const connId = connectionId;
		const db = target.refDatabase;
		const tbl = target.refTable;
		const col = target.refColumn;
		const val = value;
		const tx = txSessionId;

		if (cachedResult) {
			result = cachedResult;
			loading = false;
			error = null;
			activeRowIndex = 0;
			return;
		}

		let cancelled = false;
		loading = true;
		error = null;
		result = null;
		activeRowIndex = 0;

		void explorer
			.fetchForeignKeyRecord({
				connectionId: connId,
				database: db,
				refTable: tbl,
				refColumn: col,
				value: val,
				txSessionId: tx
			})
			.then((res) => {
				if (cancelled) return;
				result = res;
				onResultLoaded?.(res);
			})
			.catch((err) => {
				if (cancelled) return;
				error = err instanceof Error ? err.message : m.dbe_fk_load_failed();
			})
			.finally(() => {
				if (!cancelled) loading = false;
			});

		return () => {
			cancelled = true;
		};
	});

	function formatFieldValue(val: unknown): string {
		if (val === null || val === undefined) return 'NULL';
		const str = String(val).replace(/\s+/g, ' ');
		return str.length > 72 ? `${str.slice(0, 72)}…` : str;
	}

	async function copyField(colName: string, val: unknown) {
		if (isHoverMode) return;
		const refTable = target.refTable;
		try {
			const text = val === null || val === undefined ? 'NULL' : String(val);
			await navigator.clipboard?.writeText(text);
			explorer.showToast(m.dbe_fk_copied({ target: `${refTable}.${colName}` }), 'info');
		} catch {
			explorer.showToast(m.dbe_fk_clipboard_unavailable(), 'error');
		}
	}

	function handleWindowPointerDown(e: PointerEvent) {
		if (isHoverMode) return;
		if (!popoverEl) return;
		if (e.target instanceof Node && popoverEl.contains(e.target)) return;
		onClose();
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}
</script>

<svelte:window onpointerdown={handleWindowPointerDown} onkeydown={handleWindowKeydown} />

<div
	use:portal
	bind:this={popoverEl}
	in:subtleShift={MENU_IN}
	out:subtleShift={MENU_OUT}
	role={isHoverMode ? 'tooltip' : 'dialog'}
	aria-label={m.dbe_fk_aria({ table: target.refTable })}
	class="overlay-bloom-cool fixed z-[65] flex flex-col overflow-hidden rounded-[12px]"
	style:top="{placement.top}px"
	style:left="{placement.left}px"
	style:width="{POPOVER_WIDTH}px"
	style:transform-origin={placement.origin}
>
	<!-- Header Hierarchy: quiet table/FK eyebrow + promoted human-readable title -->
	<div class="flex flex-col gap-1 border-b border-line px-3 py-2">
		<div class="flex items-center justify-between gap-2">
			<div class="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-ink-muted">
				<PhIcon name="link-simple" size={11} class="shrink-0 text-acc" />
				<span class="truncate font-medium text-ink-muted">{target.refTable}</span>
				<span class="shrink-0 opacity-50">·</span>
				<span class="truncate tabular-nums">
					{target.refColumn} = {formatFieldValue(value)}
				</span>
			</div>

			{#if !isHoverMode}
				<Button
					variant="ghost"
					size="xs"
					iconOnly
					aria-label={m.dbe_fk_close_aria()}
					onclick={onClose}
				>
					<PhIcon name="x" size={12} />
				</Button>
			{/if}
		</div>

		{#if loading}
			<div class="h-4 w-3/4 animate-pulse rounded bg-sel"></div>
		{:else if !error && activeRow}
			<div class="truncate text-[13px] font-semibold leading-snug text-ink" title={scalarSummary.titleText ?? undefined}>
				{scalarSummary.titleText ?? `${target.refTable} #${formatFieldValue(value)}`}
			</div>
		{/if}
	</div>

	<!-- Compact Scalar Key-Value Body (max 2 remaining scalar fields) -->
	<div class="px-2 py-1.5">
		{#if loading}
			<div class="flex flex-col gap-1.5 px-1 py-0.5">
				<div class="grid grid-cols-[84px_1fr] gap-2">
					<div class="h-3.5 animate-pulse rounded bg-sel"></div>
					<div class="h-3.5 animate-pulse rounded bg-sel opacity-70"></div>
				</div>
				<div class="grid grid-cols-[84px_1fr] gap-2">
					<div class="h-3.5 animate-pulse rounded bg-sel"></div>
					<div class="h-3.5 animate-pulse rounded bg-sel opacity-70"></div>
				</div>
			</div>
		{:else if error}
			<div class="p-0.5">
				<StatusNotice tone="error">{error}</StatusNotice>
			</div>
		{:else if !result || !activeRow}
			<div class="px-1 py-2 text-xs text-ink-muted">
				{m.dbe_fk_no_match_prefix()}<span class="font-mono text-ink">{target.refTable}</span>{m.dbe_fk_no_match_suffix()}
			</div>
		{:else if scalarSummary.detailCols.length === 0}
			<div class="px-1 py-1 text-[11px] text-ink-muted">
				{m.dbe_fk_no_extra_fields()}
			</div>
		{:else}
			<div class="flex flex-col gap-0.5">
				{#each scalarSummary.detailCols as col (col.name)}
					{@const fieldVal = activeRow[col.name]}
					{@const isNull = fieldVal === null || fieldVal === undefined}
					{#if isHoverMode}
						<div class="grid grid-cols-[minmax(76px,38%)_1fr] items-baseline gap-2 px-1 py-0.5 font-mono text-xs">
							<span class="truncate text-ink-muted">{col.name}</span>
							<span
								class="min-w-0 truncate tabular-nums {isNull
									? 'italic text-ink-muted/70'
									: typeof fieldVal === 'boolean'
										? 'text-syntax-bool'
										: typeof fieldVal === 'number'
											? 'text-syntax-num'
											: 'text-ink'}"
							>
								{formatFieldValue(fieldVal)}
							</span>
						</div>
					{:else}
						<button
							type="button"
							class="grid w-full grid-cols-[minmax(76px,38%)_1fr] items-baseline gap-2 rounded-r1 px-1 py-0.5 text-left font-mono text-xs transition-[background-color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.99]"
							data-tip={m.dbe_fk_click_copy_tip()}
							onclick={() => void copyField(col.name, fieldVal)}
						>
							<span class="truncate text-ink-muted">{col.name}</span>
							<span
								class="min-w-0 truncate tabular-nums {isNull
									? 'italic text-ink-muted/70'
									: typeof fieldVal === 'boolean'
										? 'text-syntax-bool'
										: typeof fieldVal === 'number'
											? 'text-syntax-num'
											: 'text-ink'}"
							>
								{formatFieldValue(fieldVal)}
							</span>
						</button>
					{/if}
				{/each}
			</div>
		{/if}
	</div>
</div>
