<script lang="ts">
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
	ariaLabel="Database export progress"
>
	{#snippet header()}
		<div class="flex items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex items-center gap-2 text-sm font-semibold text-ink">
				{#if store.exportRunning}
					<PhIcon name="arrows-clockwise" size={17} class="animate-spin text-acc" />
					<span>Running Export…</span>
				{:else if store.exportProgressError}
					<PhIcon name="warning-circle" size={17} class="text-danger" />
					<span>Export Failed</span>
				{:else}
					<PhIcon name="check-circle" weight="fill" size={17} class="text-method-get" />
					<span>Export Ready</span>
				{/if}
			</div>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Close export progress"
				tooltip={store.exportRunning ? 'Hide progress window' : 'Close'}
				onclick={onClose}
			>
				<PhIcon name="x" size={15} />
			</Button>
		</div>
	{/snippet}

	<!-- Progress Bar & Status -->
	<div class="space-y-2 bg-field px-5 py-3 shadow-inset-line">
		<div class="flex items-center justify-between gap-2 text-xs">
			<span class="truncate font-medium text-ink">{store.exportProgressLabel || 'Preparing…'}</span>
			<span class="shrink-0 font-mono text-ink-muted tabular-nums">
				{store.exportProgressPercent}%
			</span>
		</div>
		<progress
			class="bench-progress"
			value={store.exportProgressPercent}
			max="100"
			aria-label="Export completion percentage"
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
				<div class="text-xs font-semibold text-ink-muted">Queries Executed</div>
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
							{item.rowsFetched} rows
						</span>
					</div>
				{/each}
			</div>
		{/if}

		{#if result && !store.exportRunning}
			<div in:subtleShift={NOTICE_IN} class="space-y-3">
				<div class="flex items-center justify-between text-xs text-ink-muted">
					<span>
						Output: <span class="font-mono font-medium text-ink">{result.filename}</span>
						· <span class="tabular-nums">{result.totalRows} total rows</span>
					</span>
					<span class="font-mono tabular-nums">{result.durationMs} ms</span>
				</div>

				{#if result.sheets.length > 0}
					<div class="space-y-1 pt-2 shadow-inset-top">
						<div class="pb-1 text-xs font-semibold text-ink-muted">
							{result.format === 'xlsx' ? 'Workbook Sheets' : 'Output Summary'}
						</div>
						{#each result.sheets as sheet (sheet.sheetName)}
							<div class="flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2 text-xs">
								<span class="truncate font-mono text-ink">{sheet.sheetName}</span>
								<span class="shrink-0 font-mono text-ink-muted tabular-nums">
									{sheet.rowCount} rows · {sheet.columnCount} cols
								</span>
							</div>
						{/each}
					</div>
				{/if}

				{#if result.format === 'json' && result.jsonContent}
					<div class="space-y-2 pt-2 shadow-inset-top">
						<div class="flex flex-wrap items-center justify-between gap-2 text-xs">
							<span class="text-ink-muted">JSON download triggered for {result.filename}.</span>
							<div class="flex items-center gap-1.5">
								<Button size="sm" onclick={copyJsonAgain}>
									<PhIcon name="copy" activeName="check" active={store.exportCopiedJsonNotice} size={13} />
									<span>{store.exportCopiedJsonNotice ? 'Copied' : 'Copy JSON'}</span>
								</Button>
								<Button size="sm" onclick={downloadJsonAgain}>
									<PhIcon name="download-simple" size={13} />
									<span>Download again</span>
								</Button>
							</div>
						</div>
						<pre class="max-h-40 overflow-auto rounded-r2 bg-field p-3 font-mono text-xs text-ink">{result.jsonContent}</pre>
					</div>
				{:else if result.format === 'csv' && result.csvContent}
					<div class="flex items-center justify-between rounded-r2 bg-field px-3 py-2 text-xs">
						<span class="text-ink-muted">CSV download triggered for {result.filename}.</span>
						<Button size="sm" onclick={downloadCsvAgain}>
							<PhIcon name="download-simple" size={13} />
							<span>Download again</span>
						</Button>
					</div>
				{:else if result.format === 'xlsx'}
					<div class="flex items-center justify-between rounded-r2 bg-field px-3 py-2 text-xs">
						<span class="text-ink-muted">XLSX download triggered for {result.filename}.</span>
						{#if result.downloadUrl}
							<Button size="sm" onclick={downloadXlsxAgain}>
								<PhIcon name="download-simple" size={13} />
								<span>Download again</span>
							</Button>
						{/if}
					</div>
				{:else if result.format === 'zip'}
					<div class="flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2 text-xs">
						<span class="text-ink-muted">
							ZIP archive ready: {result.zipFileCount ?? 0} file{result.zipFileCount === 1 ? '' : 's'}{result.zipSkippedCount ? ` (${result.zipSkippedCount} skipped)` : ''}.
						</span>
						{#if result.downloadUrl}
							<Button size="sm" class="shrink-0" onclick={downloadXlsxAgain}>
								<PhIcon name="download-simple" size={13} />
								<span>Download again</span>
							</Button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#snippet footer()}
		<Button
			variant={store.exportRunning ? 'default' : 'primary'}
			class="px-4 text-xs"
			onclick={onClose}
		>
			{store.exportRunning ? 'Hide' : 'Done'}
		</Button>
	{/snippet}
</Modal>
