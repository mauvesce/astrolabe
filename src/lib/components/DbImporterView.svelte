<script lang="ts">
	import { onMount } from 'svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		DbConnection,
		ImporterDatasetPresetConfig,
		ImporterDuplicatePolicy,
		ImporterPreset,
		ImporterPresetMismatch,
		ImporterRunResult,
		ImporterTransformOp,
		ImporterWriteMode
	} from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		Checkbox,
		CollapsibleDrawer,
		EmptyState,
		Field,
		Input,
		PopoverMenu,
		PromptModal,
		SearchInput,
		SegmentedControl,
		Select,
		Sheet,
		Sidebar,
		SidebarItem,
		StatItem,
		StatusNotice,
		Tabs,
		ToggleChip,
		Toolbar,
		type SegmentedItem,
		type SelectOption,
		type TabItem
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	type Stage = 'mapping' | 'preview';

	interface DatasetTargetOverride {
		connectionId?: string;
		database?: string;
	}

	type DatasetPresetWithDest = ImporterDatasetPresetConfig & DatasetTargetOverride;

	let activeStage = $state<Stage>('mapping');
	let previewIssuesOnly = $state<boolean>(false);
	let dragging = $state<boolean>(false);
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let presetFilter = $state<string>('');
	let savePromptOpen = $state<boolean>(false);
	let savePresetName = $state<string>('');
	let savedFeedback = $state<boolean>(false);
	let mismatchExpanded = $state<boolean>(false);

	// Bottom Results drawer & popout modal
	let resultsOpen = $state<boolean>(false);
	let resultsPopoutOpen = $state<boolean>(false);

	// Custom source selector dropdown
	let sourceMenuOpen = $state<boolean>(false);
	let sourceMenuFilter = $state<string>('');
	let sourceMenuPos = $state<{ top: number; left: number; minWidth: number }>({
		top: 0,
		left: 0,
		minWidth: 260
	});

	// Per-source connection/database overrides keyed by lowercase datasetName.
	// Empty/absent means "inherit header connection & database".
	let datasetDestOverrides = $state<Record<string, DatasetTargetOverride>>({});
	let databasesByConn = $state<Record<string, string[]>>({});
	let tablesByDest = $state<Record<string, string[]>>({});
	let refreshingTargets = $state<boolean>(false);
	let lastHydratedPresetKey = $state<string>('__uninit__');

	let dbConnections = $derived(store.workspaceDbConnections);

	let filteredPresets = $derived.by(() => {
		const q = presetFilter.trim().toLowerCase();
		if (!q) return store.importerPresets;
		return store.importerPresets.filter((p) => p.name.toLowerCase().includes(q));
	});

	let activePlan = $derived(
		store.impDatasetPlans.find((p) => p.datasetId === store.impDatasetId) ??
			store.impDatasetPlans[0]
	);

	let activeConnLabel = $derived(
		store.dbConnections.find((c) => c.id === store.impConnId)?.name || 'No connection'
	);

	let mappedCount = $derived(
		store.impMappings.filter((m) => !m.ignore && Boolean(m.targetColumn)).length
	);
	let ignoredCount = $derived(store.impMappings.filter((m) => m.ignore).length);

	let includedRunnablePlans = $derived(
		store.impDatasetPlans.filter(
			(p) => p.include && Boolean(p.targetTable) && p.mappings.some((m) => !m.ignore && m.targetColumn)
		)
	);

	let visibleMismatches = $derived(
		store.impMismatches.filter((m) => !store.impDismissedMismatchIds.includes(m.id))
	);

	let missingPresetDatasets = $derived(
		store.impMismatches.filter((m) => m.kind === 'missing_dataset')
	);

	let hasUnmappedNewColumns = $derived(
		visibleMismatches.some((m) => {
			if (m.kind !== 'new_source_column' || !m.fieldName) return false;
			const plan = store.impDatasetPlans.find((p) => p.datasetName === m.datasetName);
			if (!plan?.include || !plan.targetTable) return false;
			const map = plan.mappings.find(
				(x) => x.sourceField.toLowerCase() === m.fieldName?.toLowerCase()
			);
			return Boolean(map && !map.targetColumn);
		})
	);

	let activeDatasetMismatches = $derived.by(() => {
		if (!activePlan) return [] as ImporterPresetMismatch[];
		return store.impMismatches.filter(
			(m) => m.datasetName.toLowerCase() === activePlan.datasetName.toLowerCase()
		);
	});

	let activeMissingSourceFields = $derived(
		activeDatasetMismatches.filter((m) => m.kind === 'missing_source_column')
	);

	let filteredPreviewRows = $derived.by(() => {
		const rows = store.impPreview?.rows ?? [];
		if (!previewIssuesOnly) return rows;
		return rows.filter((r) => r.status !== 'valid');
	});

	let stageTabs = $derived<TabItem[]>([
		{
			id: 'mapping',
			label: 'Mapping',
			badge:
				activePlan?.include && activePlan.targetTable
					? `${mappedCount}/${store.impMappings.length}`
					: 'off'
		},
		{
			id: 'preview',
			label: 'Preview',
			badge: store.impPreview
				? `${store.impPreview.errorCount} err · ${store.impPreview.warningCount} warn`
				: undefined
		}
	]);

	const transformOptions: Array<{ value: ImporterTransformOp; label: string }> = [
		{ value: 'none', label: 'No transform' },
		{ value: 'trim', label: 'Trim whitespace' },
		{ value: 'lowercase', label: 'Lowercase' },
		{ value: 'uppercase', label: 'Uppercase' },
		{ value: 'to_integer', label: 'Parse integer' },
		{ value: 'to_decimal', label: 'Parse decimal' },
		{ value: 'to_boolean', label: 'Parse boolean' },
		{ value: 'to_iso_date', label: 'Parse ISO date' },
		{ value: 'null_if_empty', label: 'Empty → NULL' },
		{ value: 'json_stringify', label: 'JSON stringify' },
		{ value: 'default_value', label: 'Default if empty' }
	];

	const writeModes: SegmentedItem[] = [
		{ id: 'insert', label: 'Insert' },
		{ id: 'update', label: 'Update' },
		{ id: 'upsert', label: 'Upsert' }
	];

	const duplicatePolicies: Array<{ id: ImporterDuplicatePolicy; label: string }> = [
		{ id: 'skip', label: 'Skip duplicates' },
		{ id: 'overwrite', label: 'Overwrite existing' },
		{ id: 'update', label: 'Update matching fields' },
		{ id: 'fail', label: 'Fail batch on duplicate' }
	];

	const transformSelectOptions: SelectOption[] = transformOptions.map((o) => ({
		value: o.value,
		label: o.label
	}));

	const duplicatePolicyOptions: SelectOption[] = duplicatePolicies.map((p) => ({
		value: p.id,
		label: p.label
	}));

	let scopedConnectionList = $derived.by(() => {
		const list = [...dbConnections];
		if (store.impConnId && !list.some((c) => c.id === store.impConnId)) {
			const existing = store.dbConnections.find((c) => c.id === store.impConnId);
			if (existing) list.unshift(existing);
		}
		return list;
	});

	let headerConnectionOptions = $derived<SelectOption[]>([
		{ value: '', label: '— Connection —' },
		...scopedConnectionList.map((conn) => ({
			value: conn.id,
			label: conn.name,
			meta: conn.engine,
			keywords: `${conn.name} ${conn.engine}`
		}))
	]);

	let headerDatabaseOptions = $derived.by<SelectOption[]>(() => {
		const dbs = store.impDatabases.length
			? store.impDatabases
			: store.impDatabase
				? [store.impDatabase]
				: [];
		return [
			{ value: '', label: '— Database —' },
			...dbs.map((db) => ({ value: db, label: db, mono: true }))
		];
	});

	let sourceOverrideConnectionOptions = $derived<SelectOption[]>([
		{ value: '', label: store.impConnId ? activeConnLabel : '— Connection —' },
		...scopedConnectionList.map((conn) => ({
			value: conn.id,
			label: conn.name,
			meta: conn.engine,
			keywords: `${conn.name} ${conn.engine}`
		}))
	]);

	let targetColumnOptions = $derived<SelectOption[]>([
		{ value: '', label: '— Unmapped —' },
		...store.impTargetColumns.map((tc) => ({
			value: tc.name,
			label: tc.name,
			mono: true,
			meta: `${tc.dataType}${tc.nullable ? '' : ' NOT NULL'}`,
			keywords: `${tc.name} ${tc.dataType}`
		}))
	]);

	let filteredSourcePlans = $derived.by(() => {
		const q = sourceMenuFilter.trim().toLowerCase();
		if (!q) return store.impDatasetPlans;
		return store.impDatasetPlans.filter((p) => p.datasetName.toLowerCase().includes(q));
	});

	const th =
		'sticky top-0 z-10 whitespace-nowrap border-b border-line bg-field px-3 py-1.5 text-left text-xs font-medium text-ink-muted';
	const td = 'border-b border-line px-3 py-1.5';

	onMount(() => {
		if (store.impConnId && store.impTables.length === 0) {
			void store.loadImporterTargets();
		}
	});

	$effect(() => {
		const preset = store.activeImporterPreset;
		const key = preset?.id || '';
		if (key === lastHydratedPresetKey) return;
		lastHydratedPresetKey = key;

		const next: Record<string, DatasetTargetOverride> = {};
		if (preset?.datasets) {
			for (const ds of preset.datasets as DatasetPresetWithDest[]) {
				if (ds.connectionId || ds.database) {
					next[ds.datasetName.toLowerCase()] = {
						...(ds.connectionId ? { connectionId: ds.connectionId } : {}),
						...(ds.database ? { database: ds.database } : {})
					};
					if (ds.connectionId) {
						void ensureDatabasesForConnection(ds.connectionId);
					}
				}
			}
		}
		datasetDestOverrides = next;
		mismatchExpanded = false;
	});

	async function ensureDatabasesForConnection(
		connId: string,
		refresh: boolean = false
	): Promise<string[]> {
		const key = connId || '__default__';
		if (!refresh && databasesByConn[key]?.length) return databasesByConn[key];
		if (!connId) return store.impDatabases;
		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'targets', connectionId: connId, refresh })
			});
			const payload = (await res.json()) as { databases?: string[]; tables?: string[] };
			if (Array.isArray(payload.databases) && payload.databases.length > 0) {
				databasesByConn = { ...databasesByConn, [key]: payload.databases };
				const defaultDb = payload.databases[0];
				if (defaultDb && Array.isArray(payload.tables)) {
					tablesByDest = { ...tablesByDest, [`${connId}::${defaultDb}`]: payload.tables };
				}
				return payload.databases;
			}
		} catch {
			// fallback to store.impDatabases
		}
		return store.impDatabases;
	}

	async function ensureTablesForDest(
		connId: string,
		db: string,
		refresh: boolean = false
	): Promise<string[]> {
		if (!connId) return store.impTables;
		if (connId === store.impConnId && db === store.impDatabase && !refresh && store.impTables.length) {
			return store.impTables;
		}
		const key = `${connId}::${db}`;
		if (!refresh && tablesByDest[key]?.length) return tablesByDest[key];
		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'targets',
					connectionId: connId,
					database: db,
					refresh
				})
			});
			const payload = (await res.json()) as { tables?: string[] };
			if (Array.isArray(payload.tables)) {
				tablesByDest = { ...tablesByDest, [key]: payload.tables };
				return payload.tables;
			}
		} catch {
			// fallback
		}
		return store.impTables;
	}

	async function handleRefreshTargets() {
		refreshingTargets = true;
		databasesByConn = {};
		tablesByDest = {};
		try {
			await store.loadImporterTargets(true, true);
			if (activePlan) {
				const ovConn = effectiveConnectionId(activePlan.datasetName);
				const ovDb = effectiveDatabase(activePlan.datasetName);
				if (ovConn && (ovConn !== store.impConnId || ovDb !== store.impDatabase)) {
					await ensureDatabasesForConnection(ovConn, true);
					await ensureTablesForDest(ovConn, ovDb, true);
				}
				if (activePlan.targetTable) {
					await store.ensureImporterTableSchema(activePlan.targetTable, ovConn, ovDb, true);
				}
			}
		} finally {
			refreshingTargets = false;
		}
	}

	function getSourceOverride(datasetName: string): DatasetTargetOverride {
		return datasetDestOverrides[datasetName.toLowerCase()] ?? {};
	}

	function effectiveConnectionId(datasetName: string): string {
		return getSourceOverride(datasetName).connectionId || store.impConnId;
	}

	function effectiveDatabase(datasetName: string): string {
		const ov = getSourceOverride(datasetName);
		if (ov.database) return ov.database;
		if (ov.connectionId && ov.connectionId !== store.impConnId) {
			const dbs = databasesByConn[ov.connectionId];
			if (dbs?.length) return dbs[0];
		}
		return store.impDatabase;
	}

	function databasesForSource(datasetName: string): string[] {
		const connId = effectiveConnectionId(datasetName);
		if (connId === store.impConnId && store.impDatabases.length > 0) {
			return store.impDatabases;
		}
		const cached = databasesByConn[connId || '__default__'];
		if (cached?.length) return cached;
		return store.impDatabases.length ? store.impDatabases : store.impDatabase ? [store.impDatabase] : [];
	}

	function tablesForSource(datasetName: string): string[] {
		const connId = effectiveConnectionId(datasetName);
		const db = effectiveDatabase(datasetName);
		if (connId === store.impConnId && db === store.impDatabase) {
			return store.impTables;
		}
		return tablesByDest[`${connId}::${db}`] ?? store.impTables;
	}

	function connectionShortName(connId: string): string {
		return dbConnections.find((c) => c.id === connId)?.name || 'No DB';
	}

	function formatSourceTargetBadge(datasetName: string, targetTable: string): string {
		if (!targetTable) return 'unassigned';
		const ov = getSourceOverride(datasetName);
		if (ov.connectionId && ov.connectionId !== store.impConnId) {
			return `${connectionShortName(ov.connectionId)} · ${effectiveDatabase(datasetName)}.${targetTable}`;
		}
		if (ov.database && ov.database !== store.impDatabase) {
			return `${ov.database}.${targetTable}`;
		}
		return targetTable;
	}

	async function setSourceConnectionOverride(datasetName: string, nextConnId: string) {
		const key = datasetName.toLowerCase();
		const current = datasetDestOverrides[key] ?? {};
		if (!nextConnId) {
			const { connectionId: _drop, ...rest } = current;
			const nextMap = { ...datasetDestOverrides };
			if (rest.database) {
				nextMap[key] = rest;
			} else {
				delete nextMap[key];
			}
			datasetDestOverrides = nextMap;
			return;
		}

		const dbs = await ensureDatabasesForConnection(nextConnId);
		const nextDb =
			current.database && dbs.includes(current.database) ? current.database : dbs[0] || store.impDatabase;
		datasetDestOverrides = {
			...datasetDestOverrides,
			[key]: {
				connectionId: nextConnId,
				database: nextDb
			}
		};
		if (nextDb) {
			await ensureTablesForDest(nextConnId, nextDb);
		}
	}

	function setSourceDatabaseOverride(datasetName: string, nextDb: string) {
		const key = datasetName.toLowerCase();
		const current = datasetDestOverrides[key] ?? {};
		if (!nextDb) {
			const { database: _drop, ...rest } = current;
			const nextMap = { ...datasetDestOverrides };
			if (rest.connectionId) {
				nextMap[key] = rest;
			} else {
				delete nextMap[key];
			}
			datasetDestOverrides = nextMap;
			return;
		}
		datasetDestOverrides = {
			...datasetDestOverrides,
			[key]: {
				...current,
				database: nextDb
			}
		};
		const effConn = current.connectionId || store.impConnId;
		if (effConn) {
			void ensureTablesForDest(effConn, nextDb);
		}
	}

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	function mismatchTagLabel(kind: ImporterPresetMismatch['kind']): string {
		switch (kind) {
			case 'missing_dataset':
				return 'Missing sheet/file';
			case 'extra_dataset':
				return 'Extra sheet/file';
			case 'missing_source_column':
				return 'Missing field';
			case 'new_source_column':
				return 'New field';
			case 'missing_target_column':
				return 'Missing target';
			case 'type_changed':
				return 'Type changed';
		}
	}

	function mismatchForSourceField(fieldName: string): ImporterPresetMismatch | undefined {
		return activeDatasetMismatches.find(
			(m) =>
				(m.kind === 'new_source_column' ||
					m.kind === 'type_changed' ||
					m.kind === 'missing_target_column') &&
				m.fieldName?.toLowerCase() === fieldName.toLowerCase()
		);
	}

	function mismatchesCountForDataset(datasetName: string): number {
		return visibleMismatches.filter(
			(m) => m.datasetName.toLowerCase() === datasetName.toLowerCase()
		).length;
	}

	function toggleSourceMenu(btn: HTMLElement) {
		if (sourceMenuOpen) {
			sourceMenuOpen = false;
			return;
		}
		sourceMenuFilter = '';
		const rect = btn.getBoundingClientRect();
		const approxHeight = Math.min(340, (store.impDatasetPlans.length + missingPresetDatasets.length) * 36 + 52);
		const openUpward = rect.bottom + approxHeight > window.innerHeight - 12;
		sourceMenuPos = {
			left: Math.max(8, Math.min(rect.left, window.innerWidth - 320)),
			top: openUpward ? Math.max(8, rect.top - approxHeight - 4) : rect.bottom + 4,
			minWidth: Math.max(260, Math.round(rect.width))
		};
		sourceMenuOpen = true;
	}

	async function readGzipSample(file: File, fullRead: boolean): Promise<string> {
		if (typeof DecompressionStream === 'undefined') return '';
		const decompressedStream = file.stream().pipeThrough(new DecompressionStream('gzip'));
		if (fullRead) {
			return await new Response(decompressedStream).text();
		}
		const reader = decompressedStream.getReader();
		const decoder = new TextDecoder();
		let text = '';
		try {
			while (text.length < 65536) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					text += decoder.decode(value, { stream: true });
				}
			}
			text += decoder.decode();
		} finally {
			await reader.cancel().catch(() => {});
		}
		return text.slice(0, 65536);
	}

	async function handleFileSelected(file: File | undefined) {
		if (!file) return;
		let sampleText = '';
		const lower = file.name.toLowerCase();
		const isArchive =
			lower.endsWith('.zip') ||
			lower.endsWith('.tar') ||
			lower.endsWith('.tar.gz') ||
			lower.endsWith('.tgz') ||
			/\.(tar\.bz2|tbz2|tar\.xz|txz|tar\.zst)$/.test(lower);
		const isGzipSingle = !isArchive && (lower.endsWith('.gz') || lower.endsWith('.gzip'));
		const isOtherSingleCompressed =
			!isArchive &&
			!isGzipSingle &&
			/\.(br|zst|zstd|bz2|bzip2|xz)$/.test(lower);
		const innerLower = isArchive
			? lower
			: lower.replace(/\.(gz|gzip|br|zst|zstd|bz2|bzip2|xz)$/, '');
		const requiresFullParse = innerLower.endsWith('.json') || innerLower.endsWith('.xml');
		const isStreamedPlainText =
			innerLower.endsWith('.csv') ||
			innerLower.endsWith('.tsv') ||
			innerLower.endsWith('.tab') ||
			innerLower.endsWith('.jsonl') ||
			innerLower.endsWith('.ndjson') ||
			innerLower.endsWith('.sql');

		if (!isArchive && !isOtherSingleCompressed && (requiresFullParse || isStreamedPlainText)) {
			try {
				if (isGzipSingle) {
					sampleText = await readGzipSample(file, requiresFullParse);
				} else if (requiresFullParse) {
					sampleText = await file.text();
				} else {
					sampleText = await file.slice(0, 65536).text();
				}
			} catch {
				sampleText = '';
			}
		}
		if (!store.impPresetSel) {
			datasetDestOverrides = {};
		}
		mismatchExpanded = false;
		sourceMenuOpen = false;
		activeStage = 'mapping';
		await store.inspectImportFile({
			name: file.name,
			sizeBytes: file.size,
			sampleText,
			file
		});
	}

	function handleDrop(ev: DragEvent) {
		ev.preventDefault();
		dragging = false;
		const file = ev.dataTransfer?.files?.[0];
		void handleFileSelected(file);
	}

	function toggleImportKeyCol(colName: string) {
		if (store.impKeyColumns.includes(colName)) {
			store.impKeyColumns = store.impKeyColumns.filter((c) => c !== colName);
		} else {
			store.impKeyColumns = [...store.impKeyColumns, colName];
		}
	}

	function handleStageChange(id: string) {
		activeStage = id as Stage;
		if (id === 'preview' && !store.impPreview && activePlan?.include && activePlan.targetTable) {
			void store.validateImportPreview();
		}
	}

	async function startImport() {
		resultsOpen = true;
		await store.runDataImport(datasetDestOverrides);
	}

	async function persistPresetWithSourceDestinations(preset: ImporterPreset) {
		const rawDatasets = preset.datasets ?? [];
		if (rawDatasets.length === 0) return;

		const enrichedDatasets: DatasetPresetWithDest[] = rawDatasets.map((ds) => {
			const ov = getSourceOverride(ds.datasetName);
			return {
				...ds,
				...(ov.connectionId ? { connectionId: ov.connectionId } : {}),
				...(ov.database ? { database: ov.database } : {})
			};
		});

		const enrichedPreset: ImporterPreset = {
			...preset,
			datasets: enrichedDatasets
		};

		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'save-preset', preset: enrichedPreset })
			});
			if (!res.ok) return;
			const list = [...(store.data.importerPresets ?? [])];
			const idx = list.findIndex((p) => p.id === enrichedPreset.id);
			if (idx >= 0) {
				list[idx] = enrichedPreset;
				store.data.importerPresets = list;
			}
		} catch {
			// base preset already saved
		}
	}

	function openSavePrompt(forceNew: boolean = false) {
		if (!forceNew && store.activeImporterPreset) {
			void store.saveCurrentImporterPreset().then(async (saved) => {
				if (saved) {
					await persistPresetWithSourceDestinations(saved);
					savedFeedback = true;
					setTimeout(() => {
						savedFeedback = false;
					}, 1400);
				}
			});
			return;
		}
		savePresetName = store.activeImporterPreset
			? `${store.activeImporterPreset.name} Copy`
			: store.impDatasetPlans.length > 1
				? `${store.impInspect?.filename.replace(/\.[^.]+$/, '') || 'Multi'} Import`
				: `${store.impTable || 'Dataset'} Import`;
		savePromptOpen = true;
	}

	async function confirmSavePreset(nameVal?: string) {
		const name = (nameVal ?? savePresetName).trim();
		if (!name) return;
		savePromptOpen = false;
		const saved = await store.saveCurrentImporterPreset(name);
		if (saved) {
			await persistPresetWithSourceDestinations(saved);
			savedFeedback = true;
			setTimeout(() => {
				savedFeedback = false;
			}, 1400);
		}
	}
