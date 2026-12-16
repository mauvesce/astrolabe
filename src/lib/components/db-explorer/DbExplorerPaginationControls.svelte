<script lang="ts">
	import PhIcon from '../PhIcon.svelte';
	import { Button, Select, type SelectOption } from '../ui';

	interface Props {
		page: number;
		pageSize: number;
		totalRows: number;
		totalPages: number;
		hasResult: boolean;
		loading?: boolean;
		/**
		 * When defined, indicates whether more pages exist beyond the current page
		 * (e.g. LIMIT+1 pagination).
		 */
		hasMore?: boolean;
		/**
		 * Whether totalRows represents an exact COUNT(*) rather than a LIMIT+1 estimate.
		 */
		exactCount?: boolean;
		/**
		 * True while an explicit COUNT(*) query is in flight.
		 */
		counting?: boolean;
		disabled?: boolean;
		pageSizeOptions?: SelectOption[];
		onPageChange: (nextPage: number) => void;
		onPageSizeChange: (nextPageSize: number) => void;
		onCountClick?: () => void;
	}

	const defaultPageSizeOptions: SelectOption[] = [25, 50, 100, 250].map((n) => ({
		value: n,
		label: `${n} rows`,
		mono: false
	}));

	let {
		page,
		pageSize,
		totalRows,
		totalPages,
		hasResult,
		loading = false,
		hasMore,
		exactCount,
		counting = false,
		disabled = false,
		pageSizeOptions = defaultPageSizeOptions,
		onPageChange,
		onPageSizeChange,
		onCountClick
	}: Props = $props();

	let isExact = $derived(exactCount ?? hasMore === false);

	let pageRange = $derived.by(() => {
		if (!hasResult || totalRows === 0) return { start: 0, end: 0 };
		const start = (page - 1) * pageSize + 1;
		const end = Math.min(page * pageSize, totalRows);
		return { start, end };
	});

	let rangeLabel = $derived.by(() => {
		if (!hasResult) return '—';
		if (totalRows === 0) return '0 rows';
		return `${pageRange.start}–${pageRange.end}`;
	});

	let countLabel = $derived.by(() => {
		if (!hasResult || totalRows === 0) return '';
		if (isExact) {
			return totalRows.toLocaleString('en-US');
		}
		if (hasMore) {
			return `${(pageRange.end + 1).toLocaleString('en-US')}+`;
		}
		return totalRows.toLocaleString('en-US');
	});

	let canGoPrev = $derived(hasResult && page > 1 && !loading && !disabled);
	let canGoNext = $derived(
		hasResult &&
			!loading &&
			!disabled &&
			(hasMore !== undefined ? Boolean(hasMore) : page < totalPages)
	);
	let canGoLast = $derived(canGoNext && isExact);
</script>

<div class="flex shrink-0 items-center gap-0.5">
	<Button
		variant="ghost"
		size="sm"
		iconOnly
		disabled={!canGoPrev}
		aria-label="First page"
		tooltip="First page"
		onclick={() => onPageChange(1)}
	>
		<PhIcon name="caret-double-left" size={13} />
	</Button>
	<Button
		variant="ghost"
		size="sm"
		iconOnly
		disabled={!canGoPrev}
		aria-label="Previous page"
		tooltip="Previous page"
		onclick={() => onPageChange(Math.max(1, page - 1))}
	>
		<PhIcon name="caret-left" size={13} />
	</Button>
	<Select
		variant="ghost"
		size="sm"
		mono
		disabled={loading || disabled}
		class="w-auto min-w-16"
		aria-label="Rows per page"
		triggerLabel={rangeLabel}
		options={pageSizeOptions}
		value={pageSize}
		onChange={(val) => onPageSizeChange(Number(val))}
	/>
	{#if countLabel}
		{#if onCountClick}
			<button
				type="button"
				disabled={loading || counting || disabled}
				class="inline-flex h-7 items-center gap-1 rounded-r1 px-1.5 font-mono text-xs tabular-nums text-ink-muted transition-[background-color,color,transform] duration-100 ease-ui hover:bg-hover hover:text-ink active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
				aria-label={isExact ? `Total ${countLabel} rows. Click to recount` : `At least ${countLabel} rows. Click to count exact total`}
				data-tip={counting
					? 'Counting rows…'
					: isExact
						? 'Click to refresh exact row count'
						: 'Click to count exact total rows'}
				onclick={() => onCountClick?.()}
			>
				<span>of</span>
				{#if counting}
					<PhIcon name="arrows-clockwise" size={12} class="animate-spin text-acc" />
				{:else}
					<span class={isExact ? 'text-ink' : ''}>{countLabel}</span>
				{/if}
			</button>
		{:else}
			<span class="px-1 font-mono text-xs tabular-nums text-ink-muted">
				of {countLabel}
			</span>
		{/if}
	{/if}
	<Button
		variant="ghost"
		size="sm"
		iconOnly
		disabled={!canGoNext}
		aria-label="Next page"
		tooltip="Next page"
		onclick={() => onPageChange(isExact ? Math.min(totalPages, page + 1) : page + 1)}
	>
		<PhIcon name="caret-right" size={13} />
	</Button>
	{#if onCountClick || isExact}
		<Button
			variant="ghost"
			size="sm"
			iconOnly
			disabled={!canGoLast}
			aria-label="Last page"
			tooltip={canGoNext && !isExact ? 'Click row count to enable last page' : 'Last page'}
			onclick={() => onPageChange(totalPages)}
		>
			<PhIcon name="caret-double-right" size={13} />
		</Button>
	{/if}
</div>
