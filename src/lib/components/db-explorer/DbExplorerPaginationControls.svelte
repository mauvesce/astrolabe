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
		 * When true/false (defined), indicates open-ended LIMIT+1 pagination where
		 * exact total row count is unknown (e.g. SQL Console auto-LIMIT).
		 */
		hasMore?: boolean;
		disabled?: boolean;
		pageSizeOptions?: SelectOption[];
		onPageChange: (nextPage: number) => void;
		onPageSizeChange: (nextPageSize: number) => void;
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
		disabled = false,
		pageSizeOptions = defaultPageSizeOptions,
		onPageChange,
		onPageSizeChange
	}: Props = $props();

	let isOpenEnded = $derived(hasMore !== undefined);

	let rangeLabel = $derived.by(() => {
		if (!hasResult) return '—';
		if (totalRows === 0) return '0 rows';
		const start = (page - 1) * pageSize + 1;
		const end = Math.min(page * pageSize, totalRows);
		if (isOpenEnded) {
			return hasMore ? `${start}–${end}+` : `${start}–${end}`;
		}
		return `${start}–${end} of ${totalRows}`;
	});

	let canGoPrev = $derived(hasResult && page > 1 && !loading && !disabled);
	let canGoNext = $derived(
		hasResult && !loading && !disabled && (isOpenEnded ? Boolean(hasMore) : page < totalPages)
	);
</script>

<div class="flex items-center gap-0.5">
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
		class="w-auto min-w-20"
		aria-label="Rows per page"
		triggerLabel={rangeLabel}
		options={pageSizeOptions}
		value={pageSize}
		onChange={(val) => onPageSizeChange(Number(val))}
	/>
	<Button
		variant="ghost"
		size="sm"
		iconOnly
		disabled={!canGoNext}
		aria-label="Next page"
		tooltip="Next page"
		onclick={() => onPageChange(isOpenEnded ? page + 1 : Math.min(totalPages, page + 1))}
	>
		<PhIcon name="caret-right" size={13} />
	</Button>
	{#if !isOpenEnded}
		<Button
			variant="ghost"
			size="sm"
			iconOnly
			disabled={!canGoNext}
			aria-label="Last page"
			tooltip="Last page"
			onclick={() => onPageChange(totalPages)}
		>
			<PhIcon name="caret-double-right" size={13} />
		</Button>
	{/if}
</div>