</script>

<!-- Shared Results Body for both bottom half drawer and pop-out modal -->
{#snippet resultsBody()}
	{#if store.impRunning}
		<div class="space-y-2 px-3 py-3 text-xs" aria-live="polite">
			<div class="flex items-center justify-between text-ink-muted">
				<span>
					Importing {includedRunnablePlans.length > 1
						? `${includedRunnablePlans.length} sources`
						: `into ${includedRunnablePlans[0]?.targetTable || store.impTable}`}…
				</span>
				<span class="font-mono tabular-nums text-ink">{store.impRunProgress}%</span>
			</div>
			<progress class="bench-progress w-full" value={store.impRunProgress} max={100}></progress>
		</div>
	{/if}

	{#if store.impRunResult}
		<StatusNotice
			tone={store.impRunResult.ok ? 'success' : 'error'}
			compact
			class="rounded-none shadow-inset-line {store.impRunResult.ok ? 'diff-row-add' : 'diff-row-rem'}"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<span class="font-medium text-ink">{store.impRunResult.message}</span>
				<span class="font-mono tabular-nums text-ink-muted">
					Batches {store.impRunResult.batchesCompleted}/{store.impRunResult.totalBatches} · {store.impRunResult.durationMs} ms
				</span>
			</div>
		</StatusNotice>

		<dl class="grid grid-cols-2 gap-x-6 gap-y-3 px-3 py-3 shadow-inset-line sm:grid-cols-3 lg:grid-cols-6">
			<StatItem label="Total" value={store.impRunResult.totalRows.toLocaleString()} />
			<StatItem label="Succeeded" value={store.impRunResult.succeeded.toLocaleString()} tone="success" />
			<StatItem label="Inserted" value={store.impRunResult.inserted.toLocaleString()} />
			<StatItem label="Updated" value={store.impRunResult.updated.toLocaleString()} tone="accent" />
			<StatItem label="Skipped" value={store.impRunResult.skipped.toLocaleString()} />
			<StatItem label="Failed" value={store.impRunResult.failed.toLocaleString()} tone="danger" />
		</dl>

		{#if store.impRunResult.datasetResults && store.impRunResult.datasetResults.length > 1}
			<div class="px-3 pb-2 pt-2.5 text-sm font-bold text-ink">
				Breakdown by source
				<span class="ml-1 font-mono text-xs font-normal tabular-nums text-ink-muted">
					{store.impRunResult.datasetResults.length}
				</span>
			</div>
			<table class="w-full min-w-table-md border-separate border-spacing-0 text-xs">
				<thead>
					<tr>
						<th scope="col" class={th}>Source</th>
						<th scope="col" class={th}>Destination</th>
						<th scope="col" class={th}>Total</th>
						<th scope="col" class={th}>Inserted</th>
						<th scope="col" class={th}>Updated</th>
						<th scope="col" class={th}>Skipped</th>
						<th scope="col" class={th}>Failed</th>
					</tr>
				</thead>
				<tbody class="[&>tr:last-child>td]:border-b-0">
					{#each store.impRunResult.datasetResults as dsRes (`ds-res-${dsRes.datasetName}`)}
						<tr class="transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
							<td class="{td} font-mono font-medium text-ink">{dsRes.datasetName}</td>
							<td class="{td} font-mono text-ink-muted">
								{connectionShortName(effectiveConnectionId(dsRes.datasetName))} · {effectiveDatabase(dsRes.datasetName)}.{dsRes.targetTable}
							</td>
							<td class="{td} font-mono tabular-nums text-ink">{dsRes.totalRows.toLocaleString()}</td>
							<td class="{td} font-mono tabular-nums text-method-get">{dsRes.inserted.toLocaleString()}</td>
							<td class="{td} font-mono tabular-nums text-acc">{dsRes.updated.toLocaleString()}</td>
							<td class="{td} font-mono tabular-nums text-ink-muted">{dsRes.skipped.toLocaleString()}</td>
							<td class="{td} font-mono tabular-nums text-danger">{dsRes.failed.toLocaleString()}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}

		{#if store.impRunResult.errors.length > 0}
			<div class="px-3 pb-2 pt-2.5 text-sm font-bold text-ink">
				Error log
				<span class="ml-1 font-mono text-xs font-normal tabular-nums text-ink-muted">
					{store.impRunResult.errors.length}
				</span>
			</div>
			<table class="w-full min-w-table-md border-separate border-spacing-0 text-xs">
				<thead>
					<tr>
						<th scope="col" class={th}>Source</th>
						<th scope="col" class={th}>Row</th>
						<th scope="col" class={th}>Reason</th>
						<th scope="col" class={th}>Raw record</th>
					</tr>
				</thead>
				<tbody class="[&>tr:last-child>td]:border-b-0">
					{#each store.impRunResult.errors as err, idx (`imp-err-${idx}`)}
						<tr class="align-top transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
							<td class="{td} font-mono text-ink-muted">{err.datasetName || '—'}</td>
							<td class="{td} font-mono tabular-nums text-ink-muted">{err.rowIndex}</td>
							<td class="{td} text-danger">{err.reason}</td>
							<td class="{td} font-mono text-ink-muted">{err.rawPreview || '—'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	{:else if !store.impRunning}
		<EmptyState compact description="Results appear here after running an import." />
	{/if}
{/snippet}

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2 px-2 pb-2 {store.sidebarCollapsed.importer
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Left Sidebar: Importer Presets -->
	<Sidebar
		collapsed={store.sidebarCollapsed.importer}
		onToggleCollapse={() => store.toggleSidebar('importer')}
		expandLabel="Expand presets sidebar"
		collapseLabel="Collapse sidebar"
		title="Presets"
		addLabel="New unsaved configuration"
		onAdd={() => store.startAdhocImportPreset()}
		bind:search={presetFilter}
		searchPlaceholder="Search presets…"
		searchAriaLabel="Search presets"
	>
		{#if !presetFilter.trim() || 'unsaved import'.includes(presetFilter.trim().toLowerCase())}
			<SidebarItem active={!store.impPresetSel} onclick={() => store.startAdhocImportPreset()}>
				{#snippet leading()}
					<span class="grid h-6 w-6 shrink-0 place-items-center text-ink-muted">
						<PhIcon name="note-pencil" size={14} />
					</span>
				{/snippet}
				<span class="block truncate">Unsaved Import</span>
			</SidebarItem>
		{/if}

		{#if filteredPresets.length === 0 && presetFilter.trim()}
			<EmptyState compact description="No matching presets." />
		{:else}
			{#each filteredPresets as preset (preset.id)}
				<SidebarItem
					active={store.impPresetSel === preset.id}
					onclick={() => void store.selectImporterPreset(preset.id)}
				>
					{#snippet leading()}
						<span class="grid h-6 w-6 shrink-0 place-items-center text-ink-muted">
							<PhIcon name="bookmark-simple" size={14} />
						</span>
					{/snippet}
					<span class="block truncate">{preset.name}</span>
					{#snippet trailing()}
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							class="row-action text-ink-muted"
							aria-label="Duplicate {preset.name}"
							tooltip="Duplicate preset"
							onclick={() => void store.duplicateImporterPreset(preset.id)}
						>
							<PhIcon name="copy" size={13} />
						</Button>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							danger
							class="row-action text-ink-muted"
							aria-label="Delete {preset.name}"
							tooltip="Delete preset"
							onclick={() => void store.deleteImporterPreset(preset.id)}
						>
							<PhIcon name="trash" size={13} />
						</Button>
					{/snippet}
				</SidebarItem>
			{/each}
		{/if}
	</Sidebar>

	<!-- Main Importer Workbench -->
	<Sheet minHeight={false}>
		<input
			bind:this={fileInputEl}
			type="file"
			class="hidden"
			accept=".csv,.tsv,.tab,.json,.jsonl,.ndjson,.xlsx,.xls,.xml,.sql,.parquet,.zip,.gz,.gzip,.br,.zst,.zstd,.bz2,.bzip2,.xz,.tar,.tgz"
			onchange={(e: Event) => {
				const input = e.currentTarget as HTMLInputElement;
				void handleFileSelected(input.files?.[0]);
				input.value = '';
			}}
		/>

		{#if !store.impInspect}
			{#if store.impError}
				<div class="px-3 pt-3">
					<StatusNotice tone="error" compact>{store.impError}</StatusNotice>
				</div>
			{/if}

			<div class="flex min-h-0 flex-1 p-3">
				<div
					role="region"
					aria-label="Upload a data file"
					class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-r3 border border-dashed p-6 text-center transition-colors {dragging
						? 'border-acc bg-acc-soft'
						: 'border-field-line bg-field'}"
					ondragover={(e: DragEvent) => {
						e.preventDefault();
						dragging = true;
					}}
					ondragleave={() => (dragging = false)}
					ondrop={handleDrop}
				>
					{#if store.activeImporterPreset}
						<div class="mb-2 w-full max-w-xl rounded-r2 bg-sheet px-3 py-2.5 text-left shadow-elev-s">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<div class="flex min-w-0 items-center gap-2">
									<PhIcon name="bookmark-simple" size={14} class="shrink-0 text-acc" />
									<span class="truncate text-xs font-semibold text-ink">
										{store.activeImporterPreset.name}
									</span>
									<span class="text-xs text-ink-muted">
										· {activeConnLabel} / <span class="font-mono">{store.activeImporterPreset.database}</span>
									</span>
								</div>
								<Button variant="ghost" size="xs" onclick={() => store.startAdhocImportPreset()}>
									Clear preset
								</Button>
							</div>

							{#if store.activeImporterPreset.datasets && store.activeImporterPreset.datasets.length > 0}
								<div class="mt-2 flex flex-wrap gap-1.5">
									{#each store.activeImporterPreset.datasets as DatasetPresetWithDest[] as dsCfg, idx (`preset-ds-${idx}-${dsCfg.datasetName}`)}
										<span
											class="inline-flex items-center gap-1 rounded-r1 bg-field px-2 py-0.5 font-mono text-xs {dsCfg.include
												? 'text-ink'
												: 'text-ink-muted line-through'}"
										>
											<span>{dsCfg.datasetName}</span>
											{#if dsCfg.include && dsCfg.targetTable}
												<span class="text-ink-muted">
													→ {dsCfg.connectionId ? `${connectionShortName(dsCfg.connectionId)} · ` : ''}{dsCfg.database ? `${dsCfg.database}.` : ''}{dsCfg.targetTable}
												</span>
											{:else if !dsCfg.include}
												<span class="no-underline">(ignored)</span>
											{/if}
										</span>
									{/each}
								</div>
							{:else}
								<div class="mt-1.5 font-mono text-xs text-ink-muted">
									Target: {store.activeImporterPreset.targetTable} · {store.activeImporterPreset.mappings.filter((m) => !m.ignore && m.targetColumn).length} mapped fields
								</div>
							{/if}
						</div>
					{/if}

					<PhIcon name="upload-simple" size={22} class={dragging ? 'text-acc' : 'text-ink-muted'} />
					<div class="text-sm font-semibold text-ink">
						{#if store.impInspecting}
							Inspecting file…
						{:else if store.activeImporterPreset}
							Drop a file to run "{store.activeImporterPreset.name}"
						{:else}
							Drop a file to get started
						{/if}
					</div>
					<div class="text-xs text-ink-muted">
						{#if store.activeImporterPreset}
							Upload a matching file to apply remembered targets and mappings — any differences will be flagged.
						{:else}
							Upload a file, workbook, SQL dump, or archive, then assign connections, databases, and tables per source.
						{/if}
					</div>
					<Button
						variant="primary"
						class="mt-1 text-xs"
						disabled={store.impInspecting}
						onclick={() => fileInputEl?.click()}
					>
						<PhIcon name="folder-open" size={14} />
						<span>Browse files</span>
					</Button>
					<div class="mt-1 text-xs text-ink-muted">
						CSV, TSV, JSON, JSONL, XLSX, XML, SQL, Parquet · Single-file (.gz, .zst, .br, .xz) &amp; Archives (.zip, .tar, .tar.gz)
					</div>
				</div>
			</div>
		{:else}
			<!-- 1st row: Header in the style of the JSON/XML viewer -->
			<Toolbar borderBottom class="!justify-start gap-1.5 !p-2">
				<div class="flex min-w-0 items-center gap-1 pl-1 text-xs">
					<PhIcon name="file-arrow-up" size={15} class="shrink-0 text-ink-muted" />
					<span
						class="max-w-48 truncate font-mono font-medium text-ink"
						data-tip="{store.impInspect.filename} · {store.impInspect.detectedFormat.toUpperCase()} · {formatBytes(store.impInspect.sizeBytes)}"
					>
						{store.impInspect.filename}
					</span>
				</div>

				<Button
					variant="ghost"
					iconOnly
					aria-label="Replace file"
					tooltip="Replace file"
					onclick={() => fileInputEl?.click()}
				>
					<PhIcon name="upload-simple" />
				</Button>
				<Button
					variant="ghost"
					iconOnly
					aria-label="Remove file"
					tooltip="Remove file"
					onclick={() => {
						store.clearInspectedImportFile();
						resultsOpen = false;
						if (!store.impPresetSel) datasetDestOverrides = {};
					}}
				>
					<PhIcon name="x" />
				</Button>

				<Select
					searchable
					searchPlaceholder="Search connections…"
					placeholder="— Connection —"
					aria-label="Connection"
					tooltip="Connection"
					disabled={dbConnections.length === 0}
					class="w-auto max-w-44 bg-field text-xs font-medium"
					options={headerConnectionOptions}
					value={store.impConnId}
					onChange={(nextConnId) => {
						store.impConnId = nextConnId;
						if (!nextConnId) {
							store.impDatabase = '';
							store.impTable = '';
							store.impDatabases = [];
							store.impTables = [];
							store.impTargetColumns = [];
							store.impColumnsByTable = {};
							return;
						}
						const chosen = dbConnections.find((c) => c.id === nextConnId);
						store.impDatabase = chosen?.database || '';
						store.impTable = '';
						store.impDatabases = [];
						store.impTables = [];
						store.impTargetColumns = [];
						store.impColumnsByTable = {};
						void store.loadImporterTargets(true);
						void ensureDatabasesForConnection(nextConnId);
					}}
				/>

				<Select
					searchable
					searchPlaceholder="Search databases…"
					placeholder="— Database —"
					aria-label="Database"
					tooltip="Database"
					mono
					disabled={!store.impConnId}
					class="w-auto max-w-36 bg-field text-xs"
					options={headerDatabaseOptions}
					value={store.impDatabase}
					onChange={(val) => {
						store.impDatabase = val;
						store.impTable = '';
						store.impTargetColumns = [];
						store.impColumnsByTable = {};
						void store.loadImporterTargets(true);
					}}
				/>

				<Button
					variant="ghost"
					size="sm"
					iconOnly
					class="shrink-0"
					disabled={refreshingTargets || !store.impConnId}
					aria-label="Refresh database catalog"
					tooltip="Refresh databases, tables & cached schemas"
					onclick={() => handleRefreshTargets()}
				>
					<PhIcon name="arrows-clockwise" size={14} class={refreshingTargets ? 'animate-spin' : ''} />
				</Button>

				<div class="ml-auto flex shrink-0 items-center gap-1.5">
					<Button
						variant="ghost"
						iconOnly
						class={savedFeedback ? 'text-method-get' : ''}
						aria-label={store.activeImporterPreset ? 'Save preset changes' : 'Save as preset'}
						tooltip={savedFeedback
							? 'Saved'
							: store.activeImporterPreset
								? 'Save preset changes'
								: 'Save as preset'}
						onclick={() => openSavePrompt(false)}
					>
						<PhIcon
							name="floppy-disk"
							activeName="check"
							active={savedFeedback}
							class={savedFeedback ? 'text-method-get' : ''}
						/>
					</Button>

					<Button
						variant="primary"
						class="text-xs"
						disabled={store.impRunning || includedRunnablePlans.length === 0}
						onclick={() => startImport()}
					>
						<PhIcon name="play" size={14} class="translate-x-[0.5px]" />
						<span class="tabular-nums">
							{#if store.impRunning}
								Importing…
							{:else if store.impDatasetPlans.length > 1}
								Run import ({includedRunnablePlans.length})
							{:else}
								Run import
							{/if}
						</span>
					</Button>
				</div>
			</Toolbar>

			<!-- 2nd row: Custom select for data sources (with checkbox enable/disable) + Mapping / Preview tabs -->
			<div class="flex flex-wrap items-center justify-between gap-3 px-3 shadow-inset-line">
				<div class="flex flex-wrap items-center gap-4">
					{#if activePlan}
						<div class="my-1.5 inline-flex items-center rounded-r1 bg-field shadow-inset-field">
							<Checkbox
								checked={activePlan.include}
								aria-label="Enable {activePlan.datasetName}"
								tooltip={activePlan.include ? `Disable ${activePlan.datasetName}` : `Enable ${activePlan.datasetName}`}
								class="flex h-7 cursor-pointer items-center pl-2 pr-1"
								onchange={() => store.toggleDatasetInclude(activePlan.datasetId)}
							/>
							<button
								type="button"
								data-source-trigger
								aria-haspopup="listbox"
								aria-expanded={sourceMenuOpen}
								class="flex h-7 items-center gap-2 border-0 bg-transparent pl-1 pr-2 text-xs transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-muted"
								onclick={(e: MouseEvent) => toggleSourceMenu(e.currentTarget as HTMLElement)}
							>
								<span class="font-mono font-medium {activePlan.include ? 'text-ink' : 'text-ink-muted line-through'}">
									{activePlan.datasetName}
								</span>
								{#if store.impDatasetPlans.length > 1}
									<span class="font-mono text-ink-muted tabular-nums">
										({store.impDatasetPlans.findIndex((p) => p.datasetId === activePlan.datasetId) + 1}/{store.impDatasetPlans.length})
									</span>
								{/if}
								{#if visibleMismatches.length > 0}
									<span class="h-1.5 w-1.5 rounded-full bg-method-put" data-tip="{visibleMismatches.length} mismatch(es)"></span>
								{/if}
								<PhIcon
									name="caret-down"
									size={12}
									class="text-ink-muted transition-transform duration-150 ease-ui {sourceMenuOpen ? 'rotate-180' : ''}"
								/>
							</button>
						</div>
					{/if}

					<Tabs
						items={stageTabs}
						value={activeStage}
						variant="underline"
						size="sm"
						bottomLine={false}
						ariaLabel="Import tabs"
						onChange={handleStageChange}
					/>
				</div>

				{#if visibleMismatches.length > 0 && store.activeImporterPreset}
					<div class="flex items-center gap-1.5 py-1 text-xs">
						<Button
							size="xs"
							class="bg-field text-ink"
							onclick={() => (mismatchExpanded = !mismatchExpanded)}
						>
							<PhIcon name="warning-circle" size={13} class="text-method-put" />
							<span>{visibleMismatches.length} mismatch{visibleMismatches.length === 1 ? '' : 'es'}</span>
							<PhIcon name={mismatchExpanded ? 'caret-up' : 'caret-down'} size={11} class="text-ink-muted" />
						</Button>
						{#if hasUnmappedNewColumns}
							<Button variant="ghost" size="xs" onclick={() => store.autoMapNewPresetColumns()}>
								<PhIcon name="sparkle" size={12} />
								<span>Auto-map new</span>
							</Button>
						{/if}
						<Button variant="ghost" size="xs" onclick={() => openSavePrompt(false)}>
							Update preset
						</Button>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							class="text-ink-muted"
							aria-label="Dismiss mismatch notice"
							tooltip="Dismiss"
							onclick={() => store.dismissImporterMismatches()}
						>
							<PhIcon name="x" size={12} />
						</Button>
					</div>
				{/if}
			</div>

			<!-- Optional expanded mismatch details drawer -->
			{#if mismatchExpanded && visibleMismatches.length > 0 && store.activeImporterPreset}
				<div class="bg-field px-3 py-2 text-xs shadow-inset-line">
					<ul class="max-h-28 space-y-1 overflow-auto">
						{#each visibleMismatches as mismatch (mismatch.id)}
							{@const targetPlan = store.impDatasetPlans.find(
								(p) => p.datasetName.toLowerCase() === mismatch.datasetName.toLowerCase()
							)}
							<li class="flex flex-wrap items-center gap-2">
								<span
									class="h-1.5 w-1.5 shrink-0 rounded-full {mismatch.severity === 'error'
										? 'bg-danger'
										: 'bg-method-put'}"
									aria-hidden="true"
								></span>
								<span class="rounded-r1 bg-sheet px-1.5 py-0.5 font-mono text-ink-muted">
									{mismatchTagLabel(mismatch.kind)}
								</span>
								<span class="text-ink">{mismatch.message}</span>
								{#if targetPlan && targetPlan.datasetId !== store.impDatasetId}
									<button
										type="button"
										class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
										onclick={() => {
											store.selectImportDataset(targetPlan.datasetId);
											activeStage = 'mapping';
										}}
									>
										Inspect
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			<!-- 3rd row: Status + Selecting destination -->
			<Toolbar surface="field" density="sm" borderBottom class="text-xs">
				<div class="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-ink-muted">
					{#if activePlan && !activePlan.include}
						<span class="inline-flex items-center gap-1.5">
							<span class="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true"></span>
							<span>Ignored — skipped during import</span>
						</span>
					{:else if activeStage === 'preview'}
						{#if store.impPreview}
							<span class="inline-flex items-center gap-1.5">
								<span class="h-1.5 w-1.5 rounded-full bg-method-get" aria-hidden="true"></span>
								{store.impPreview.validCount} valid
							</span>
							<span class="inline-flex items-center gap-1.5">
								<span class="h-1.5 w-1.5 rounded-full bg-method-put" aria-hidden="true"></span>
								{store.impPreview.warningCount} warnings
							</span>
							<span class="inline-flex items-center gap-1.5">
								<span class="h-1.5 w-1.5 rounded-full bg-danger" aria-hidden="true"></span>
								{store.impPreview.errorCount} errors
							</span>
							{#if store.impPreview.readMode === 'parsed' && store.impPreview.totalRows !== undefined}
								<span>{store.impPreview.totalRows.toLocaleString()} records</span>
							{:else}
								<span>Sample ({store.impPreview.rows.length} rows · streamed)</span>
							{/if}
							<Checkbox bind:checked={previewIssuesOnly} label="Issues only" class="text-ink" />
						{:else}
							<span>{store.impValidating ? 'Validating…' : 'Not validated yet'}</span>
						{/if}
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Validate and refresh preview"
							tooltip="Validate & refresh preview"
							disabled={store.impValidating || !activePlan?.include || !activePlan?.targetTable}
							onclick={() => store.validateImportPreview()}
						>
							<PhIcon name="arrows-clockwise" size={13} class={store.impValidating ? 'animate-spin' : ''} />
						</Button>
					{:else if activePlan}
						<span>
							<strong class="font-medium text-ink">{mappedCount}</strong> mapped · {ignoredCount} ignored
						</span>
						<span>
							{#if activePlan.readMode === 'parsed' && activePlan.rowCount !== undefined}
								{activePlan.columns.length} cols · {activePlan.rowCount.toLocaleString()} rows
							{:else}
								{activePlan.columns.length} cols · Streamed
							{/if}
						</span>
						{#if activePlan.targetTable}
							<div class="flex items-center gap-1">
								<Button variant="ghost" size="xs" onclick={() => store.autoMapImportColumns()}>
									<PhIcon name="sparkle" size={12} />
									<span>Auto-map</span>
								</Button>
								<Button variant="ghost" size="xs" onclick={() => store.ignoreUnmappedImportColumns()}>
									Ignore unmapped
								</Button>
							</div>
						{/if}
					{/if}
				</div>

				{#if activePlan}
					{@const activeOv = getSourceOverride(activePlan.datasetName)}
					{@const effConnId = effectiveConnectionId(activePlan.datasetName)}
					{@const effDb = effectiveDatabase(activePlan.datasetName)}
					{@const sourceDbOpts = !effConnId
						? [{ value: '', label: '— Database —' }]
						: [
								...(!activeOv.connectionId || activeOv.connectionId === store.impConnId
									? [{ value: '', label: store.impDatabase || '— Database —', mono: true }]
									: []),
								...databasesForSource(activePlan.datasetName).map((db) => ({
									value: db,
									label: db,
									mono: true
								}))
							]}
					{@const sourceTableOpts = [
						{ value: '', label: '— Unassigned —' },
						...tablesForSource(activePlan.datasetName).map((tbl) => ({
							value: tbl,
							label: tbl,
							mono: true
						}))
					]}
					<div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
						<span class="text-ink-muted" aria-hidden="true">→</span>
						<Select
							variant="sheet"
							size="sm"
							searchable
							searchPlaceholder="Search connections…"
							placeholder={store.impConnId ? activeConnLabel : '— Connection —'}
							aria-label="Connection for {activePlan.datasetName}"
							tooltip="Destination connection for {activePlan.datasetName}"
							class="w-auto max-w-40"
							options={sourceOverrideConnectionOptions}
							value={activeOv.connectionId || ''}
							onChange={(val) => void setSourceConnectionOverride(activePlan.datasetName, val)}
						/>

						<Select
							variant="sheet"
							size="sm"
							mono
							searchable
							searchPlaceholder="Search databases…"
							placeholder="— Database —"
							disabled={!effConnId}
							aria-label="Database for {activePlan.datasetName}"
							tooltip="Destination database for {activePlan.datasetName}"
							class="w-auto max-w-32"
							options={sourceDbOpts}
							value={activeOv.database || ''}
							onChange={(val) => setSourceDatabaseOverride(activePlan.datasetName, val)}
						/>

						<Select
							variant="sheet"
							size="sm"
							mono
							searchable
							searchPlaceholder="Search tables…"
							placeholder="— Unassigned —"
							disabled={!effConnId || !effDb}
							aria-label="Target table for {activePlan.datasetName}"
							tooltip="Target table for {activePlan.datasetName}"
							class="w-auto max-w-36 font-medium"
							options={sourceTableOpts}
							value={activePlan.targetTable}
							onChange={(val) =>
								store.setDatasetTargetTable(
									activePlan.datasetId,
									val,
									activeOv.connectionId,
									activeOv.database
								)}
						/>
					</div>
				{/if}
			</Toolbar>

			{#if store.impError}
				<StatusNotice tone="error" compact class="rounded-none shadow-inset-line">
					{store.impError}
				</StatusNotice>
			{/if}

			<!-- 4th row: Main content (Mapping or Preview) + Bottom collapsible/pop-out Results drawer -->
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
					{#if activeStage === 'mapping'}
						<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
							<!-- Mapping table: takes primary flex-1 width -->
							<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden shadow-inset-right">
								{#if activePlan && !activePlan.include}
									<EmptyState
										title={`"${activePlan.datasetName}" is disabled`}
										description="This sheet or file will be skipped during import. Re-enable it via the source selector or below."
										class="flex-1"
									>
										<PhIcon name="eye-slash" size={20} class="order-first text-ink-muted" />
										<Button
											variant="ghost"
											size="sm"
											class="mt-1"
											onclick={() => store.toggleDatasetInclude(activePlan.datasetId, true)}
										>
											Enable source
										</Button>
									</EmptyState>
								{:else}
									{#if activeMissingSourceFields.length > 0}
										<div class="flex flex-wrap items-center gap-2 bg-field px-3 py-1.5 text-xs shadow-inset-line">
											<span class="font-medium text-danger">Expected by preset but missing:</span>
											{#each activeMissingSourceFields as missingField (missingField.id)}
												<span class="rounded-r1 bg-sheet px-1.5 py-0.5 font-mono text-danger">
													{missingField.fieldName}
												</span>
											{/each}
										</div>
									{/if}

									<div class="min-h-0 flex-1 overflow-auto">
										<table class="w-full min-w-table-lg border-separate border-spacing-0 text-xs">
											<thead>
												<tr>
													<th scope="col" class="{th} w-12">Skip</th>
													<th scope="col" class={th}>Source</th>
													<th scope="col" class={th}>Target column</th>
													<th scope="col" class={th}>Output name</th>
													<th scope="col" class={th}>Transform</th>
												</tr>
											</thead>
											<tbody class="[&>tr:last-child>td]:border-b-0">
												{#each store.impMappings as row (row.id)}
													{@const rowMismatch = mismatchForSourceField(row.sourceField)}
													<tr class="align-middle transition-colors duration-100 hover:bg-hover motion-reduce:transition-none {row.ignore ? 'opacity-55' : ''}">
														<td class={td}>
															<Checkbox
																checked={row.ignore}
																aria-label="Ignore {row.sourceField}"
																onchange={(e: Event) =>
																	store.updateImportMapping(row.id, {
																		ignore: (e.currentTarget as HTMLInputElement).checked
																	})}
															/>
														</td>
														<td class="{td} whitespace-nowrap">
															<span class="font-mono font-medium text-ink">{row.sourceField}</span>
															<span class="ml-1.5 font-mono text-ink-muted">{row.sourceType}</span>
															{#if rowMismatch}
																<span
																	class="ml-1.5 rounded-r1 bg-field px-1.5 py-0.5 font-mono {rowMismatch.severity === 'error'
																		? 'text-danger'
																		: 'text-method-put'}"
																	data-tip={rowMismatch.message}
																>
																	{rowMismatch.kind === 'new_source_column'
																		? 'new'
																		: rowMismatch.kind === 'type_changed'
																			? 'type'
																			: 'mismatch'}
																</span>
															{/if}
														</td>
														<td class={td}>
															<Select
																size="sm"
																mono
																searchable
																searchPlaceholder="Search columns…"
																placeholder="— Unmapped —"
																aria-label="Target column for {row.sourceField}"
																disabled={!activePlan?.targetTable}
																class="w-full bg-field {rowMismatch?.kind === 'missing_target_column' ? 'text-danger' : ''}"
																options={targetColumnOptions}
																value={row.targetColumn}
																onChange={(val) => {
																	const targetMeta = store.impTargetColumns.find((c) => c.name === val);
																	store.updateImportMapping(row.id, {
																		targetColumn: val,
																		outputName: val || row.sourceField,
																		ignore: !val,
																		required: targetMeta ? !targetMeta.nullable : false
																	});
																}}
															/>
														</td>
														<td class={td}>
															<Input
																type="text"
																size="sm"
																mono
																aria-label="Output name for {row.sourceField}"
																disabled={row.ignore}
																value={row.outputName}
																placeholder={row.targetColumn || row.sourceField}
																class="w-full"
																oninput={(e: Event) =>
																	store.updateImportMapping(row.id, {
																		outputName: (e.currentTarget as HTMLInputElement).value
																	})}
															/>
														</td>
														<td class={td}>
															<div class="flex items-center gap-1.5">
																<Select
																	size="sm"
																	aria-label="Transform for {row.sourceField}"
																	disabled={row.ignore}
																	class="flex-1 bg-field"
																	options={transformSelectOptions}
																	value={row.transform}
																	onChange={(val) =>
																		store.updateImportMapping(row.id, {
																			transform: val as ImporterTransformOp
																		})}
																/>
																{#if row.transform === 'default_value' && !row.ignore}
																	<Input
																		type="text"
																		size="sm"
																		mono
																		aria-label="Default value for {row.sourceField}"
																		placeholder="Default"
																		value={row.transformParam || ''}
																		class="w-24"
																		oninput={(e: Event) =>
																			store.updateImportMapping(row.id, {
																				transformParam: (e.currentTarget as HTMLInputElement).value
																			})}
																	/>
																{/if}
															</div>
														</td>
													</tr>
												{/each}
											</tbody>
										</table>
									</div>
								{/if}
							</div>

							<!-- Import settings rail -->
							<aside class="flex min-h-0 w-full shrink-0 flex-col gap-4 overflow-auto border-t border-line bg-sheet p-3 lg:w-72 lg:border-l lg:border-t-0">
								<div class="mb-0.5">
									<div class="mb-1.5 text-xs font-semibold text-ink">Import options</div>
									<Field label="Write mode">
										<SegmentedControl
											items={writeModes}
											value={store.impWriteMode}
											size="sm"
											fill
											ariaLabel="Write mode"
											onChange={(id) => (store.impWriteMode = id as ImporterWriteMode)}
										/>
									</Field>
								</div>

								<Field label="Duplicates" for="imp-dup-policy">
									<Select
										id="imp-dup-policy"
										aria-label="Duplicates"
										options={duplicatePolicyOptions}
										bind:value={store.impDuplicatePolicy}
										class="w-full bg-field text-xs"
									/>
								</Field>

								<Field label="Batch size" for="imp-batch-size">
									<Input
										id="imp-batch-size"
										type="number"
										min={50}
										max={10000}
										step={50}
										mono
										bind:value={store.impBatchSize}
										class="tabular-nums"
									/>
								</Field>

								<Field label="Key columns">
									{#if store.impTargetColumns.length > 0}
										<div class="flex flex-wrap gap-1">
											{#each store.impTargetColumns as tc (tc.name)}
												{@const isKey = store.impKeyColumns.includes(tc.name)}
												<ToggleChip
													active={isKey}
													icon={isKey ? 'check' : undefined}
													class="font-mono"
													onclick={() => toggleImportKeyCol(tc.name)}
												>
													{tc.name}
												</ToggleChip>
											{/each}
										</div>
									{:else}
										<div class="text-xs text-ink-muted">Assign a target table to select key columns.</div>
									{/if}
								</Field>

								<Checkbox
									bind:checked={store.impStopOnError}
									label="Stop on first error"
									class="text-xs text-ink"
								/>
							</aside>
						</div>
					{:else}
						<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
							{#if activePlan && !activePlan.include}
								<EmptyState
									compact
									description={`"${activePlan.datasetName}" is disabled. Enable it to validate and preview rows.`}
									class="h-full"
								/>
							{:else if store.impPreview}
								<div class="min-h-0 flex-1 overflow-auto">
									<table class="w-full min-w-max border-separate border-spacing-0 text-code-ui">
										<thead>
											<tr>
												<th scope="col" class="{th} w-12">#</th>
												<th scope="col" class="{th} w-20">Status</th>
												{#each store.impPreview.columns as col (col)}
													<th scope="col" class={th}>{col}</th>
												{/each}
											</tr>
										</thead>
										<tbody class="[&>tr:last-child>td]:border-b-0">
											{#each filteredPreviewRows as row (row.rowIndex)}
												<tr class="transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
													<td class="{td} font-mono tabular-nums text-ink-muted">{row.rowIndex}</td>
													<td class="{td} whitespace-nowrap text-xs">
														<span class="inline-flex items-center gap-1.5 text-ink">
															<span
																class="h-1.5 w-1.5 rounded-full {row.status === 'error'
																	? 'bg-danger'
																	: row.status === 'warning'
																		? 'bg-method-put'
																		: 'bg-method-get'}"
																aria-hidden="true"
															></span>
															{row.status === 'error' ? 'Error' : row.status === 'warning' ? 'Warning' : 'OK'}
														</span>
													</td>
													{#each store.impPreview.columns as col (col)}
														{@const cellIssue = row.issues.find((i) => i.targetColumn === col)}
														{@const cellValue = row.values[col]}
														<td
															data-tip={cellIssue ? cellIssue.message : undefined}
															class="{td} max-w-xs truncate whitespace-nowrap font-mono {cellIssue?.severity === 'error'
																? 'diff-row-rem font-semibold text-danger'
																: cellIssue?.severity === 'warning'
																	? 'bg-field font-medium text-method-put'
																	: 'text-ink'}"
														>
															{#if cellValue === null || cellValue === undefined || cellValue === ''}
																<span class="text-ink-muted">∅</span>
															{:else}
																{String(cellValue)}
															{/if}
														</td>
													{/each}
												</tr>
											{/each}
										</tbody>
									</table>

									{#if store.impPreview.issues.length > 0}
										<div class="px-3 pb-2 pt-3 text-sm font-bold text-ink">
											Issues
											<span class="ml-1 font-mono text-xs font-normal tabular-nums text-ink-muted">
												{store.impPreview.issues.length}
											</span>
										</div>
										<table class="w-full min-w-table-md border-separate border-spacing-0 text-xs">
											<thead>
												<tr>
													<th scope="col" class={th}>Row</th>
													<th scope="col" class={th}>Column</th>
													<th scope="col" class={th}>Type</th>
													<th scope="col" class={th}>Raw value</th>
													<th scope="col" class={th}>Message</th>
												</tr>
											</thead>
											<tbody class="[&>tr:last-child>td]:border-b-0">
												{#each store.impPreview.issues as issue, idx (`val-issue-${idx}`)}
													<tr class="align-top transition-colors duration-100 hover:bg-hover motion-reduce:transition-none">
														<td class="{td} font-mono tabular-nums text-ink-muted">{issue.rowIndex}</td>
														<td class="{td} font-mono font-medium text-ink">{issue.targetColumn}</td>
														<td class="{td} capitalize {issue.severity === 'error' ? 'text-danger' : 'text-method-put'}">
															{issue.kind.replace(/_/g, ' ')}
														</td>
														<td class="{td} font-mono text-ink-muted">{issue.rawValue || '""'}</td>
														<td class="{td} text-ink">{issue.message}</td>
													</tr>
												{/each}
											</tbody>
										</table>
									{/if}
								</div>
							{:else}
								<EmptyState
									compact
									description="Click the refresh button above to validate parsed rows."
									class="h-full"
								/>
							{/if}
						</div>
					{/if}
				</div>

				<!-- Bottom: Collapsible Results drawer (bottom half of 4th row) with pop-out button -->
				<CollapsibleDrawer
					bind:open={resultsOpen}
					bind:popoutOpen={resultsPopoutOpen}
					title="Results"
					icon="list-checks"
					canPopout={true}
					heightClass="h-1/2 min-h-48"
					toggleViewLabel={['View results', 'Hide results']}
					popoutTitle="Import Results"
					popoutSubtitle={store.impInspect.filename}
				>
					{#snippet headerMeta()}
						{#if store.impRunning}
							<span class="font-mono tabular-nums text-acc">· Importing {store.impRunProgress}%</span>
						{:else if store.impRunResult}
							<span class="inline-flex items-center gap-1.5 font-mono tabular-nums text-ink-muted">
								<span
									class="h-1.5 w-1.5 rounded-full {store.impRunResult.ok ? 'bg-method-get' : 'bg-danger'}"
									aria-hidden="true"
								></span>
								{store.impRunResult.succeeded.toLocaleString()} imported · {store.impRunResult.failed} failed · {store.impRunResult.durationMs} ms
							</span>
						{:else}
							<span class="text-ink-muted">· No runs yet</span>
						{/if}
					{/snippet}

					<div class="min-h-0 flex-1 overflow-auto">
						{@render resultsBody()}
					</div>
				</CollapsibleDrawer>
			</div>
		{/if}
	</Sheet>
</main>

<!-- Custom Source Selector Popover Menu -->
{#if store.impInspect}
	<PopoverMenu
		bind:open={sourceMenuOpen}
		position={sourceMenuPos}
		role="listbox"
		ariaLabel="Select data source"
		triggerAttr="data-source-trigger"
		class="max-h-80 overflow-auto"
	>
		{#if store.impDatasetPlans.length > 5}
			<div class="mb-1 pb-1 shadow-inset-line">
				<SearchInput
					bind:value={sourceMenuFilter}
					size="sm"
					placeholder="Filter sources…"
					ariaLabel="Filter sources"
				/>
			</div>
		{/if}

		{#each filteredSourcePlans as plan (plan.datasetId)}
			{@const isSelected = plan.datasetId === store.impDatasetId}
			{@const dsMismatchCount = mismatchesCountForDataset(plan.datasetName)}
			<div
				class="flex min-h-8 items-center gap-1.5 rounded-r1 px-2 py-1 transition-colors {isSelected
					? 'bg-sel'
					: 'hover:bg-hover'}"
			>
				<Checkbox
					checked={plan.include}
					aria-label="Include {plan.datasetName}"
					onchange={() => store.toggleDatasetInclude(plan.datasetId)}
				/>
				<button
					type="button"
					role="option"
					aria-selected={isSelected}
					class="flex min-w-0 flex-1 items-center justify-between gap-2 border-0 bg-transparent p-0 text-left text-xs focus-visible:outline-none"
					onclick={() => {
						store.selectImportDataset(plan.datasetId);
						sourceMenuOpen = false;
					}}
				>
					<span class="flex min-w-0 items-center gap-1.5">
						<span class="truncate font-mono font-medium {plan.include ? 'text-ink' : 'text-ink-muted line-through'}">
							{plan.datasetName}
						</span>
						<span class="truncate font-mono text-ink-muted">
							{#if plan.include}
								→ {formatSourceTargetBadge(plan.datasetName, plan.targetTable)}
							{:else}
								(ignored)
							{/if}
						</span>
					</span>
					<span class="flex shrink-0 items-center gap-1.5">
						{#if dsMismatchCount > 0}
							<span
								class="rounded-r1 bg-field px-1 font-mono text-method-put tabular-nums"
								data-tip="{dsMismatchCount} preset mismatch(es)"
							>
								{dsMismatchCount}
							</span>
						{/if}
						{#if isSelected}
							<PhIcon name="check" size={13} class="text-acc" />
						{/if}
					</span>
				</button>
			</div>
		{:else}
			<div class="px-2.5 py-2 text-center text-xs text-ink-muted">No matching sources.</div>
		{/each}

		{#if missingPresetDatasets.length > 0}
			<div class="my-1 border-t border-line pt-1">
				<div class="px-2 py-0.5 text-xs font-medium text-ink-muted">Missing from file</div>
				{#each missingPresetDatasets as missing (missing.id)}
					<div class="flex items-center gap-2 px-2 py-1 text-xs text-danger" data-tip={missing.message}>
						<PhIcon name="warning-circle" size={12} class="shrink-0" />
						<span class="truncate font-mono">{missing.datasetName}</span>
						<span class="font-mono text-ink-muted">→ {missing.targetTable || 'unassigned'}</span>
					</div>
				{/each}
			</div>
		{/if}
	</PopoverMenu>
{/if}

<PromptModal
	open={savePromptOpen}
	title="Save Importer Preset"
	label="Preset name"
	bind:value={savePresetName}
	placeholder="e.g. Commerce Workbook"
	description={`Saves connection (${activeConnLabel} / ${store.impDatabase || 'none'}), per-source destinations, disabled items, and mappings.`}
	onConfirm={(val) => void confirmSavePreset(val)}
	onCancel={() => (savePromptOpen = false)}
/>