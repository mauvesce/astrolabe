<script lang="ts">
	import { tick } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import { getSqlEngineProfile } from '$lib/utils/sql-engines';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type {
		DbExplorerColumn,
		DbExplorerConstraint,
		DbExplorerConstraintKind,
		DbExplorerFkMapping,
		DbExplorerIndex,
		DbExplorerIndexColumn,
		DbExplorerIndexType,
		DbExplorerSchemaModalState,
		DbExplorerSchemaSubTab
	} from '$lib/types/db-explorer';
	import {
		generateAlterTableDdl,
		generateTableDdl
	} from '$lib/utils/db-explorer-engine';
	import PhIcon from '../PhIcon.svelte';
	import {
		Button,
		Checkbox,
		CodeMirror,
		Field,
		Input,
		Select,
		StatusNotice,
		Tabs,
		Toolbar,
		type SelectOption,
		type TabItem
	} from '../ui';
	import SchemaColumnPicker, { type SchemaColumnSpec } from './SchemaColumnPicker.svelte';
	import SchemaFkMappingEditor from './SchemaFkMappingEditor.svelte';

	interface Props {
		explorer: DbExplorerStore;
		modal: DbExplorerSchemaModalState;
		onRequestClose?: (afterClose?: () => void) => void;
	}

	let { explorer, modal, onRequestClose }: Props = $props();

	let conn = $derived(explorer.getConnection(modal.connectionId));
	let engine = $derived(conn?.engine ?? 'postgres');
	let engineProfile = $derived(getSqlEngineProfile(engine));
	let draft = $derived(modal.draft);
	let activeSubTab = $derived(modal.subTab);

	let typeOptions = $derived<SelectOption[]>(
		engineProfile.columnTypes.map((t) => ({ value: t, label: t, mono: true }))
	);

	const indexTypeOptions: SelectOption[] = (
		['BTREE', 'HASH', 'GIN', 'GIST', 'FULLTEXT'] as DbExplorerIndexType[]
	).map((t) => ({ value: t, label: t, mono: true }));

	const constraintKindOptions: SelectOption[] = (
		['FOREIGN KEY', 'UNIQUE', 'CHECK'] as DbExplorerConstraintKind[]
	).map((k) => ({ value: k, label: k, mono: true }));

	const fkActionOptions: SelectOption[] = (
		['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'] as const
	).map((a) => ({ value: a, label: a, mono: true }));

	let tableColumnNames = $derived(draft.columns.map((c) => c.name).filter(Boolean));
	let visibleConstraints = $derived(draft.constraints.filter((c) => c.kind !== 'PRIMARY KEY'));

	let preview = $derived.by(() => {
		if (modal.isNew || !modal.original) {
			return {
				sql: generateTableDdl(draft, engine, modal.database),
				hasDestructive: false
			};
		}
		return generateAlterTableDdl(modal.original, draft, engine, modal.database);
	});

	let hasChanges = $derived(
		Boolean(
			modal.isNew ||
				(modal.original &&
					JSON.stringify($state.snapshot(draft)) !== JSON.stringify($state.snapshot(modal.original)))
		)
	);

	const LENGTH_TYPES = new Set([
		'varchar',
		'char',
		'character varying',
		'character',
		'numeric',
		'decimal',
		'bit',
		'varbit'
	]);

	const AUTO_INCREMENT_TYPES = new Set([
		'bigint',
		'integer',
		'int',
		'smallint',
		'tinyint',
		'mediumint'
	]);

	function supportsLength(type: string): boolean {
		return LENGTH_TYPES.has(type.trim().toLowerCase());
	}

	function lengthPlaceholder(type: string): string {
		const norm = type.trim().toLowerCase();
		if (norm === 'numeric' || norm === 'decimal') return '10,2';
		if (norm === 'varchar' || norm === 'char' || norm === 'character varying' || norm === 'character') {
			return '255';
		}
		if (LENGTH_TYPES.has(norm)) return 'length';
		return '—';
	}

	function supportsAutoIncrement(type: string): boolean {
		return AUTO_INCREMENT_TYPES.has(type.trim().toLowerCase());
	}

	let originalColumnIds = $derived(
		new Set((modal.original?.columns ?? []).map((c) => c.id))
	);

	function canReorderColumn(col: DbExplorerColumn): boolean {
		if (
			!modal.isNew &&
			!engineProfile.capabilities.supportsReorderExistingColumns &&
			originalColumnIds.has(col.id)
		) {
			return false;
		}
		return true;
	}

	let validation = $derived.by(() => {
		const emptyTableName = !draft.name.trim();
		const emptyColumnIds = new Set<string>();
		const duplicateColumnIds = new Set<string>();
		const nameCounts = new Map<string, string[]>();

		for (const col of draft.columns) {
			const norm = col.name.trim().toLowerCase();
			if (!norm) {
				emptyColumnIds.add(col.id);
				continue;
			}
			const ids = nameCounts.get(norm) ?? [];
			ids.push(col.id);
			nameCounts.set(norm, ids);
		}

		let firstDuplicateName = '';
		for (const [norm, ids] of nameCounts.entries()) {
			if (ids.length > 1) {
				if (!firstDuplicateName) firstDuplicateName = norm;
				for (const id of ids) duplicateColumnIds.add(id);
			}
		}

		let firstIssue = '';
		if (emptyTableName) {
			firstIssue = m.dbe_schema_err_table_name();
		} else if (draft.columns.length === 0) {
			firstIssue = m.dbe_schema_err_min_col();
		} else if (emptyColumnIds.size > 0) {
			firstIssue = m.dbe_schema_err_empty_col();
		} else if (duplicateColumnIds.size > 0) {
			firstIssue = m.dbe_schema_err_dup_col({ name: firstDuplicateName });
		}

		return {
			emptyTableName,
			emptyColumnIds,
			duplicateColumnIds,
			hasIssues: Boolean(firstIssue),
			firstIssue
		};
	});

	let previewLineCount = $derived(preview.sql ? preview.sql.split('\n').length : 0);

	// Resizable & collapsible SQL Preview pane (persisted via explorer -> ui-state.json)
	let previewHeight = $state<number>(176);
	let previewCollapsed = $state<boolean>(false);
	let resizingPreview = $state<boolean>(false);
	let columnsScrollEl = $state<HTMLDivElement | null>(null);

	$effect(() => {
		previewHeight = explorer.schemaSqlPreviewHeight;
		previewCollapsed = explorer.schemaSqlPreviewCollapsed;
	});

	function togglePreviewCollapsed() {
		previewCollapsed = !previewCollapsed;
		explorer.setSchemaSqlPreview(previewHeight, previewCollapsed);
	}

	function startPreviewResize(e: PointerEvent) {
		if (e.button !== 0 || previewCollapsed) return;
		e.preventDefault();
		resizingPreview = true;
		const startY = e.clientY;
		const startHeight = previewHeight;
		const target = e.currentTarget as HTMLElement;
		target.setPointerCapture?.(e.pointerId);

		const onMove = (ev: PointerEvent) => {
			const delta = startY - ev.clientY;
			previewHeight = Math.max(96, Math.min(480, Math.round(startHeight + delta)));
		};

		const onUp = () => {
			resizingPreview = false;
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onUp);
			explorer.setSchemaSqlPreview(previewHeight, previewCollapsed);
		};

		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onUp);
	}

	let hasDestructive = $derived(
		preview.hasDestructive || /\bDROP\s+(COLUMN|INDEX|CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY)\b/i.test(preview.sql)
	);

	let subTabs = $derived<TabItem[]>([
		{ id: 'columns', label: m.dbe_schema_col_label_default(), count: draft.columns.length },
		{ id: 'indexes', label: m.dbe_schema_tab_indexes(), count: draft.indexes.length },
		{ id: 'constraints', label: m.dbe_schema_tab_constraints(), count: visibleConstraints.length },
		{ id: 'properties', label: m.dbe_schema_tab_properties() }
	]);

	function getIndexSpecs(idxObj: DbExplorerIndex): DbExplorerIndexColumn[] {
		if (idxObj.columnSpecs !== undefined) {
			return idxObj.columnSpecs;
		}
		return idxObj.columns.map((name) => ({ name, order: 'NONE' }));
	}

	function syncColumnsPkFromIndex(pkColumns: string[]) {
		const pkSet = new Set(pkColumns.filter(Boolean));
		for (const c of draft.columns) {
			c.primaryKey = pkSet.has(c.name);
			if (c.primaryKey) c.nullable = false;
		}
	}

	function renameDemotedPrimaryIndex(idxObj: DbExplorerIndex) {
		if (idxObj.name.toUpperCase() === 'PRIMARY') {
			const colPart =
				getIndexSpecs(idxObj)
					.map((s) => s.name)
					.filter(Boolean)
					.join('_') || '1';
			idxObj.name = `idx_${draft.name || 'table'}_${colPart}`;
		}
	}

	function syncPrimaryIndexFromColumns() {
		const pkCols = draft.columns.filter((c) => c.primaryKey).map((c) => c.name);
		const existingPkIdx = draft.indexes.find((i) => i.isPrimary);
		if (pkCols.length === 0) {
			if (existingPkIdx) {
				existingPkIdx.isPrimary = false;
				renameDemotedPrimaryIndex(existingPkIdx);
			}
			return;
		}
		const specs: DbExplorerIndexColumn[] = pkCols.map((name) => ({ name, order: 'NONE' }));
		if (existingPkIdx) {
			existingPkIdx.columns = pkCols;
			existingPkIdx.columnSpecs = specs;
			existingPkIdx.unique = true;
		} else {
			draft.indexes.unshift({
				id: `idx_${Math.random().toString(36).slice(2, 8)}`,
				name: engineProfile.defaultPrimaryKeyName(draft.name),
				type: 'BTREE',
				unique: true,
				isPrimary: true,
				columns: pkCols,
				columnSpecs: specs
			});
		}
	}

	function toggleIndexPrimary(idxObj: DbExplorerIndex) {
		if (idxObj.isPrimary) {
			idxObj.isPrimary = false;
			renameDemotedPrimaryIndex(idxObj);
			syncColumnsPkFromIndex([]);
			return;
		}
		for (const other of draft.indexes) {
			if (other.id !== idxObj.id && other.isPrimary) {
				other.isPrimary = false;
				renameDemotedPrimaryIndex(other);
			}
		}
		idxObj.isPrimary = true;
		idxObj.unique = true;
		const validSpecs = getIndexSpecs(idxObj).filter((s) => Boolean(s.name?.trim()));
		if (validSpecs.length === 0 && draft.columns[0]) {
			const fallbackName = draft.columns[0].name;
			idxObj.columns = [fallbackName];
			idxObj.columnSpecs = [{ name: fallbackName, order: 'NONE' }];
		}
		syncColumnsPkFromIndex(
			getIndexSpecs(idxObj)
				.map((s) => s.name)
				.filter(Boolean)
		);
	}

	function updateIndexColumns(idxObj: DbExplorerIndex, nextSpecs: SchemaColumnSpec[]) {
		const normalized: DbExplorerIndexColumn[] = nextSpecs.map((s) => ({
			name: s.name,
			order: s.order ?? 'NONE'
		}));
		idxObj.columnSpecs = normalized;
		idxObj.columns = normalized.map((s) => s.name).filter(Boolean);
		if (idxObj.isPrimary) {
			syncColumnsPkFromIndex(idxObj.columns);
		}
	}

	function removeIndex(indexId: string) {
		const target = draft.indexes.find((i) => i.id === indexId);
		draft.indexes = draft.indexes.filter((i) => i.id !== indexId);
		if (target?.isPrimary) {
			syncColumnsPkFromIndex([]);
		}
	}

	async function addColumn(focusNew = true) {
		const nextCol: DbExplorerColumn = {
			id: `col_${Math.random().toString(36).slice(2, 8)}`,
			name: `column_${draft.columns.length + 1}`,
			type: 'varchar',
			length: '255',
			nullable: true,
			primaryKey: false,
			autoIncrement: false,
			defaultValue: null,
			comment: ''
		};
		draft.columns.push(nextCol);
		if (focusNew) {
			await tick();
			const input = columnsScrollEl?.querySelector<HTMLInputElement>(
				`input[data-col-name-id="${nextCol.id}"]`
			);
			if (input) {
				input.scrollIntoView({ block: 'nearest' });
				input.focus();
				input.select();
			}
		}
	}

	function handleColumnTypeChange(col: DbExplorerColumn, nextType: string) {
		col.type = nextType;
		if (!supportsLength(nextType)) {
			col.length = undefined;
		}
		if (!supportsAutoIncrement(nextType)) {
			col.autoIncrement = false;
		}
	}

	function handleColumnsKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			void addColumn(true);
		}
	}

	function removeColumn(idx: number) {
		const removed = draft.columns[idx];
		draft.columns.splice(idx, 1);
		if (removed?.primaryKey) {
			syncPrimaryIndexFromColumns();
		}
	}

	function moveColumn(idx: number, delta: -1 | 1) {
		const target = idx + delta;
		if (target < 0 || target >= draft.columns.length) return;
		const [item] = draft.columns.splice(idx, 1);
		draft.columns.splice(target, 0, item);
	}

	function addIndex() {
		const firstCol = draft.columns[0]?.name || 'id';
		const nextIdx: DbExplorerIndex = {
			id: `idx_${Math.random().toString(36).slice(2, 8)}`,
			name: `idx_${draft.name}_${draft.indexes.length + 1}`,
			type: 'BTREE',
			unique: false,
			isPrimary: false,
			columns: [firstCol],
			columnSpecs: [{ name: firstCol, order: 'NONE' }]
		};
		draft.indexes.push(nextIdx);
	}

	function createDefaultFkMappings(con?: DbExplorerConstraint): DbExplorerFkMapping[] {
		const firstCol = con?.columns[0] || draft.columns[0]?.name || '';
		const currentDbObj = conn?.databases.find((d) => d.name === modal.database);
		const fallbackTable =
			con?.refTable ||
			currentDbObj?.tables.find((t) => t.name !== draft.name)?.name ||
			currentDbObj?.tables[0]?.name ||
			'';
		const refTblObj = currentDbObj?.tables.find((t) => t.name === fallbackTable);
		const fallbackRefCol =
			con?.refColumns?.[0] ||
			refTblObj?.columns.find((c) => c.primaryKey)?.name ||
			refTblObj?.columns[0]?.name ||
			'';
		return [
			{
				id: `fkm_${Math.random().toString(36).slice(2, 8)}`,
				column: firstCol,
				refDatabase: con?.refDatabase || modal.database,
				refTable: fallbackTable,
				refColumn: fallbackRefCol
			}
		];
	}

	function addConstraint() {
		const firstCol = draft.columns[0]?.name || 'id';
		const nextCon: DbExplorerConstraint = {
			id: `con_${Math.random().toString(36).slice(2, 8)}`,
			name: `fk_${draft.name}_${visibleConstraints.length + 1}`,
			kind: 'FOREIGN KEY',
			columns: [firstCol],
			refDatabase: modal.database,
			fkMappings: createDefaultFkMappings(),
			onDelete: 'RESTRICT',
			onUpdate: 'CASCADE'
		};
		const firstMap = nextCon.fkMappings?.[0];
		if (firstMap) {
			nextCon.columns = firstMap.column ? [firstMap.column] : [];
			nextCon.refDatabase = firstMap.refDatabase;
			nextCon.refTable = firstMap.refTable;
			nextCon.refColumns = firstMap.refColumn ? [firstMap.refColumn] : [];
		}
		draft.constraints.push(nextCon);
	}

	function handleConstraintKindChange(con: DbExplorerConstraint, nextKind: DbExplorerConstraintKind) {
		con.kind = nextKind;
		if (nextKind === 'FOREIGN KEY') {
			if (!con.fkMappings || con.fkMappings.length === 0) {
				const mappings = createDefaultFkMappings(con);
				updateFkMappings(con, mappings);
			}
		} else if (nextKind === 'UNIQUE') {
			if (con.columns.length === 0 && draft.columns[0]) {
				con.columns = [draft.columns[0].name];
			}
		} else if (nextKind === 'CHECK') {
			if (!con.checkExpression) {
				con.checkExpression = '';
			}
		}
	}

	function updateFkMappings(con: DbExplorerConstraint, nextMappings: DbExplorerFkMapping[]) {
		con.fkMappings = nextMappings;
		con.columns = nextMappings.map((m) => m.column).filter(Boolean);
		con.refDatabase = nextMappings[0]?.refDatabase || modal.database;
		con.refTable = nextMappings[0]?.refTable || '';
		con.refColumns = nextMappings.map((m) => m.refColumn).filter(Boolean);
	}

	function removeConstraint(constraintId: string) {
		draft.constraints = draft.constraints.filter((c) => c.id !== constraintId);
	}

	function handleSave() {
		if (hasDestructive) {
			explorer.confirmModal = {
				title: m.dbe_schema_destructive_title({ name: draft.name }),
				message: m.dbe_schema_destructive_msg(),
				codeSnippet: preview.sql,
				confirmLabel: m.dbe_schema_execute_ddl(),
				danger: true,
				onConfirm: async () => {
					explorer.confirmModal = null;
					await explorer.applySchemaModal();
				}
			};
		} else {
			void explorer.applySchemaModal();
		}
	}

	function resetDraft() {
		if (modal.original) {
			modal.draft = structuredClone($state.snapshot(modal.original));
			explorer.showToast(m.dbe_schema_reset_toast(), 'info');
		}
	}
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
	<!-- Schema modal header toolbar -->
	<Toolbar borderBottom density="md" class="px-4">
		<div class="flex min-w-0 flex-1 items-center gap-2">
			<span class="min-w-0 truncate font-mono text-xs text-ink-muted">
				{conn?.name} / {modal.database} /
			</span>
			<Input
				size="sm"
				mono
				class="w-36 shrink-0 font-semibold sm:w-48 {validation.emptyTableName
					? '!border-danger/70 focus:!border-danger'
					: ''}"
				aria-label={m.dbe_schema_table_name_label()}
				aria-invalid={validation.emptyTableName}
				title={validation.emptyTableName ? m.dbe_schema_err_table_name() : undefined}
				disabled={Boolean(modal.applying)}
				placeholder="table_name"
				bind:value={draft.name}
			/>
			{#if modal.isNew}
				<span class="shrink-0 font-mono text-method font-semibold text-acc">{m.dbe_schema_new_table_badge()}</span>
			{:else if hasChanges}
				<span class="shrink-0 font-mono text-method font-semibold text-method-put">{m.dbe_schema_modified_badge()}</span>
			{/if}
		</div>

		<div class="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
			{#if !modal.isNew}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					disabled={Boolean(modal.applying)}
					aria-label={m.dbe_schema_open_data_aria()}
					tooltip={m.dbe_sb_open_data_grid()}
					onclick={() => {
						const { connectionId, database, objectName } = modal;
						const openGrid = () => void explorer.openTableTab(connectionId, database, objectName);
						if (onRequestClose) {
							onRequestClose(openGrid);
						} else {
							explorer.closeSchemaModal();
							openGrid();
						}
					}}
				>
					<PhIcon name="table" size={15} />
				</Button>
			{/if}
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				disabled={!hasChanges || modal.isNew || Boolean(modal.applying)}
				aria-label={m.dbe_schema_revert_aria()}
				tooltip={m.dbe_schema_revert_tip()}
				onclick={resetDraft}
			>
				<PhIcon name="arrow-u-up-left" size={15} />
			</Button>
			{#if modal.applying}
				<Button
					variant="outline"
					danger
					size="sm"
					onclick={() => explorer.cancelSchemaApply()}
				>
					<PhIcon name="stop" size={13} />
					<span>{m.common_cancel()}</span>
				</Button>
			{/if}
			<Button
				variant="primary"
				size="sm"
				disabled={!hasChanges || validation.hasIssues || Boolean(modal.applying)}
				tooltip={validation.firstIssue || undefined}
				onclick={handleSave}
			>
				{#if modal.applying}
					<PhIcon name="circle-notch" size={14} class="animate-spin" />
					<span>{modal.isNew ? m.dbe_schema_creating() : m.dbe_schema_applying()}</span>
				{:else}
					<PhIcon name="floppy-disk" size={14} />
					<span>{modal.isNew ? m.dbe_schema_create_table() : m.dbe_schema_apply_changes()}</span>
				{/if}
			</Button>
			<span class="mx-1 h-4 w-px bg-line"></span>
			<Button
				variant="ghost"
				size="sm"
				iconOnly
				disabled={Boolean(modal.applying)}
				aria-label={m.dbe_schema_close_aria()}
				tooltip={m.common_close()}
				onclick={() => (onRequestClose ? onRequestClose() : explorer.closeSchemaModal())}
			>
				<PhIcon name="x" size={16} />
			</Button>
		</div>
	</Toolbar>

	<!-- Larger, spacious schema section tabs (Columns, Indexes, Constraints, Properties) -->
	<div class="flex min-h-0 flex-1 flex-col overflow-hidden {modal.applying ? 'pointer-events-none opacity-60' : ''}" inert={Boolean(modal.applying)}>
	<Tabs
		size="lg"
		class="px-5"
		items={subTabs}
		value={activeSubTab}
		onChange={(id) => (modal.subTab = id as DbExplorerSchemaSubTab)}
	/>

	<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
		{#if activeSubTab === 'columns'}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="flex min-h-0 flex-1 flex-col overflow-hidden"
				onkeydown={handleColumnsKeydown}
			>
				<div class="flex flex-none items-center justify-between gap-2 border-b border-line bg-elevated/60 px-4 py-2">
					<div class="flex items-center gap-2.5 text-xs text-ink-muted">
						<span class="tabular-nums">
							{draft.columns.length === 1
								? m.dbe_schema_col_count_one()
								: m.dbe_schema_col_count_other({ count: String(draft.columns.length) })}
						</span>
						{#if validation.firstIssue}
							<span class="text-danger">{validation.firstIssue}</span>
						{/if}
					</div>
					<div class="flex items-center gap-2">
						<span class="hidden text-[11px] text-ink-subtle sm:inline">{m.dbe_schema_cmd_enter_add()}</span>
						<Button size="xs" variant="default" onclick={() => void addColumn(true)}>
							<PhIcon name="plus" size={13} />
							<span>{m.dbe_schema_add_col()}</span>
						</Button>
					</div>
				</div>

				<div bind:this={columnsScrollEl} class="min-h-0 flex-1 overflow-auto p-4 pt-3">
					<div class="overflow-x-auto">
						<table class="w-full min-w-[860px] border-collapse text-left text-xs">
							<thead class="text-ink-muted shadow-inset-line">
								<tr class="h-8">
									<th class="w-12 px-1.5 font-medium">{m.dbe_schema_th_order()}</th>
									<th class="px-1.5 font-medium">{m.dbe_schema_th_col_name()}</th>
									<th class="w-36 px-1.5 font-medium">{m.dbe_schema_th_type()}</th>
									<th class="w-24 px-1.5 font-medium">{m.dbe_schema_th_length()}</th>
									<th class="w-14 px-1.5 text-center font-medium">{m.dbe_schema_th_null()}</th>
									<th class="w-12 px-1.5 text-center font-medium">{m.dbe_schema_th_pk()}</th>
									<th class="w-14 px-1.5 text-center font-medium">{m.dbe_schema_th_auto()}</th>
									<th class="w-36 px-1.5 font-medium">{m.dbe_schema_th_default()}</th>
									<th class="px-1.5 font-medium">{m.dbe_schema_th_comment()}</th>
									<th class="w-10 px-1.5"></th>
								</tr>
							</thead>
							<tbody class="divide-y divide-line">
								{#each draft.columns as col, idx (col.id)}
									{@const lengthAllowed = supportsLength(col.type)}
									{@const autoAllowed = supportsAutoIncrement(col.type)}
									{@const reorderAllowed = canReorderColumn(col)}
									{@const isEmptyName = validation.emptyColumnIds.has(col.id)}
									{@const isDuplicateName = validation.duplicateColumnIds.has(col.id)}
									{@const colNameIssue = isEmptyName
										? m.dbe_schema_col_name_req()
										: isDuplicateName
											? m.dbe_schema_col_name_dup()
											: undefined}
									<tr class="h-10 transition-colors duration-100 ease-ui hover:bg-hover/40">
										<td class="px-1">
											<div class="flex items-center gap-0.5">
												<Button
													variant="ghost"
													size="xs"
													iconOnly
													disabled={!reorderAllowed || idx === 0}
													tooltip={!reorderAllowed
														? m.dbe_schema_pg_no_reorder({ engine: engineProfile.label })
														: m.dbe_schema_move_up()}
													aria-label={m.dbe_schema_move_up()}
													onclick={() => moveColumn(idx, -1)}
												>
													<PhIcon name="arrow-up" size={12} />
												</Button>
												<Button
													variant="ghost"
													size="xs"
													iconOnly
													disabled={!reorderAllowed || idx === draft.columns.length - 1}
													tooltip={!reorderAllowed
														? m.dbe_schema_pg_no_reorder({ engine: engineProfile.label })
														: m.dbe_schema_move_down()}
													aria-label={m.dbe_schema_move_down()}
													onclick={() => moveColumn(idx, 1)}
												>
													<PhIcon name="arrow-down" size={12} />
												</Button>
											</div>
										</td>
										<td class="px-1.5">
											<Input
												size="sm"
												mono
												data-col-name-id={col.id}
												aria-invalid={Boolean(colNameIssue)}
												title={colNameIssue}
												class={colNameIssue ? '!border-danger/70 focus:!border-danger' : ''}
												bind:value={col.name}
												placeholder="col_name"
											/>
										</td>
										<td class="px-1.5">
											<Select
												size="sm"
												mono
												searchable
												options={typeOptions}
												value={col.type}
												onChange={(v) => handleColumnTypeChange(col, v)}
											/>
										</td>
										<td class="px-1.5">
											<Input
												size="sm"
												mono
												disabled={!lengthAllowed}
												title={lengthAllowed
													? undefined
													: m.dbe_schema_no_length_tip({ type: col.type })}
												class={!lengthAllowed ? 'opacity-45' : ''}
												value={lengthAllowed ? (col.length ?? '') : ''}
												placeholder={lengthPlaceholder(col.type)}
												oninput={(e: Event) =>
													(col.length = (e.currentTarget as HTMLInputElement).value || undefined)}
											/>
										</td>
										<td class="px-1.5 text-center">
											<div class="inline-flex justify-center">
												<Checkbox
													checked={col.nullable}
													disabled={col.primaryKey}
													ariaLabel={m.dbe_schema_nullable_aria()}
													onChange={(v) => (col.nullable = v)}
												/>
											</div>
										</td>
										<td class="px-1.5 text-center">
											<div class="inline-flex justify-center">
												<Checkbox
													checked={col.primaryKey}
													ariaLabel={m.dbe_schema_pk_aria()}
													onChange={(v) => {
														col.primaryKey = v;
														if (v) col.nullable = false;
														syncPrimaryIndexFromColumns();
													}}
												/>
											</div>
										</td>
										<td class="px-1.5 text-center">
											<div
												class="inline-flex justify-center"
												title={autoAllowed
													? m.dbe_schema_auto_tip()
													: m.dbe_schema_no_auto_tip({ type: col.type })}
											>
												<Checkbox
													checked={autoAllowed ? col.autoIncrement : false}
													disabled={!autoAllowed}
													ariaLabel={m.dbe_schema_auto_aria()}
													onChange={(v) => (col.autoIncrement = v)}
												/>
											</div>
										</td>
										<td class="px-1.5">
											<Input
												size="sm"
												mono
												value={col.defaultValue ?? ''}
												placeholder="NULL"
												oninput={(e: Event) => {
													const v = (e.currentTarget as HTMLInputElement).value;
													col.defaultValue = v === '' ? null : v;
												}}
											/>
										</td>
										<td class="px-1.5">
											<Input
												size="sm"
												value={col.comment ?? ''}
												placeholder={m.dbe_schema_optional_note()}
												oninput={(e: Event) =>
													(col.comment = (e.currentTarget as HTMLInputElement).value)}
											/>
										</td>
										<td class="px-1 text-right">
											<Button
												variant="ghost"
												size="xs"
												iconOnly
												danger
												aria-label={m.dbe_schema_remove_col_tip()}
												tooltip={m.dbe_schema_drop_col_tip()}
												onclick={() => removeColumn(idx)}
											>
												<PhIcon name="trash" size={13} />
											</Button>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>

					<div class="mt-3">
						<Button size="sm" variant="ghost" onclick={() => void addColumn(true)}>
							<PhIcon name="plus" size={14} />
							<span>{m.dbe_schema_add_col()}</span>
						</Button>
					</div>
				</div>
			</div>
		{:else if activeSubTab === 'indexes'}
			<div class="min-h-0 flex-1 overflow-auto px-5 py-3">
				{#if draft.indexes.length === 0}
					<div class="py-6 text-xs text-ink-muted">{m.dbe_schema_no_indexes()}</div>
				{:else}
					<div class="divide-y divide-line">
						{#each draft.indexes as idxObj (idxObj.id)}
							<div class="space-y-2.5 py-3.5 text-xs first:pt-1">
								<div class="flex flex-wrap items-center gap-2">
									<Button
										variant="ghost"
										size="sm"
										iconOnly
										aria-label={idxObj.isPrimary ? m.dbe_schema_remove_pk_aria() : m.dbe_schema_set_pk_aria()}
										tooltip={idxObj.isPrimary
											? m.dbe_schema_demote_pk_tip()
											: m.dbe_schema_promote_pk_tip()}
										onclick={() => toggleIndexPrimary(idxObj)}
									>
										<PhIcon
											name="key"
											active={Boolean(idxObj.isPrimary)}
											size={16}
											class={idxObj.isPrimary
												? 'text-warn'
												: 'text-ink-muted hover:text-warn'}
										/>
									</Button>
									<Input
										size="sm"
										mono
										class="min-w-44 flex-1"
										aria-label={m.dbe_schema_idx_name_aria()}
										bind:value={idxObj.name}
									/>
									<Select
										size="sm"
										mono
										class="w-28"
										aria-label={m.dbe_schema_idx_type_aria()}
										options={indexTypeOptions}
										value={idxObj.type}
										onChange={(v) => (idxObj.type = v as DbExplorerIndexType)}
									/>
									<label class="inline-flex items-center gap-1.5 text-ink">
										<Checkbox
											checked={idxObj.isPrimary ? true : idxObj.unique}
											disabled={Boolean(idxObj.isPrimary)}
											onChange={(v) => (idxObj.unique = v)}
										/>
										<span>{m.dbe_schema_unique()}</span>
									</label>
									<Button
										variant="ghost"
										size="xs"
										iconOnly
										danger
										aria-label={m.dbe_schema_remove_idx_aria()}
										tooltip={m.dbe_schema_drop_idx_tip()}
										onclick={() => removeIndex(idxObj.id)}
									>
										<PhIcon name="trash" size={14} />
									</Button>
								</div>

								<div class="pl-9">
									<SchemaColumnPicker
										availableColumns={tableColumnNames}
										selected={getIndexSpecs(idxObj)}
										showOrder={true}
										onChange={(next) => updateIndexColumns(idxObj, next)}
									/>
								</div>
							</div>
						{/each}
					</div>
				{/if}

				<div class="mt-3 pt-1">
					<Button size="sm" variant="ghost" onclick={addIndex}>
						<PhIcon name="plus" size={14} />
						<span>{m.dbe_schema_add_index()}</span>
					</Button>
				</div>
			</div>
		{:else if activeSubTab === 'constraints'}
			<div class="min-h-0 flex-1 overflow-auto px-5 py-3">
				{#if visibleConstraints.length === 0}
					<div class="py-6 text-xs text-ink-muted">
						{m.dbe_schema_no_constraints()}
					</div>
				{:else}
					<div class="divide-y divide-line">
						{#each visibleConstraints as con (con.id)}
							<div class="space-y-3 py-3.5 text-xs first:pt-1">
								<div class="flex flex-wrap items-center gap-2">
									<Input
										size="sm"
										mono
										class="min-w-44 flex-1"
										aria-label={m.dbe_schema_con_name_aria()}
										bind:value={con.name}
									/>
									<Select
										size="sm"
										mono
										class="w-36"
										aria-label={m.dbe_schema_con_kind_aria()}
										options={constraintKindOptions}
										value={con.kind}
										onChange={(v) => handleConstraintKindChange(con, v as DbExplorerConstraintKind)}
									/>
									<Button
										variant="ghost"
										size="xs"
										iconOnly
										danger
										aria-label={m.dbe_schema_remove_con_aria()}
										tooltip={m.dbe_schema_drop_con_tip()}
										onclick={() => removeConstraint(con.id)}
									>
										<PhIcon name="trash" size={14} />
									</Button>
								</div>

								{#if con.kind === 'CHECK'}
									<Field label={m.dbe_schema_check_expr_label()}>
										<Input
											size="sm"
											mono
											placeholder={m.dbe_schema_check_expr_placeholder()}
											value={con.checkExpression ?? ''}
											oninput={(e: Event) =>
												(con.checkExpression = (e.currentTarget as HTMLInputElement).value)}
										/>
									</Field>
								{:else if con.kind === 'UNIQUE'}
									<SchemaColumnPicker
										availableColumns={tableColumnNames}
										selected={con.columns.map((name) => ({ name }))}
										showOrder={false}
										onChange={(next) => (con.columns = next.map((s) => s.name))}
									/>
								{:else if con.kind === 'FOREIGN KEY'}
									<div class="space-y-3">
										<SchemaFkMappingEditor
											tableColumns={tableColumnNames}
											databases={conn?.databases ?? []}
											currentDatabase={modal.database}
											mappings={con.fkMappings && con.fkMappings.length > 0
												? con.fkMappings
												: createDefaultFkMappings(con)}
											onChange={(next) => updateFkMappings(con, next)}
											onNeedDatabaseObjects={(dbName) =>
												void explorer.loadDatabaseObjects(modal.connectionId, dbName)}
											onNeedTableDetail={(dbName, tblName) =>
												void explorer.loadTableDetail(modal.connectionId, dbName, tblName)}
										/>

										<div class="grid max-w-md grid-cols-2 gap-3">
											<Field label="ON DELETE">
												<Select
													size="sm"
													mono
													options={fkActionOptions}
													value={con.onDelete ?? 'RESTRICT'}
													onChange={(v) => (con.onDelete = v as DbExplorerConstraint['onDelete'])}
												/>
											</Field>
											<Field label="ON UPDATE">
												<Select
													size="sm"
													mono
													options={fkActionOptions}
													value={con.onUpdate ?? 'CASCADE'}
													onChange={(v) => (con.onUpdate = v as DbExplorerConstraint['onUpdate'])}
												/>
											</Field>
										</div>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				{/if}

				<div class="mt-3 pt-1">
					<Button size="sm" variant="ghost" onclick={addConstraint}>
						<PhIcon name="plus" size={14} />
						<span>{m.dbe_schema_add_constraint()}</span>
					</Button>
				</div>
			</div>
		{:else if activeSubTab === 'properties'}
			<div class="min-h-0 flex-1 overflow-auto p-5">
				<div class="grid max-w-2xl grid-cols-1 gap-3.5 sm:grid-cols-2">
					<Field label={m.dbe_schema_table_name_label()}>
						<Input
							mono
							aria-invalid={validation.emptyTableName}
							title={validation.emptyTableName ? m.dbe_schema_err_table_name() : undefined}
							class={validation.emptyTableName ? '!border-danger/70 focus:!border-danger' : ''}
							bind:value={draft.name}
						/>
					</Field>
					<Field
						label={engineProfile.capabilities.supportsSchemaNamespace
							? m.dbe_schema_schema_label()
							: m.dbe_schema_schema_db_label()}
					>
						<Input
							mono
							value={draft.schema ?? ''}
							oninput={(e: Event) => (draft.schema = (e.currentTarget as HTMLInputElement).value)}
						/>
					</Field>
					{#if engineProfile.capabilities.supportsTableEngine}
						<Field label={m.dbe_schema_storage_engine()}>
							<Input
								mono
								value={draft.properties.engine ?? 'InnoDB'}
								oninput={(e: Event) =>
									(draft.properties.engine = (e.currentTarget as HTMLInputElement).value)}
							/>
						</Field>
						<Field label={m.dbe_schema_charset()}>
							<Input
								mono
								value={draft.properties.charset ?? 'utf8mb4'}
								oninput={(e: Event) =>
									(draft.properties.charset = (e.currentTarget as HTMLInputElement).value)}
							/>
						</Field>
						<Field label={m.dbe_modal_collation_label()}>
							<Input
								mono
								value={draft.properties.collation ?? 'utf8mb4_0900_ai_ci'}
								oninput={(e: Event) =>
									(draft.properties.collation = (e.currentTarget as HTMLInputElement).value)}
							/>
						</Field>
					{:else if engineProfile.id === 'postgres'}
						<Field label={m.dbe_schema_tablespace()}>
							<Input
								mono
								value={draft.properties.tablespace ?? 'pg_default'}
								oninput={(e: Event) =>
									(draft.properties.tablespace = (e.currentTarget as HTMLInputElement).value)}
							/>
						</Field>
					{/if}
					<Field label={m.dbe_schema_table_comment()} class="sm:col-span-2">
						<Input
							value={draft.properties.comment ?? ''}
							placeholder={m.dbe_schema_table_comment_placeholder()}
							oninput={(e: Event) =>
								(draft.properties.comment = (e.currentTarget as HTMLInputElement).value)}
						/>
					</Field>
				</div>

				{#if !modal.isNew}
					<div class="mt-6 max-w-2xl border-t border-line pt-5">
						<div class="flex flex-wrap items-center justify-between gap-3">
							<div class="min-w-0">
								<div class="text-xs font-medium text-danger">{m.dbe_schema_danger_zone()}</div>
								<p class="mt-0.5 text-xs text-ink-muted">
									{m.dbe_schema_drop_warning_prefix()}<span class="font-mono text-ink">{modal.objectName}</span>{m.dbe_schema_drop_warning_suffix()}
								</p>
							</div>
							<Button
								size="sm"
								danger
								onclick={() =>
									explorer.requestDropTable(modal.connectionId, modal.database, modal.objectName)}
							>
								<PhIcon name="trash" size={14} />
								<span>{m.dbe_sb_drop_table()}</span>
							</Button>
						</div>
					</div>
				{/if}
			</div>
		{/if}

		{#if modal.error}
			<div class="flex-none px-4 py-2 shadow-inset-top">
				<StatusNotice tone="error">{modal.error}</StatusNotice>
			</div>
		{/if}

		<!-- Collapsible & drag-resizable bottom SQL Preview pane -->
		<div
			class="relative flex flex-none flex-col overflow-hidden shadow-inset-top"
			style:height={previewCollapsed ? undefined : `${previewHeight}px`}
		>
			{#if !previewCollapsed}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="absolute inset-x-0 top-0 z-10 h-1.5 cursor-row-resize transition-colors duration-100 {resizingPreview
						? 'bg-acc/40'
						: 'hover:bg-acc/25'}"
					onpointerdown={startPreviewResize}
					title={m.dbe_schema_drag_resize_tip()}
				></div>
			{/if}
			<div class="flex flex-none items-center justify-between bg-field/40 px-4 py-1.5 text-xs text-ink-muted shadow-inset-line">
				<button
					type="button"
					class="flex min-w-0 items-center gap-2 border-0 bg-transparent p-0 text-left text-xs text-ink-muted hover:text-ink"
					aria-expanded={!previewCollapsed}
					onclick={togglePreviewCollapsed}
				>
					<PhIcon
						name={previewCollapsed ? 'caret-right' : 'caret-down'}
						size={12}
						class="shrink-0 text-ink-subtle"
					/>
					<span class="font-medium text-ink">{m.dbe_schema_sql_preview()}</span>
					<span class="font-mono text-[11px] tabular-nums text-ink-subtle">
						{previewLineCount === 1
							? m.dbe_schema_line_count_one()
							: m.dbe_schema_line_count_other({ count: String(previewLineCount) })}
					</span>
					{#if hasDestructive}
						<span class="font-mono text-method text-danger">{m.dbe_schema_includes_destructive()}</span>
					{/if}
				</button>
				<div class="flex items-center gap-1">
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label={m.dbe_explain_copy_sql()}
						tooltip={m.dbe_explain_copy_sql()}
						onclick={async () => {
							await navigator.clipboard?.writeText(preview.sql);
							explorer.showToast(m.dbe_view_copied_sql_toast(), 'info');
						}}
					>
						<PhIcon name="copy" size={13} />
					</Button>
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label={previewCollapsed ? m.dbe_schema_expand_preview() : m.dbe_schema_collapse_preview()}
						tooltip={previewCollapsed ? m.dbe_schema_expand_preview() : m.dbe_schema_collapse_preview()}
						onclick={togglePreviewCollapsed}
					>
						<PhIcon name={previewCollapsed ? 'caret-up' : 'caret-down'} size={13} />
					</Button>
				</div>
			</div>
			{#if !previewCollapsed}
				<CodeMirror
					value={preview.sql}
					language="sql"
					readonly
					compact
					surface="transparent"
					lineWrapping
					class="min-h-0 flex-1"
				/>
			{/if}
		</div>
	</div>
	</div>
</div>
