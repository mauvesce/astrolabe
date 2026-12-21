<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { NOTICE_IN, subtleShift } from './ui/transitions';
	import { Button, Modal, StatusNotice } from './ui';

	interface Props {
		store: WorkspaceStore;
		onClose: () => void;
	}

	let { store, onClose }: Props = $props();

	let result = $derived(store.exportRunResult);

	async function copyJsonAgain() {
		if (!result?.jsonContent) return;
		try {
			await navigator.clipboard?.writeText(result.jsonContent);
			store.exportCopiedJsonNotice = true;
			setTimeout(() => {
				store.exportCopiedJsonNotice = false;
			}, 1500);
		} catch {
			// clipboard unavailable
		}
	}

	function downloadJsonAgain() {
		if (!result?.jsonContent || !result.filename) return;
		store.triggerTextDownload(result.filename, result.jsonContent, 'application/json;charset=utf-8');
	}

	function downloadCsvAgain() {
		if (!result?.csvContent || !result.filename) return;
		store.triggerTextDownload(result.filename, result.csvContent, 'text/csv;charset=utf-8');
	}

	function downloadXlsxAgain() {
		if (!result?.downloadUrl || !result.filename) return;
		store.triggerDownloadUrl(result.filename, result.downloadUrl);
	}
</script>

<Modal
	open={true}
	{onClose}
	size="sm"
	closeOnBackdrop={!store.exportRunning}
	ariaLabel={m.sql_export_progress_aria()}
>
	{#snippet header()}
		<div class="flex items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex items-center gap-2 text-sm font-semibold text-ink">
				{#if store.exportRunning}
					<PhIcon name="arrows-clockwise" size={17} class="animate-spin text-acc" />
					<span>{m.sql_export_running()}</span>
				{:else if store.exportProgressError}
					<PhIcon name="warning-circle" size={17} class="text-danger" />
					<span>{m.sql_export_failed()}</span>
				{:else}
					<PhIcon name="check-circle" weight="fill" size={17} class="text-method-get" />
					<span>{m.sql_export_ready()}</span>
				{/if}
			</div>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label={m.sql_export_close_aria()}
				tooltip={store.exportRunning ? m.sql_export_hide_tip() : m.common_close()}
				onclick={onClose}
			>
				<PhIcon name="x" size={15} />
			</Button>
		</div>
	{/snippet}

	<!-- Progress Bar & Status -->
	<div class="space-y-2 bg-field px-5 py-3 shadow-inset-line">
		<div class="flex items-center justify-between gap-2 text-xs">
			<span class="truncate font-medium text-ink">{store.exportProgressLabel || m.sql_export_preparing()}</span>
			<span class="shrink-0 font-mono text-ink-muted tabular-nums">
				{store.exportProgressPercent}%
			</span>
		</div>
		<progress
			class="bench-progress"
			value={store.exportProgressPercent}
			max="100"
			aria-label={m.sql_export_percent_aria()}
		></progress>
	</div>

	<!-- Body: Query Progress & Output Sheets -->
	<div class="min-h-0 flex-1 overflow-auto p-5">
		{#if store.exportProgressError}
			<StatusNotice tone="error" class="mb-3 rounded-r2">
				{store.exportProgressError}
			</StatusNotice>
		{/if}

		{#if store.exportProgressQueries.length > 0}
			<div class="mb-4 space-y-1.5">
				<div class="text-xs font-semibold text-ink-muted">{m.sql_export_queries_executed()}</div>
				{#each store.exportProgressQueries as item (item.queryId)}
					<div
						in:subtleShift={NOTICE_IN}
						class="flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2 text-xs"
					>
						<div class="flex min-w-0 items-center gap-2">
							<PhIcon name="check-circle" weight="fill" size={14} class="shrink-0 text-method-get" />
							<span class="truncate font-medium text-ink">{item.queryName}</span>
							<span class="text-ink-muted">·</span>
							<span class="truncate font-mono text-ink-muted">{item.sheetName}</span>
						</div>
						<span class="shrink-0 font-mono text-ink-muted tabular-nums">
							{m.sql_export_rows_count({ count: String(item.rowsFetched) })}
						</span>
					</div>
				{/each}
			</div>
		{/if}

		{#if result && !store.exportRunning}
			<div in:subtleShift={NOTICE_IN} class="space-y-3">
				<div class="flex items-center justify-between text-xs text-ink-muted">
					<span>
						{m.sql_export_output_prefix()} <span class="font-mono font-medium text-ink">{result.filename}</span>
						· <span class="tabular-nums">{m.sql_export_total_rows({ count: String(result.totalRows) })}</span>
					</span>
					<span class="font-mono tabular-nums">{result.durationMs} ms</span>
				</div>

				{#if result.sheets.length > 0}
					<div class="space-y-1 pt-2 shadow-inset-top">
						<div class="pb-1 text-xs font-semibold text-ink-muted">
							{result.format === 'xlsx' ? m.sql_export_workbook_sheets() : m.sql_export_output_summary()}
						</div>
						{#each result.sheets as sheet (sheet.sheetName)}
							<div class="flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2 text-xs">
								<span class="truncate font-mono text-ink">{sheet.sheetName}</span>
								<span class="shrink-0 font-mono text-ink-muted tabular-nums">
									{m.sql_export_rows_cols({ rows: String(sheet.rowCount), cols: String(sheet.columnCount) })}
								</span>
							</div>
						{/each}
					</div>
				{/if}

				{#if result.format === 'json' && result.jsonContent}
					<pre class="max-h-40 overflow-auto rounded-r2 bg-field p-3 font-mono text-xs text-ink">{result.jsonContent}</pre>
				{:else if result.format === 'zip'}
					<div class="text-xs text-ink-muted tabular-nums">
						{(result.zipFileCount ?? 0) === 1
							? m.sql_export_zip_archived_one()
							: m.sql_export_zip_archived_other({ count: String(result.zipFileCount ?? 0) })}{result.zipSkippedCount
							? ` ${m.sql_export_zip_skipped({ count: String(result.zipSkippedCount) })}`
							: ''}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#snippet footer()}
		{#if result && !store.exportRunning}
			{#if result.format === 'json' && result.jsonContent}
				<Button onclick={copyJsonAgain}>
					<PhIcon name="copy" activeName="check" active={store.exportCopiedJsonNotice} size={14} />
					<span>{store.exportCopiedJsonNotice ? m.common_copied() : m.sql_export_copy_json()}</span>
				</Button>
				<Button onclick={downloadJsonAgain}>
					<PhIcon name="download-simple" size={14} />
					<span>{m.sql_export_download()}</span>
				</Button>
			{:else if result.format === 'csv' && result.csvContent}
				<Button onclick={downloadCsvAgain}>
					<PhIcon name="download-simple" size={14} />
					<span>{m.sql_export_download()}</span>
				</Button>
			{:else if (result.format === 'xlsx' || result.format === 'zip') && result.downloadUrl}
				<Button onclick={downloadXlsxAgain}>
					<PhIcon name="download-simple" size={14} />
					<span>{m.sql_export_download()}</span>
				</Button>
			{/if}
		{/if}
		<Button
			variant={store.exportRunning ? 'default' : 'primary'}
			onclick={onClose}
		>
			{store.exportRunning ? m.sql_export_hide() : m.sql_export_done()}
		</Button>
	{/snippet}
</Modal>
