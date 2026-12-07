<script lang="ts">
	import type { DbExplorerDatabase, DbExplorerFkMapping } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button, Select, type SelectOption } from '../ui';

	interface Props {
		tableColumns: string[];
		databases: DbExplorerDatabase[];
		currentDatabase: string;
		mappings: DbExplorerFkMapping[];
		onChange: (next: DbExplorerFkMapping[]) => void;
		onNeedDatabaseObjects?: (dbName: string) => void;
		onNeedTableDetail?: (dbName: string, tableName: string) => void;
	}

	let {
		tableColumns,
		databases,
		currentDatabase,
		mappings,
		onChange,
		onNeedDatabaseObjects,
		onNeedTableDetail
	}: Props = $props();

	let localColumnOptions = $derived<SelectOption[]>(
		tableColumns
			.filter((n) => n.trim())
			.map((name) => ({ value: name, label: name, mono: true }))
	);

	let databaseOptions = $derived<SelectOption[]>(
		databases.map((d) => ({
			value: d.name,
			label: d.name,
			mono: true,
			meta: d.name === currentDatabase ? 'current' : `${d.tables.length} tbl`
		}))
	);

	function getTablesForDatabase(dbName?: string): SelectOption[] {
		const targetDb = databases.find((d) => d.name === (dbName || currentDatabase));
		return (targetDb?.tables ?? []).map((t) => ({
			value: t.name,
			label: t.name,
			mono: true,
			meta: `${t.columns.length} col`
		}));
	}

	function getColumnsForRefTable(dbName?: string, tableName?: string): SelectOption[] {
		if (!tableName) return [];
		const targetDb = databases.find((d) => d.name === (dbName || currentDatabase));
		const tbl = targetDb?.tables.find((t) => t.name === tableName);
		return (tbl?.columns ?? []).map((c) => ({
			value: c.name,
			label: c.name,
			mono: true,
			meta: c.primaryKey ? `PK · ${c.type}` : c.type
		}));
	}

	function defaultRefColumnForTable(dbName: string | undefined, tableName: string): string {
		const targetDb = databases.find((d) => d.name === (dbName || currentDatabase));
		const tbl = targetDb?.tables.find((t) => t.name === tableName);
		if (!tbl || tbl.columns.length === 0) return '';
		return tbl.columns.find((c) => c.primaryKey)?.name ?? tbl.columns[0].name;
	}

	function updateRow(idx: number, patch: Partial<DbExplorerFkMapping>) {
		onChange(mappings.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
	}

	function handleRefDbChange(idx: number, nextDb: string) {
		const targetDb = databases.find((d) => d.name === nextDb);
		if (targetDb && !targetDb.objectsLoaded && !targetDb.loadingObjects) {
			onNeedDatabaseObjects?.(nextDb);
		}
		const firstTable = targetDb?.tables[0]?.name ?? '';
		const firstCol = firstTable ? defaultRefColumnForTable(nextDb, firstTable) : '';
		updateRow(idx, {
			refDatabase: nextDb,
			refTable: firstTable,
			refColumn: firstCol
		});
		if (firstTable) {
			const tbl = targetDb?.tables.find((t) => t.name === firstTable);
			if (tbl && !tbl.schemaLoaded && !tbl.loadingSchema) {
				onNeedTableDetail?.(nextDb, firstTable);
			}
		}
	}

	function handleRefTableChange(idx: number, nextTable: string) {
		const curDb = mappings[idx]?.refDatabase || currentDatabase;
		const targetDb = databases.find((d) => d.name === curDb);
		const tbl = targetDb?.tables.find((t) => t.name === nextTable);
		if (tbl && !tbl.schemaLoaded && !tbl.loadingSchema) {
			onNeedTableDetail?.(curDb, nextTable);
		}
		const nextCol = defaultRefColumnForTable(curDb, nextTable);
		updateRow(idx, {
			refTable: nextTable,
			refColumn: nextCol
		});
	}

	function addMappingRow() {
		const first = mappings[0];
		const usedCols = new Set(mappings.map((m) => m.column));
		const nextLocalCol = tableColumns.find((c) => !usedCols.has(c)) ?? tableColumns[0] ?? '';
		const refDatabase = first?.refDatabase || currentDatabase;
		const refTable = first?.refTable || '';
		const refColumn = refTable ? defaultRefColumnForTable(refDatabase, refTable) : '';
		onChange([
			...mappings,
			{
				id: `fkm_${Math.random().toString(36).slice(2, 8)}`,
				column: nextLocalCol,
				refDatabase,
				refTable,
				refColumn
			}
		]);
	}

	function removeMappingRow(idx: number) {
		if (mappings.length <= 1) return;
		onChange(mappings.filter((_, i) => i !== idx));
	}
</script>

<div class="space-y-1.5">
	<div class="grid grid-cols-1 gap-2 text-method font-medium text-ink-muted sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
		<span>Column</span>
		<span>Referenced database</span>
		<span>Referenced table</span>
		<span>Referenced column</span>
		<span class="hidden w-7 sm:block"></span>
	</div>

	<div class="space-y-1.5">
		{#each mappings as row, idx (row.id)}
			{@const rowDb = row.refDatabase || currentDatabase}
			{@const refTableOpts = getTablesForDatabase(rowDb)}
			{@const refColOpts = getColumnsForRefTable(rowDb, row.refTable)}
			<div class="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
				<Select
					size="sm"
					mono
					searchable
					searchPlaceholder="Search columns…"
					placeholder="Column…"
					aria-label="Local column"
					options={localColumnOptions}
					value={row.column}
					onChange={(v) => updateRow(idx, { column: v })}
				/>

				<Select
					size="sm"
					mono
					searchable
					searchPlaceholder="Search databases…"
					placeholder="Database…"
					aria-label="Referenced database"
					options={databaseOptions}
					value={rowDb}
					onChange={(v) => handleRefDbChange(idx, v)}
				/>

				<Select
					size="sm"
					mono
					searchable
					searchPlaceholder="Search tables…"
					placeholder="Table…"
					aria-label="Referenced table"
					disabled={refTableOpts.length === 0}
					options={refTableOpts}
					value={row.refTable}
					onChange={(v) => handleRefTableChange(idx, v)}
				/>

				<Select
					size="sm"
					mono
					searchable
					searchPlaceholder="Search columns…"
					placeholder="Column…"
					aria-label="Referenced column"
					disabled={refColOpts.length === 0}
					options={refColOpts}
					value={row.refColumn}
					onChange={(v) => updateRow(idx, { refColumn: v })}
				/>

				<Button
					variant="ghost"
					size="xs"
					iconOnly
					danger
					disabled={mappings.length <= 1}
					aria-label="Remove column mapping"
					tooltip="Remove mapping"
					onclick={() => removeMappingRow(idx)}
				>
					<PhIcon name="x" size={12} />
				</Button>
			</div>
		{/each}
	</div>

	<div class="pt-0.5">
		<Button size="xs" variant="ghost" onclick={addMappingRow}>
			<PhIcon name="plus" size={12} />
			<span>Add column mapping</span>
		</Button>
	</div>
</div>
