<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type {
		DbExplorerColumn,
		DbExplorerRowRecord,
		DbExplorerTab
	} from '$lib/types/db-explorer';
	import {
		BUILTIN_COPY_FORMATS,
		formatGridSelection,
		parseCustomCopyFormatFilename,
		toCustomCopyFormatId
	} from '$lib/utils/db-explorer-copy';
	import PhIcon from '../PhIcon.svelte';
	import { Button, Select, type SelectOption } from '../ui';

	interface Props {
		explorer: DbExplorerStore;
		tab: DbExplorerTab;
		class?: string;
	}

	let { explorer, tab, class: extraClass = '' }: Props = $props();

	let scriptFileInput = $state<HTMLInputElement | null>(null);
	let copied = $state<boolean>(false);
	let copiedTimer: ReturnType<typeof setTimeout> | null = null;

	let result = $derived(tab.result);

	let orderedColumns = $derived.by((): DbExplorerColumn[] => {
		if (!result) return [];
		if (tab.columnOrder.length === 0) return result.columns;
		const byName = new Map(result.columns.map((c) => [c.name, c]));
		const ordered: DbExplorerColumn[] = [];
		for (const name of tab.columnOrder) {
			const c = byName.get(name);
			if (c) ordered.push(c);
		}
		for (const c of result.columns) {
			if (!ordered.some((x) => x.name === c.name)) ordered.push(c);
		}
		return ordered;
	});

	let displayRows = $derived.by((): DbExplorerRowRecord[] => {
		const fetched = result?.rows ?? [];
		if (tab.insertedRows.length === 0) return fetched;
		return [...tab.insertedRows, ...fetched];
	});

	let selectedRowKeySet = $derived(new Set(tab.selectedRowKeys));
	let selectedColumnSet = $derived(new Set(tab.selectedColumns));

	let effectiveSelectedRows = $derived.by((): DbExplorerRowRecord[] => {
		if (tab.selectedRowKeys.length === 0) return [];
		return displayRows.filter((r) => selectedRowKeySet.has(r.__rowKey));
	});

	let effectiveSelectedColumns = $derived.by((): DbExplorerColumn[] => {
		if (tab.selectedColumns.length === 0) return orderedColumns;
		return orderedColumns.filter((c) => selectedColumnSet.has(c.name));
	});

	let selectedRowCount = $derived(effectiveSelectedRows.length);

	let copyFormatOptions = $derived.by((): SelectOption[] => {
		const builtins: SelectOption[] = BUILTIN_COPY_FORMATS.map((opt) => ({
			value: opt.id,
			label: opt.label
		}));
		const customs: SelectOption[] = explorer.copyScripts.map((script) => ({
			value: toCustomCopyFormatId(script.filename),
			label: script.name,
			meta: 'MJS',
			keywords: `${script.name} ${script.filename}`
		}));
		return [...builtins, ...customs];
	});

	let activeCustomScript = $derived.by(() => {
		const fn = parseCustomCopyFormatFilename(explorer.selectedCopyFormat);
		if (!fn) return null;
		return explorer.copyScripts.find((s) => s.filename === fn) ?? null;
	});

	function getEffectiveValue(row: DbExplorerRowRecord, colName: string): unknown {
		const staged = tab.cellEdits[row.__rowKey]?.[colName];
		if (staged !== undefined) return staged.newValue;
		return row[colName];
	}

	async function copySelection() {
		const targetRows = effectiveSelectedRows.length > 0 ? effectiveSelectedRows : displayRows;
		const targetCols = effectiveSelectedColumns.length > 0 ? effectiveSelectedColumns : orderedColumns;
		if (targetRows.length === 0 || targetCols.length === 0) return;

		if (targetRows.length === 1 && targetCols.length === 1) {
			try {
				const val = getEffectiveValue(targetRows[0], targetCols[0].name);
				const text =
					val === null || val === undefined
						? 'NULL'
						: typeof val === 'object'
							? JSON.stringify(val)
							: String(val);
				await navigator.clipboard?.writeText(text);
				copied = true;
				if (copiedTimer) clearTimeout(copiedTimer);
				copiedTimer = setTimeout(() => (copied = false), 1200);
				explorer.showToast('Copied value', 'info');
			} catch (err) {
				explorer.showToast(
					err instanceof Error ? err.message : 'Failed to copy value',
					'error'
				);
			}
			return;
		}

		const colNames = targetCols.map((c) => c.name);
		const projectedRows = targetRows.map((row) => {
			const obj: Record<string, unknown> = {};
			for (const colName of colNames) {
				obj[colName] = getEffectiveValue(row, colName);
			}
			return obj;
		});

		try {
			const { text, label } = await formatGridSelection(
				explorer.selectedCopyFormat,
				{
					columns: colNames,
					rows: projectedRows,
					tableName: tab.objectName || tab.title,
					database: tab.database
				},
				explorer.copyScripts
			);
			await navigator.clipboard?.writeText(text);
			copied = true;
			if (copiedTimer) clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => (copied = false), 1200);
			explorer.showToast(
				`Copied ${targetRows.length} row${targetRows.length === 1 ? '' : 's'} as ${label}`,
				'info'
			);
		} catch (err) {
			explorer.showToast(
				err instanceof Error ? err.message : 'Failed to copy selection',
				'error'
			);
		}
	}

	async function handleScriptFileUpload(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input.files ? Array.from(input.files) : [];
		input.value = '';
		for (const file of files) {
			if (!file.name.toLowerCase().endsWith('.mjs')) {
				explorer.showToast(`"${file.name}" must be a .mjs file`, 'error');
				continue;
			}
			const content = await file.text();
			await explorer.uploadCopyScript(file.name, content);
		}
	}
</script>

<div class="flex h-8 min-w-0 items-center justify-between gap-2 text-xs {extraClass}">

	<div class="flex min-w-0 items-center gap-1">
	
		<input
			bind:this={scriptFileInput}
			type="file"
			accept=".mjs"
			multiple
			class="hidden"
			onchange={handleScriptFileUpload}
		/>
		<Select
			variant="ghost"
			size="sm"
			class="w-28 min-w-0 xl:w-36"
			aria-label="Copy format"
			tooltip="Copy format"
			options={copyFormatOptions}
			value={explorer.selectedCopyFormat}
			onChange={(val) => explorer.setCopyFormat(val)}
		/>
		<Button
			variant="ghost"
			size="sm"
			iconOnly
			disabled={displayRows.length === 0}
			aria-label="Copy selection"
			tooltip={selectedRowCount > 0 ? 'Copy selected rows (⌘C)' : 'Copy all visible rows'}
			onclick={() => void copySelection()}
		>
			<PhIcon
				name="copy"
				activeName="check"
				active={copied}
				size={14}
				class={copied ? 'text-method-get' : ''}
			/>
		</Button>
		<Button
			variant="ghost"
			size="sm"
			iconOnly
			aria-label="Upload copy script (.mjs)"
			tooltip="Upload global copy script (.mjs)"
			onclick={() => scriptFileInput?.click()}
		>
			<PhIcon name="upload-simple" size={14} />
		</Button>
		{#if activeCustomScript}
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				danger
				aria-label={`Delete ${activeCustomScript.name} copy script`}
				tooltip={`Remove "${activeCustomScript.name}"`}
				onclick={() => activeCustomScript && void explorer.deleteCopyScript(activeCustomScript.filename)}
			>
				<PhIcon name="trash" size={13} />
			</Button>
		{/if}
	</div>
</div>
