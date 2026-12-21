import * as i18n from '$lib/paraglide/messages';
import { setLocale as setParaglideLocale } from '$lib/paraglide/runtime';
import type { UserTheme } from '$lib/types/theme';
import type {
	ActiveDbSessionInfo,
	ActiveSshSessionInfo,
	ApiDefinition,
	ApiTab,
	AppLocale,
	AppMode,
	CommandExecutionResult,
	CommandLogEntry,
	CommandProgressItem,
	CommandScript,
	CommandStreamEvent,
	ConnectionDefinition,
	CredentialDefinition,
	DbConnection,
	DbDataMigrationMode,
	DbDataMigrationPreview,
	DbDataMigrationResult,
	DbMigrationSection,
	DbMigrationTableSummary,
	DbSchemaApplyResult,
	DbSchemaComparisonResult,
	DbTab,
	ExportBundleSelection,
	ExportFormat,
	ExportPreviewResponse,
	ExportQueryDefinition,
	ExportRunResult,
	ExportStreamEvent,
	ExportWorkspace,
	ImporterColumnMapping,
	ImporterDatasetPlan,
	ImporterDatasetPresetConfig,
	ImporterDetectedField,
	ImporterDuplicatePolicy,
	ImporterInspectResponse,
	ImporterPreset,
	ImporterPresetMismatch,
	ImporterPreviewResponse,
	ImporterRunResult,
	ImporterTargetColumn,
	ImporterWriteMode,
	QueryDefinition,
	ResponsePayload,
	ScenarioDefinition,
	ScenarioExecutionResult,
	SettingsSection,
	SshConnection,
	SyncCompareResponse,
	SyncCustomMasterPayload,
	SyncHistoryEntry,
	SyncPushResponse,
	SyncSelectedItem,
	SyncStreamEvent,
	SyncTarget,
	SyncWorkspace,
	ThemeMode,
	WorkspaceData,
	WorkspaceUiState
} from '$lib/types/workspace';
import {
	KEYBIND_BY_ID,
	formatChord,
	matchesKeybind as matchKeybindUtil,
	normalizeChord,
	resolveKeybindChord,
	type KeybindId
} from '$lib/utils/keybinds';
import { DbExplorerStore } from './db-explorer.svelte';
import { UpdaterStore } from './updater.svelte';

export function uid(): string {
	return Math.random().toString(36).slice(2, 7);
}

function clonePlain<T>(val: T): T {
	return structuredClone($state.snapshot(val) as T);
}

async function readNdjsonStream<T>(
	body: ReadableStream<Uint8Array>,
	onEvent: (event: T) => void
): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let newlineIdx = buffer.indexOf('\n');
			while (newlineIdx >= 0) {
				const line = buffer.slice(0, newlineIdx).trim();
				buffer = buffer.slice(newlineIdx + 1);
				if (line) {
					try {
						onEvent(JSON.parse(line) as T);
					} catch {
						// ignore malformed NDJSON chunk
					}
				}
				newlineIdx = buffer.indexOf('\n');
			}
		}
		const tail = buffer.trim();
		if (tail) {
			try {
				onEvent(JSON.parse(tail) as T);
			} catch {
				// ignore malformed tail
			}
		}
	} finally {
		reader.releaseLock();
	}
}

export class WorkspaceStore {
	data = $state<WorkspaceData>({
		settings: { theme: 'system', dataDir: '', defaultApi: '' },
		apis: [],
		credentials: [],
		queries: [],
		exportWorkspaces: [],
		exportQueries: [],
		importerPresets: [],
		connections: [],
		scenarios: [],
		commands: [],
		sharedHelpers: [],
		syncWorkspaces: [],
		aiGuide: ''
	});

	mode = $state<AppMode>('api');
	tab = $state<ApiTab>('explorer');
	dbTab = $state<DbTab>('explorer');
	dbExplorer = new DbExplorerStore();
	updater = new UpdaterStore();

	themes = $state<UserTheme[]>([]);
	themesDir = $state<string>('');
	/** Live unsaved preview theme while editing in ThemeEditorDrawer. */
	previewTheme = $state<UserTheme | null>(null);
	/** Active slide-over theme editor drawer state. */
	themeEditor = $state<{
		mode: 'create' | 'edit';
		theme: UserTheme | null;
		returnToSettings?: boolean;
	} | null>(null);
	/** Tracks OS dark preference for defaulting when no explicit color scheme has been chosen yet. */
	systemPrefersDark = $state<boolean>(true);

	activeTheme = $derived.by((): UserTheme | null => {
		const id = this.data.settings.customTheme?.trim();
		if (id) {
			const match = this.themes.find((t) => t.id === id);
			if (match) return match;
		}
		const fallbackId =
			this.data.settings.theme === 'light'
				? 'obsidian-light'
				: this.data.settings.theme === 'dark'
					? 'obsidian'
					: this.systemPrefersDark
						? 'obsidian'
						: 'obsidian-light';
		return this.themes.find((t) => t.id === fallbackId) ?? this.themes[0] ?? null;
	});

	/** Effective theme currently rendered (live preview takes priority over saved theme). */
	effectiveTheme = $derived<UserTheme | null>(this.previewTheme ?? this.activeTheme);

	activeApiId = $state<string>('reb');
	epIndex = $state<number>(0);
	rtab = $state<'params' | 'headers' | 'body'>('params');
	activeCredId = $state<string>('c1');
	activeCredTag = $state<string>('');
	adhocQueryId = $state<string>('q1');
	adhocQueryTag = $state<string>('');

	response = $state<ResponsePayload | null>(null);
	responseLoading = $state<boolean>(false);
	filter = $state<string>('');
	rawView = $state<boolean>(false);

	credSel = $state<string>('c1');
	scSel = $state<string>('s1');
	scenarioRuns = $state<Record<string, ScenarioExecutionResult>>({});
	scenarioBreakpoints = $state<Record<string, number | null>>({});

	sidebarCollapsed = $state<{
		explorer: boolean;
		scenarios: boolean;
		credentials: boolean;
		command: boolean;
		sync: boolean;
		export: boolean;
		importer: boolean;
		migration: boolean;
		dbExplorer: boolean;
	}>({
		explorer: false,
		scenarios: false,
		credentials: false,
		command: false,
		sync: false,
		export: false,
		importer: false,
		migration: false,
		dbExplorer: false
	});

	activeScriptKind = $state<'command' | 'shared'>('command');
	activeScriptFilename = $state<string>('');
	commandArgsJson = $state<string>('{\n  "bookingId": "TST-2938"\n}');
	commandRunning = $state<boolean>(false);
	commandResult = $state<CommandExecutionResult | null>(null);
	commandLiveLogs = $state<CommandLogEntry[]>([]);
	commandProgressBars = $state<CommandProgressItem[]>([]);
	private commandAbortController: AbortController | null = null;

	syncSel = $state<string>('');
	syncCurrentDir = $state<string>('');
	syncSelectedPath = $state<string>('');
	syncSelectedQueue = $state<SyncSelectedItem[]>([]);
	syncCompareTargetId = $state<string>('');
	syncCompare = $state<SyncCompareResponse | null>(null);
	syncLoading = $state<boolean>(false);
	syncError = $state<string>('');
	syncCustomMaster = $state<SyncCustomMasterPayload | null>(null);
	syncPushing = $state<boolean>(false);
	syncReverting = $state<boolean>(false);
	syncPushResult = $state<SyncPushResponse | null>(null);
	syncHistory = $state<SyncHistoryEntry[]>([]);
	syncHistoryOpen = $state<boolean>(false);
	syncHistoryPopoutOpen = $state<boolean>(false);
	syncProgressModalOpen = $state<boolean>(false);
	syncTotalFiles = $state<number>(0);
	syncTotalTargets = $state<number>(0);
	syncProgressError = $state<string>('');
	syncProgressFiles = $state<
		{
			relativePath: string;
			bytes: number;
			syncedTargets: string[];
			failedTargets: { label: string; error: string }[];
		}[]
	>([]);

	exportWorkspaceSel = $state<string>('');
	exportSel = $state<string>('');
	exportUsingScratch = $state<boolean>(false);
	scratchExportQuery = $state<ExportQueryDefinition>({
		id: 'scratch_query',
		workspaceId: '',
		name: 'Quick Query',
		connectionId: '',
		sql: '',
		params: [],
		columnWidths: [],
		sheetField: 'sheet',
		sheetName: 'Sheet1',
		format: 'xlsx',
		timeoutMs: 30000,
		limit: 10000,
		defaultFilename: 'query_export'
	});
	exportParamValues = $state<Record<string, Record<string, string>>>({});
	exportBundle = $state<ExportBundleSelection[]>([]);
	exportPreview = $state<ExportPreviewResponse | null>(null);
	exportPreviewLoading = $state<boolean>(false);
	exportPreviewPaginate = $state<boolean>(true);
	exportPreviewPage = $state<number>(1);
	exportPreviewPageSize = $state<number>(10);
	exportSettingsModalOpen = $state<boolean>(false);
	exportSettingsPromptExport = $state<boolean>(false);
	exportSheetTipDismissed = $state<boolean>(false);
	exportRunning = $state<boolean>(false);
	exportProgressModalOpen = $state<boolean>(false);
	exportProgressPercent = $state<number>(0);
	exportProgressLabel = $state<string>('');
	exportProgressError = $state<string>('');
	exportProgressQueries = $state<
		Array<{ queryId: string; queryName: string; sheetName: string; rowsFetched: number }>
	>([]);
	exportRunResult = $state<ExportRunResult | null>(null);
	exportCopiedJsonNotice = $state<boolean>(false);

	// Database Migration
	migSection = $state<DbMigrationSection>('schema');
	migSourceConnId = $state<string>('');
	migSourceDb = $state<string>('');
	migSourceTable = $state<string>('');
	migSourceDatabases = $state<string[]>([]);
	migSourceTables = $state<DbMigrationTableSummary[]>([]);
	migTargetConnId = $state<string>('');
	migTargetDb = $state<string>('');
	migTargetTable = $state<string>('');
	migTargetDatabases = $state<string[]>([]);
	migTargetTables = $state<DbMigrationTableSummary[]>([]);
	migComparing = $state<boolean>(false);
	migComparison = $state<DbSchemaComparisonResult | null>(null);
	migError = $state<string>('');
	migApplyingSchema = $state<boolean>(false);
	migApplyResult = $state<DbSchemaApplyResult | null>(null);
	migDataColumns = $state<string[]>([]);
	migWhereClause = $state<string>('');
	migDataMode = $state<DbDataMigrationMode>('upsert');
	migKeyColumns = $state<string[]>([]);
	migUpdateOnConflictCols = $state<string[]>([]);
	migBatchSize = $state<number>(500);
	migTruncateTarget = $state<boolean>(false);
	migDataPreviewLoading = $state<boolean>(false);
	migDataPreview = $state<DbDataMigrationPreview | null>(null);
	migDataRunning = $state<boolean>(false);
	migDataResult = $state<DbDataMigrationResult | null>(null);

	// Database Importer (Phase 1 stubbed state)
	impPresetSel = $state<string>('');
	impConnId = $state<string>('');
	impDatabase = $state<string>('');
	impTable = $state<string>('');
	impDatabases = $state<string[]>([]);
	impTables = $state<string[]>([]);
	impTargetColumns = $state<ImporterTargetColumn[]>([]);
	impColumnsByTable = $state<Record<string, ImporterTargetColumn[]>>({});
	impFile = $state<{ name: string; sizeBytes: number; sampleText: string } | null>(null);
	impUploadFile = $state<File | null>(null);
	impInspecting = $state<boolean>(false);
	impInspect = $state<ImporterInspectResponse | null>(null);
	impDatasetPlans = $state<ImporterDatasetPlan[]>([]);
	impDatasetId = $state<string>('');
	impMappings = $state<ImporterColumnMapping[]>([]);
	impMismatches = $state<ImporterPresetMismatch[]>([]);
	impDismissedMismatchIds = $state<string[]>([]);
	impValidating = $state<boolean>(false);
	impPreview = $state<ImporterPreviewResponse | null>(null);
	impWriteMode = $state<ImporterWriteMode>('upsert');
	impDuplicatePolicy = $state<ImporterDuplicatePolicy>('skip');
	impKeyColumns = $state<string[]>([]);
	impBatchSize = $state<number>(500);
	impStopOnError = $state<boolean>(false);
	impRunning = $state<boolean>(false);
	impRunProgress = $state<number>(0);
	impRunResult = $state<ImporterRunResult | null>(null);
	impError = $state<string>('');

	modal = $state<null | 'settings' | 'import' | 'api-import' | 'connections' | 'ai-prompts'>(null);
	paletteMode = $state<null | 'tables' | 'commands'>(null);
	quickJumpTrigger = $state<number>(0);
	sqlConsoleHeight = $state<number | null>(null);
	pendingDbExportRequest = $state<{ tabId: string; initialView: 'confirm' | 'settings' } | null>(
		null
	);
	dbWorkspaceModal = $state<{
		open: boolean;
		mode: 'create' | 'edit';
		id?: string;
		name: string;
		connectionIds: string[];
	} | null>(null);
	importKind = $state<'openapi' | 'wsdl'>('openapi');
	settingsSection = $state<SettingsSection>('connections');
	connSel = $state<string>('');
	querySel = $state<string>('');
	activeConnections = $state<ActiveSshSessionInfo[]>([]);
	activeDbConnections = $state<ActiveDbSessionInfo[]>([]);

	saveTimer: ReturnType<typeof setTimeout> | null = null;
	private persistedUiState: WorkspaceUiState = {};
	private lastPersistedWorkspaceKey = '';
	private uiStateSaveTimer: ReturnType<typeof setTimeout> | null = null;

	private patchUiState(patch: Partial<WorkspaceUiState>, debounceMs = 180): void {
		if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
		const send = () => {
			void fetch('/api/workspace/state', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(patch)
			}).catch(() => {
				// Ignore transient state save errors
			});
		};
		if (debounceMs <= 0) {
			send();
			return;
		}
		if (this.uiStateSaveTimer) clearTimeout(this.uiStateSaveTimer);
		this.uiStateSaveTimer = setTimeout(() => {
			this.uiStateSaveTimer = null;
			send();
		}, debounceMs);
	}

	init(initial: WorkspaceData, uiState?: WorkspaceUiState): void {
		this.data = initial;
		if (uiState) {
			this.persistedUiState = uiState;
		}
		this.dbExplorer.selectedCopyFormat =
			uiState?.dbExplorerCopyFormat?.trim() ||
			initial.settings.dbExplorerCopyFormat?.trim() ||
			'csv';
		this.sqlConsoleHeight =
			typeof uiState?.sqlConsoleHeight === 'number' &&
			Number.isFinite(uiState.sqlConsoleHeight) &&
			uiState.sqlConsoleHeight > 0
				? Math.round(uiState.sqlConsoleHeight)
				: null;
		this.dbExplorer.onCopyFormatChange = (format: string) => {
			this.setDbExplorerCopyFormat(format);
		};
		if (
			typeof uiState?.schemaSqlPreviewHeight === 'number' &&
			Number.isFinite(uiState.schemaSqlPreviewHeight) &&
			uiState.schemaSqlPreviewHeight > 0
		) {
			this.dbExplorer.schemaSqlPreviewHeight = Math.round(uiState.schemaSqlPreviewHeight);
		}
		if (typeof uiState?.schemaSqlPreviewCollapsed === 'boolean') {
			this.dbExplorer.schemaSqlPreviewCollapsed = uiState.schemaSqlPreviewCollapsed;
		}
		this.dbExplorer.onSchemaSqlPreviewChange = (height: number, collapsed: boolean) => {
			this.setSchemaSqlPreviewState(height, collapsed);
		};
		this.activeApiId =
			initial.apis.find((a) => a.id === initial.settings.defaultApi)?.id ||
			initial.apis[0]?.id ||
			'';
		this.normalizeSelections();
		this.connSel = initial.connections[0]?.id || '';
		this.querySel = initial.queries[0]?.id || '';
		this.activeScriptFilename =
			initial.commands[0]?.filename || initial.sharedHelpers[0]?.filename || '';
		this.syncSel = initial.syncWorkspaces[0]?.id || '';
		this.normalizeSyncSelections();
		this.exportWorkspaceSel = initial.exportWorkspaces[0]?.id || '';
		const dbConns = initial.connections.filter((c): c is DbConnection => c.type === 'db');
		const firstDb = dbConns[0];
		this.scratchExportQuery.connectionId = firstDb?.id || '';
		this.migSourceConnId = '';
		this.migSourceDb = '';
		this.migSourceTable = '';
		this.migSourceDatabases = [];
		this.migSourceTables = [];
		this.migTargetConnId = '';
		this.migTargetDb = '';
		this.migTargetTable = '';
		this.migTargetDatabases = [];
		this.migTargetTables = [];
		this.migComparison = null;
		this.migDataColumns = [];
		this.migKeyColumns = [];
		this.migUpdateOnConflictCols = [];
		this.impConnId = '';
		this.impDatabase = '';
		this.impTable = '';
		this.exportSel = this.workspaceExportQueries[0]?.id || initial.exportQueries[0]?.id || '';
		this.exportUsingScratch = this.workspaceExportQueries.length === 0;
		this.exportPreview = this.activeExportQuery?.cachedPreview ?? null;
		this.syncExplorerWorkspace();
		this.exportSheetTipDismissed = Boolean(this.persistedUiState.exportSheetTipDismissed);
	}

	restoreLastWorkspacesFromStorage(): void {
		const saved = this.persistedUiState.lastWorkspaces;
		if (!saved) return;
		const savedApiId = saved.api;
		if (
			savedApiId &&
			savedApiId !== this.activeApiId &&
			this.data.apis.some((api) => api.id === savedApiId)
		) {
			this.selectApi(savedApiId);
		}

		const savedSyncId = saved.sync;
		if (
			savedSyncId &&
			savedSyncId !== this.syncSel &&
			this.data.syncWorkspaces.some((sw) => sw.id === savedSyncId)
		) {
			this.selectSyncWorkspace(savedSyncId);
		}

		const savedDbWorkspaceId = saved.export;
		if (
			savedDbWorkspaceId &&
			savedDbWorkspaceId !== this.exportWorkspaceSel &&
			this.data.exportWorkspaces.some((ew) => ew.id === savedDbWorkspaceId)
		) {
			this.selectExportWorkspace(savedDbWorkspaceId);
		}

		this.lastPersistedWorkspaceKey = JSON.stringify({
			api: this.activeApiId || null,
			sync: this.syncSel || null,
			export: this.exportWorkspaceSel || null
		});
	}

	persistLastWorkspacesToStorage(): void {
		const next = {
			api: this.activeApiId || null,
			sync: this.syncSel || null,
			export: this.exportWorkspaceSel || null
		};
		const serialized = JSON.stringify(next);
		if (serialized === this.lastPersistedWorkspaceKey) return;
		this.lastPersistedWorkspaceKey = serialized;
		this.persistedUiState = {
			...this.persistedUiState,
			lastWorkspaces: next
		};
		this.patchUiState({ lastWorkspaces: next });
	}

	get activeApi(): ApiDefinition | undefined {
		return this.data.apis.find((a) => a.id === this.activeApiId) || this.data.apis[0];
	}

	get apiCreds(): CredentialDefinition[] {
		const id = this.activeApi?.id;
		return this.data.credentials.filter((c) => c.api === id);
	}

	get apiScenarios(): ScenarioDefinition[] {
		const id = this.activeApi?.id;
		return this.data.scenarios.filter((s) => s.api === id);
	}

	get activeEndpoint() {
		const api = this.activeApi;
		if (!api || !api.endpoints.length) return undefined;
		return api.endpoints[Math.min(this.epIndex, api.endpoints.length - 1)];
	}

	get activeCred(): CredentialDefinition | undefined {
		return this.apiCreds.find((c) => c.id === this.credSel) || this.apiCreds[0];
	}

	get activeScenario(): ScenarioDefinition | undefined {
		return this.apiScenarios.find((s) => s.id === this.scSel) || this.apiScenarios[0];
	}

	get activeScript(): CommandScript | undefined {
		const list =
			this.activeScriptKind === 'shared' ? this.data.sharedHelpers : this.data.commands;
		return list.find((s) => s.filename === this.activeScriptFilename) || list[0];
	}

	get activeSyncWorkspace(): SyncWorkspace | undefined {
		return (
			this.data.syncWorkspaces.find((s) => s.id === this.syncSel) || this.data.syncWorkspaces[0]
		);
	}

	get activeExportWorkspace(): ExportWorkspace | undefined {
		return (
			this.data.exportWorkspaces.find((w) => w.id === this.exportWorkspaceSel) ||
			this.data.exportWorkspaces[0]
		);
	}

	get workspaceExportQueries(): ExportQueryDefinition[] {
		const wsId = this.activeExportWorkspace?.id;
		const fallbackId = this.data.exportWorkspaces[0]?.id;
		if (!wsId) return this.data.exportQueries;
		return this.data.exportQueries.filter((q) => (q.workspaceId || fallbackId) === wsId);
	}

	isScratchExportQuery(q?: ExportQueryDefinition | null): boolean {
		return Boolean(q && q.id === 'scratch_query');
	}

	get activeExportQuery(): ExportQueryDefinition | undefined {
		const scoped = this.workspaceExportQueries;
		if (this.exportUsingScratch || scoped.length === 0) {
			return this.scratchExportQuery;
		}
		return scoped.find((q) => q.id === this.exportSel) || scoped[0] || this.scratchExportQuery;
	}

	get dbConnections(): DbConnection[] {
		return this.data.connections.filter((c): c is DbConnection => c.type === 'db');
	}

	get workspaceDbConnections(): DbConnection[] {
		const ids = this.activeExportWorkspace?.connectionIds;
		if (ids === undefined) return this.dbConnections;
		return this.dbConnections.filter((c) => ids.includes(c.id));
	}

	get allDbWorkspaceConnectionIds(): string[] {
		const set = new Set<string>();
		for (const c of this.dbExplorer.connections) set.add(c.id);
		for (const c of this.dbConnections) set.add(c.id);
		return Array.from(set);
	}

	get sshConnections(): SshConnection[] {
		return this.data.connections.filter((c): c is SshConnection => c.type === 'ssh');
	}

	normalizeSelections(): void {
		const api = this.activeApi;
		if (api) {
			this.epIndex = Math.min(this.epIndex, Math.max(0, api.endpoints.length - 1));
		}
		const creds = this.apiCreds;
		if (this.activeCredId !== 'q' && !creds.some((c) => c.id === this.activeCredId)) {
			this.activeCredId = creds[0]?.id || '';
			this.activeCredTag =
				creds.find((c) => c.id === this.activeCredId)?.queryConfig?.tag || '';
		}
		if (!creds.some((c) => c.id === this.credSel)) {
			this.credSel = creds[0]?.id || '';
		}
		const scs = this.apiScenarios;
		if (!scs.some((s) => s.id === this.scSel)) {
			this.scSel = scs[0]?.id || '';
		}
		if (!this.data.queries.some((q) => q.id === this.adhocQueryId)) {
			this.adhocQueryId = this.data.queries[0]?.id || '';
		}
	}

	resolvedCredValues(
		cred: CredentialDefinition | undefined,
		tag?: string
	): Record<string, string> {
		if (!cred) return {};
		if (cred.source === 'manual') return cred.values;
		const effectiveTag = tag || cred.queryConfig.tag;
		if (effectiveTag && cred.queryConfig.taggedValues?.[effectiveTag]) {
			return cred.queryConfig.taggedValues[effectiveTag];
		}
		return cred.queryConfig.cachedValues ?? {};
	}

	normalizeSyncSelections(): void {
		const sw = this.activeSyncWorkspace;
		if (!sw) {
			this.syncCompareTargetId = '';
			return;
		}
		if (!sw.targets.some((t) => t.id === sw.masterTargetId)) {
			sw.masterTargetId = sw.targets[0]?.id || '';
		}
		const others = sw.targets.filter((t) => t.id !== sw.masterTargetId);
		if (!others.some((t) => t.id === this.syncCompareTargetId)) {
			this.syncCompareTargetId = others[0]?.id || sw.masterTargetId || '';
		}
	}

	selectSyncWorkspace(syncId: string): void {
		this.syncSel = syncId;
		this.syncCurrentDir = '';
		this.syncSelectedPath = '';
		this.syncSelectedQueue = [];
		this.syncCompare = null;
		this.syncError = '';
		this.syncCustomMaster = null;
		this.syncPushResult = null;
		this.normalizeSyncSelections();
	}

	enableSyncCustomMaster(relativePath: string, initialContent: string): void {
		this.syncCustomMaster = {
			relativePath,
			content: initialContent,
			includeMaster: false
		};
	}

	updateSyncCustomMasterContent(content: string): void {
		if (!this.syncCustomMaster) return;
		this.syncCustomMaster.content = content;
	}

	setSyncCustomMasterIncludeMaster(includeMaster: boolean): void {
		if (!this.syncCustomMaster) return;
		this.syncCustomMaster.includeMaster = includeMaster;
	}

	clearSyncCustomMaster(): void {
		this.syncCustomMaster = null;
	}

	isSyncQueued(path: string): boolean {
		return this.syncSelectedQueue.some((item) => item.path === path);
	}

	toggleSyncQueueItem(path: string, type: 'file' | 'directory'): void {
		const idx = this.syncSelectedQueue.findIndex((item) => item.path === path);
		if (idx >= 0) {
			this.syncSelectedQueue.splice(idx, 1);
		} else {
			this.syncSelectedQueue.push({ path, type });
		}
	}

	removeSyncQueueItem(path: string): void {
		this.syncSelectedQueue = this.syncSelectedQueue.filter((item) => item.path !== path);
	}

	clearSyncQueue(): void {
		this.syncSelectedQueue = [];
	}

	createSyncWorkspace(): SyncWorkspace {
		const next: SyncWorkspace = {
			id: `sync_${uid()}`,
			name: `Sync workspace ${this.data.syncWorkspaces.length + 1}`,
			masterTargetId: '',
			targets: []
		};
		this.data.syncWorkspaces.push(next);
		this.selectSyncWorkspace(next.id);
		void this.persistSyncWorkspace(next);
		return next;
	}

	toggleSidebar(
		key:
			| 'explorer'
			| 'scenarios'
			| 'credentials'
			| 'command'
			| 'sync'
			| 'export'
			| 'importer'
			| 'migration'
			| 'dbExplorer'
	): void {
		this.sidebarCollapsed[key] = !this.sidebarCollapsed[key];
	}

	setSidebarWidth(
		key:
			| 'explorer'
			| 'scenarios'
			| 'credentials'
			| 'command'
			| 'sync'
			| 'export'
			| 'importer'
			| 'migration'
			| 'dbExplorer',
		width: number | null
	): void {
		const next: Record<string, number> = { ...(this.data.settings.sidebarWidths ?? {}) };
		if (width === null || !Number.isFinite(width) || width <= 0) {
			delete next[key];
		} else {
			next[key] = Math.round(width);
		}
		this.data.settings.sidebarWidths = Object.keys(next).length > 0 ? next : undefined;
		this.debouncePersist(async () => {
			await this.persistSettings();
		});
	}

	setDbExplorerCopyFormat(format: string): void {
		const trimmed = format.trim() || 'csv';
		if (this.persistedUiState.dbExplorerCopyFormat === trimmed) return;
		this.persistedUiState = { ...this.persistedUiState, dbExplorerCopyFormat: trimmed };
		this.patchUiState({ dbExplorerCopyFormat: trimmed });
	}

	setSqlConsoleHeight(height: number | null): void {
		const normalized =
			typeof height === 'number' && Number.isFinite(height) && height > 0
				? Math.round(height)
				: null;
		this.sqlConsoleHeight = normalized;
		this.persistedUiState = { ...this.persistedUiState, sqlConsoleHeight: normalized };
		this.patchUiState({ sqlConsoleHeight: normalized });
	}

	setSchemaSqlPreviewState(height: number, collapsed: boolean): void {
		const normalized = Number.isFinite(height) && height > 0 ? Math.round(height) : 176;
		this.persistedUiState = {
			...this.persistedUiState,
			schemaSqlPreviewHeight: normalized,
			schemaSqlPreviewCollapsed: collapsed
		};
		this.patchUiState({
			schemaSqlPreviewHeight: normalized,
			schemaSqlPreviewCollapsed: collapsed
		});
	}

	toggleScenarioBreakpoint(scenarioId: string, stepIndex: number): void {
		const current = this.scenarioBreakpoints[scenarioId];
		this.scenarioBreakpoints[scenarioId] = current === stepIndex ? null : stepIndex;
	}

	selectApi(apiId: string): void {
		this.activeApiId = apiId;
		this.epIndex = 0;
		this.response = null;
		this.filter = '';
		this.activeCredTag = '';
		this.adhocQueryTag = '';
		this.normalizeSelections();
	}

	buildHash(): string {
		let base = '';
		if (this.mode === 'command') {
			const script = this.activeScript;
			const kind = script?.kind ?? this.activeScriptKind;
			const file = script?.filename ?? this.activeScriptFilename;
			base = file ? `#/command/${kind}/${encodeURIComponent(file)}` : `#/command/${kind}`;
		} else if (this.mode === 'sync') {
			const sw = this.activeSyncWorkspace;
			base = sw ? `#/sync/${encodeURIComponent(sw.id)}` : `#/sync`;
		} else if (this.mode === 'export') {
			if (this.dbTab === 'explorer') {
				base = `#/export/explorer`;
			} else if (this.dbTab === 'migration') {
				base = `#/export/migration`;
			} else if (this.dbTab === 'importer') {
				base = `#/export/importer`;
			} else {
				const ew = this.activeExportWorkspace;
				const eq = this.activeExportQuery;
				if (ew && eq) {
					base = `#/export/${encodeURIComponent(ew.id)}/${encodeURIComponent(eq.id)}`;
				} else if (ew) {
					base = `#/export/${encodeURIComponent(ew.id)}`;
				} else {
					base = `#/export`;
				}
			}
		} else {
			const api = this.activeApi;
			const apiKey = api ? encodeURIComponent(api.slug || api.id) : '';
			if (!apiKey) {
				base = `#/api`;
			} else if (this.tab === 'scenarios') {
				const sc = this.activeScenario;
				base = sc
					? `#/api/${apiKey}/scenarios/${encodeURIComponent(sc.id)}`
					: `#/api/${apiKey}/scenarios`;
			} else if (this.tab === 'credentials') {
				const cr = this.activeCred;
				base = cr
					? `#/api/${apiKey}/credentials/${encodeURIComponent(cr.id)}`
					: `#/api/${apiKey}/credentials`;
			} else {
				const ep = this.activeEndpoint;
				const epKey = ep?.id ? encodeURIComponent(ep.id) : String(this.epIndex);
				base = `#/api/${apiKey}/explorer/${epKey}`;
			}
		}

		const params = new URLSearchParams();
		if (this.mode === 'api' && this.tab === 'explorer' && this.rtab !== 'params') {
			params.set('rtab', this.rtab);
		}
		if (this.mode === 'sync') {
			if (this.syncCurrentDir) params.set('dir', this.syncCurrentDir);
			if (this.syncSelectedPath && this.syncSelectedPath !== this.syncCurrentDir) {
				params.set('path', this.syncSelectedPath);
			}
			if (this.syncCompareTargetId) params.set('compare', this.syncCompareTargetId);
		}
		if (this.modal === 'settings') {
			params.set('settings', this.settingsSection);
			if (this.settingsSection === 'connections' && this.connSel) {
				params.set('item', this.connSel);
			}
		} else if (this.modal === 'connections') {
			params.set('modal', 'connections');
		} else if (this.modal === 'ai-prompts') {
			params.set('modal', 'ai-prompts');
		}

		const qs = params.toString();
		return qs ? `${base}?${qs}` : base;
	}

	applyHash(rawHash: string): void {
		const trimmed = (rawHash || '').replace(/^#/, '').trim();
		if (!trimmed) return;

		const qIdx = trimmed.indexOf('?');
		const pathPart = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
		const queryPart = qIdx >= 0 ? trimmed.slice(qIdx + 1) : '';
		const search = new URLSearchParams(queryPart);

		const segments = pathPart
			.replace(/^\/+/, '')
			.split('/')
			.filter(Boolean)
			.map((s) => {
				try {
					return decodeURIComponent(s);
				} catch {
					return s;
				}
			});

		if (segments[0] === 'command') {
			this.mode = 'command';
			const kind = segments[1] === 'shared' ? 'shared' : 'command';
			this.activeScriptKind = kind;
			const targetFile = segments[2];
			if (targetFile) {
				const list = kind === 'shared' ? this.data.sharedHelpers : this.data.commands;
				const found = list.find((s) => s.filename === targetFile || s.name === targetFile);
				if (found) {
					this.activeScriptFilename = found.filename;
				}
			}
		} else if (segments[0] === 'sync') {
			this.mode = 'sync';
			const syncId = segments[1];
			if (syncId && this.data.syncWorkspaces.some((s) => s.id === syncId)) {
				this.syncSel = syncId;
			}
			this.syncCurrentDir = search.get('dir') || '';
			this.syncSelectedPath = search.get('path') || this.syncCurrentDir;
			const cmp = search.get('compare');
			if (cmp) this.syncCompareTargetId = cmp;
			this.normalizeSyncSelections();
		} else if (segments[0] === 'export') {
			this.mode = 'export';
			const seg1 = segments[1];
			if (seg1 === 'explorer' || seg1 === 'migration' || seg1 === 'importer') {
				this.dbTab = seg1;
			} else {
				this.dbTab = 'explorer';
				if (seg1 && this.data.exportWorkspaces.some((w) => w.id === seg1)) {
					this.exportWorkspaceSel = seg1;
				}
			}
		} else if (segments[0] === 'api') {
			this.mode = 'api';
			const apiSeg = segments[1];
			if (apiSeg) {
				const matchedApi = this.data.apis.find((a) => a.slug === apiSeg || a.id === apiSeg);
				if (matchedApi) {
					if (this.activeApiId !== matchedApi.id) {
						this.activeApiId = matchedApi.id;
						this.response = null;
						this.filter = '';
					}
				}
			}
			const tabSeg = segments[2];
			if (tabSeg === 'explorer' || tabSeg === 'scenarios' || tabSeg === 'credentials') {
				this.tab = tabSeg;
			}
			const itemSeg = segments[3];
			if (itemSeg) {
				const api = this.activeApi;
				if (this.tab === 'explorer' && api) {
					const byId = api.endpoints.findIndex((e) => e.id === itemSeg);
					if (byId >= 0) {
						this.epIndex = byId;
					} else if (/^\d+$/.test(itemSeg)) {
						this.epIndex = Math.max(
							0,
							Math.min(Number(itemSeg), Math.max(0, api.endpoints.length - 1))
						);
					}
				} else if (this.tab === 'scenarios') {
					if (this.apiScenarios.some((s) => s.id === itemSeg)) {
						this.scSel = itemSeg;
					}
				} else if (this.tab === 'credentials') {
					if (this.apiCreds.some((c) => c.id === itemSeg)) {
						this.credSel = itemSeg;
					}
				}
			}

			const rtabParam = search.get('rtab');
			if (rtabParam === 'params' || rtabParam === 'headers' || rtabParam === 'body') {
				this.rtab = rtabParam;
			} else {
				this.rtab = 'params';
			}
		}

		this.normalizeSelections();

		const settingsParam = search.get('settings');
		if (
			settingsParam === 'connections' ||
			settingsParam === 'mcp' ||
			settingsParam === 'keybinds' ||
			settingsParam === 'general'
		) {
			this.modal = 'settings';
			this.settingsSection = settingsParam;
			const itemParam = search.get('item');
			if (itemParam) {
				if (
					settingsParam === 'connections' &&
					this.data.connections.some((c) => c.id === itemParam)
				) {
					this.connSel = itemParam;
				}
			}
		} else if (search.get('modal') === 'connections') {
			this.modal = 'connections';
		} else if (search.get('modal') === 'ai-prompts') {
			this.modal = 'ai-prompts';
		} else if (
			this.modal === 'settings' ||
			this.modal === 'connections' ||
			this.modal === 'ai-prompts'
		) {
			this.modal = null;
		}
	}

	debouncePersist(fn: () => Promise<void>): void {
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			void fn();
		}, 250);
	}

	async persistActiveApi(): Promise<void> {
		const api = this.activeApi;
		if (!api) return;
		await fetch(`/api/apis/${encodeURIComponent(api.id)}`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(api)
		});
	}

	async persistApiCredentials(): Promise<void> {
		const api = this.activeApi;
		if (!api) return;
		await fetch('/api/credentials', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ apiId: api.id, credentials: this.apiCreds })
		});
	}

	async persistConnection(conn: ConnectionDefinition, previousId?: string): Promise<void> {
		const res = await fetch('/api/connections', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(previousId ? { ...conn, previousId } : conn)
		});
		if (!res.ok) {
			const payload = (await res.json().catch(() => ({}))) as { error?: string };
			throw new Error(payload.error || i18n.store_ws_err_save_conn());
		}
	}

	async renameConnectionId(oldId: string, rawNewId: string): Promise<void> {
		const newId = rawNewId.trim();
		if (!newId || newId === oldId) return;
		const target = this.data.connections.find((c) => c.id === oldId);
		if (!target) return;
		const updated = { ...target, id: newId };
		await this.persistConnection(updated, oldId);

		target.id = newId;
		if (this.connSel === oldId) {
			this.connSel = newId;
		}
		for (const conn of this.data.connections) {
			if ((conn.type === 'db' || conn.type === 'ssh') && conn.via === oldId) conn.via = newId;
		}
		for (const q of this.data.queries) {
			if (q.connectionId === oldId) q.connectionId = newId;
		}
		for (const cred of this.data.credentials) {
			if (cred.via === oldId) cred.via = newId;
		}
		for (const sc of this.data.scenarios) {
			for (const step of sc.steps) {
				for (const act of step.then) {
					if (act.type === 'db' && act.connectionId === oldId) {
						act.connectionId = newId;
					}
				}
			}
		}
	}

	async deleteConnection(id: string): Promise<void> {
		this.data.connections = this.data.connections.filter((c) => c.id !== id);
		for (const conn of this.data.connections) {
			if ((conn.type === 'db' || conn.type === 'ssh') && conn.via === id) {
				conn.via = conn.type === 'db' ? '' : undefined;
			}
		}
		for (const cred of this.data.credentials) {
			if (cred.via === id) cred.via = '';
		}
		this.connSel = this.data.connections[0]?.id || '';
		await fetch('/api/connections', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
		void this.refreshActiveConnections();
	}

	async refreshActiveConnections(options?: { throwOnError?: boolean }): Promise<void> {
		try {
			const res = await fetch('/api/connections');
			if (!res.ok) {
				if (options?.throwOnError) {
					const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
					throw new Error(data.error || data.message || i18n.store_ws_err_refresh_conns());
				}
				return;
			}
			const data = (await res.json()) as {
				sessions?: ActiveSshSessionInfo[];
				dbSessions?: ActiveDbSessionInfo[];
			};
			this.activeConnections = data.sessions ?? [];
			this.activeDbConnections = data.dbSessions ?? [];
		} catch (err) {
			if (options?.throwOnError) throw err;
		}
	}

	async connectSsh(id: string): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'test', id })
		});
		const data = (await res.json().catch(() => ({}))) as {
			ok?: boolean;
			error?: string;
			message?: string;
			latencyMs?: number;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (data.sessions) {
			this.activeConnections = data.sessions;
		}
		if (data.dbSessions) {
			this.activeDbConnections = data.dbSessions;
		}
		if (!data.sessions && !data.dbSessions) {
			await this.refreshActiveConnections();
		}
		return {
			ok: Boolean(data.ok),
			message:
				data.message ||
				data.error ||
				(data.ok ? i18n.store_ws_connected() : i18n.store_ws_conn_failed()),
			latencyMs: data.latencyMs
		};
	}

	async connectDb(
		id: string,
		database?: string
	): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'connect-db', id, database })
		});
		const data = (await res.json().catch(() => ({}))) as {
			ok?: boolean;
			error?: string;
			message?: string;
			latencyMs?: number;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (data.sessions) this.activeConnections = data.sessions;
		if (data.dbSessions) this.activeDbConnections = data.dbSessions;
		else await this.refreshActiveConnections();
		return {
			ok: Boolean(data.ok),
			message:
				data.message ||
				data.error ||
				(data.ok ? i18n.store_ws_connected() : i18n.store_ws_conn_failed()),
			latencyMs: data.latencyMs
		};
	}

	async reconnectDb(
		id: string,
		database?: string
	): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'reconnect-db', id, database })
		});
		const data = (await res.json().catch(() => ({}))) as {
			ok?: boolean;
			error?: string;
			message?: string;
			latencyMs?: number;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (data.sessions) this.activeConnections = data.sessions;
		if (data.dbSessions) this.activeDbConnections = data.dbSessions;
		else await this.refreshActiveConnections();
		return {
			ok: Boolean(data.ok),
			message:
				data.message ||
				data.error ||
				(data.ok ? i18n.store_ws_reconnected() : i18n.store_ws_reconn_failed()),
			latencyMs: data.latencyMs
		};
	}

	async killActiveDbConnection(id: string, database?: string): Promise<void> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'kill-db', id, database })
		});
		const data = (await res.json().catch(() => ({}))) as {
			error?: string;
			message?: string;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (!res.ok) {
			throw new Error(data.error || data.message || i18n.store_ws_err_disconnect_db());
		}
		if (data.sessions) this.activeConnections = data.sessions;
		this.activeDbConnections = data.dbSessions ?? [];
	}

	async killActiveConnection(id: string): Promise<void> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'kill', id })
		});
		const data = (await res.json().catch(() => ({}))) as {
			error?: string;
			message?: string;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (!res.ok) {
			throw new Error(data.error || data.message || i18n.store_ws_err_disconnect_ssh());
		}
		this.activeConnections = data.sessions ?? [];
		if (data.dbSessions) this.activeDbConnections = data.dbSessions;
	}

	async killActiveTunnel(id: string, targetHost: string, targetPort: number): Promise<void> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'kill-tunnel', id, targetHost, targetPort })
		});
		const data = (await res.json().catch(() => ({}))) as {
			error?: string;
			message?: string;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (!res.ok) {
			throw new Error(data.error || data.message || i18n.store_ws_err_close_tunnel());
		}
		this.activeConnections = data.sessions ?? [];
		if (data.dbSessions) this.activeDbConnections = data.dbSessions;
	}

	async killAllActiveConnections(): Promise<void> {
		const res = await fetch('/api/connections', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'kill-all' })
		});
		const data = (await res.json().catch(() => ({}))) as {
			error?: string;
			message?: string;
			sessions?: ActiveSshSessionInfo[];
			dbSessions?: ActiveDbSessionInfo[];
		};
		if (!res.ok) {
			throw new Error(data.error || data.message || i18n.store_ws_err_disconnect_all());
		}
		this.activeConnections = data.sessions ?? [];
		this.activeDbConnections = data.dbSessions ?? [];
	}

	async persistQuery(query: QueryDefinition): Promise<void> {
		await fetch('/api/queries', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(query)
		});
	}

	async deleteQuery(id: string): Promise<void> {
		this.data.queries = this.data.queries.filter((q) => q.id !== id);
		this.querySel = this.data.queries[0]?.id || '';
		await fetch('/api/queries', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
	}

	async persistScenario(scenario: ScenarioDefinition): Promise<void> {
		const api = this.activeApi;
		if (!api) return;
		await fetch('/api/scenarios', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ apiId: api.id, scenario })
		});
	}

	async deleteScenario(scenarioId: string): Promise<void> {
		const api = this.activeApi;
		if (!api) return;
		this.data.scenarios = this.data.scenarios.filter((s) => s.id !== scenarioId);
		this.normalizeSelections();
		await fetch('/api/scenarios', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ apiId: api.id, scenarioId })
		});
	}

	async persistScript(script: CommandScript): Promise<void> {
		await fetch('/api/commands', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(script)
		});
	}

	async deleteScript(script: CommandScript): Promise<void> {
		if (script.kind === 'shared') {
			this.data.sharedHelpers = this.data.sharedHelpers.filter(
				(s) => s.filename !== script.filename
			);
		} else {
			this.data.commands = this.data.commands.filter((s) => s.filename !== script.filename);
		}
		const next = this.data.commands[0] || this.data.sharedHelpers[0];
		if (next) {
			this.activeScriptKind = next.kind;
			this.activeScriptFilename = next.filename;
		} else {
			this.activeScriptFilename = '';
		}
		await fetch('/api/commands', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ filename: script.filename, kind: script.kind })
		});
	}

	initThemes(themes: UserTheme[], themesDir: string): void {
		this.themes = themes;
		this.themesDir = themesDir;
	}

	async setLocale(locale: AppLocale): Promise<void> {
		this.data.settings.locale = locale;
		await this.persistSettings();
		setParaglideLocale(locale, { reload: true });
	}

	async setCustomTheme(themeId: string | null): Promise<{ ok: boolean; error?: string }> {
		if (themeId) {
			const target = this.themes.find((t) => t.id === themeId);
			this.data.settings.customTheme = themeId;
			if (target) {
				this.data.settings.theme = target.base;
			}
		} else {
			delete this.data.settings.customTheme;
		}
		return this.persistSettings();
	}

	async refreshThemes(): Promise<{ ok: boolean; error?: string }> {
		try {
			const res = await fetch('/api/themes');
			const body = (await res.json().catch(() => null)) as {
				themes?: UserTheme[];
				themesDir?: string;
				error?: string;
			} | null;
			if (!res.ok) {
				return {
					ok: false,
					error: body?.error || i18n.store_ws_err_reload_themes_http({ status: res.status })
				};
			}
			if (body?.themes) {
				this.themes = body.themes;
			}
			if (typeof body?.themesDir === 'string') {
				this.themesDir = body.themesDir;
			}
			return { ok: true };
		} catch (err) {
			return {
				ok: false,
				error: err instanceof Error ? err.message : i18n.store_ws_err_reload_themes()
			};
		}
	}

	async saveCustomTheme(
		theme: unknown
	): Promise<{ ok: boolean; theme?: UserTheme; error?: string }> {
		const res = await fetch('/api/themes', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(theme)
		});
		const body = (await res.json().catch(() => ({}))) as {
			ok?: boolean;
			theme?: UserTheme;
			themes?: UserTheme[];
			themesDir?: string;
			error?: string;
		};
		if (!res.ok || body.ok === false) {
			return { ok: false, error: body.error || i18n.store_ws_err_save_theme() };
		}
		if (body.themes) this.themes = body.themes;
		if (typeof body.themesDir === 'string') this.themesDir = body.themesDir;
		return { ok: true, theme: body.theme };
	}

	async deleteCustomTheme(id: string): Promise<{ ok: boolean; error?: string }> {
		const res = await fetch('/api/themes', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
		const body = (await res.json().catch(() => ({}))) as {
			ok?: boolean;
			themes?: UserTheme[];
			themesDir?: string;
			error?: string;
		};
		if (!res.ok || body.ok === false) {
			return { ok: false, error: body.error || i18n.store_ws_err_delete_theme() };
		}
		if (body.themes) this.themes = body.themes;
		if (typeof body.themesDir === 'string') this.themesDir = body.themesDir;
		if (this.data.settings.customTheme === id) {
			delete this.data.settings.customTheme;
			await this.persistSettings();
		}
		return { ok: true };
	}

	async persistSettings(theme?: ThemeMode, reloadWorkspace = false): Promise<{ ok: boolean; error?: string }> {
		if (theme) {
			this.data.settings.theme = theme;
			delete this.data.settings.customTheme;
		}
		const res = await fetch('/api/workspace', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(this.data.settings)
		});
		const body = (await res.json().catch(() => ({}))) as {
			ok?: boolean;
			error?: string;
			workspace?: WorkspaceData;
		};
		if (!res.ok || body.ok === false) {
			return { ok: false, error: body.error || i18n.store_ws_err_save_settings() };
		}
		if (reloadWorkspace && body.workspace) {
			this.init(body.workspace);
		}
		return { ok: true };
	}

	async setWorkspaceDirectory(dirPath: string): Promise<{ ok: boolean; error?: string }> {
		const trimmed = dirPath.trim();
		if (!trimmed) {
			return { ok: false, error: i18n.store_ws_err_workspace_dir_req() };
		}
		this.data.settings.dataDir = trimmed;
		return this.persistSettings(undefined, true);
	}

	getKeybind(id: KeybindId): string {
		return resolveKeybindChord(id, this.data.settings.keybinds);
	}

	formatKeybind(id: KeybindId): string {
		return formatChord(this.getKeybind(id));
	}

	matchesKeybind(e: KeyboardEvent, id: KeybindId): boolean {
		return matchKeybindUtil(e, id, this.data.settings.keybinds);
	}

	async setKeybind(id: KeybindId, chord: string): Promise<void> {
		const normalized = normalizeChord(chord);
		const defaultChord = KEYBIND_BY_ID[id]?.defaultChord ?? '';
		const next: Record<string, string> = { ...(this.data.settings.keybinds ?? {}) };
		if (normalized === defaultChord) {
			delete next[id];
		} else {
			next[id] = normalized;
		}
		this.data.settings.keybinds = Object.keys(next).length > 0 ? next : undefined;
		await this.persistSettings();
	}

	async resetKeybind(id: KeybindId): Promise<void> {
		if (!this.data.settings.keybinds) return;
		const next: Record<string, string> = { ...this.data.settings.keybinds };
		delete next[id];
		this.data.settings.keybinds = Object.keys(next).length > 0 ? next : undefined;
		await this.persistSettings();
	}

	async resetAllKeybinds(): Promise<void> {
		if (!this.data.settings.keybinds) return;
		this.data.settings.keybinds = undefined;
		await this.persistSettings();
	}

	toggleActiveSidebar(): void {
		if (this.mode === 'command') {
			this.toggleSidebar('command');
		} else if (this.mode === 'sync') {
			this.toggleSidebar('sync');
		} else if (this.mode === 'export') {
			if (this.dbTab === 'importer') {
				this.toggleSidebar('importer');
			} else if (this.dbTab === 'migration') {
				this.toggleSidebar('migration');
			} else if (this.dbTab === 'explorer') {
				this.toggleSidebar('dbExplorer');
			}
		} else if (this.tab === 'scenarios') {
			this.toggleSidebar('scenarios');
		} else if (this.tab === 'credentials') {
			this.toggleSidebar('credentials');
		} else {
			this.toggleSidebar('explorer');
		}
	}

	async sendRequest(): Promise<void> {
		const api = this.activeApi;
		const ep = this.activeEndpoint;
		if (!api || !ep) return;

		this.responseLoading = true;
		this.filter = '';

		const inputs: Record<string, string> = {};
		for (const p of ep.params) {
			if (p.key) inputs[p.key] = p.value;
		}
		const adhocQuery =
			this.activeCredId === 'q'
				? this.data.queries.find((q) => q.id === this.adhocQueryId)
				: undefined;

		try {
			const res = await fetch('/api/execute/request', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					apiId: api.id,
					endpointIndex: this.epIndex,
					credentialId: this.activeCredId,
					credentialTag:
						this.activeCredId !== 'q' ? this.activeCredTag || undefined : undefined,
					inputs,
					headers: ep.headers,
					body: ep.body,
					adhocQueryId: this.activeCredId === 'q' ? this.adhocQueryId : undefined,
					adhocQueryParams: adhocQuery ? { ...adhocQuery.cache } : undefined,
					adhocQueryTag:
						this.activeCredId === 'q' ? this.adhocQueryTag || undefined : undefined
				})
			});
			const payload = (await res.json()) as ResponsePayload & { error?: string };
			if (!res.ok && payload.error && payload.data === undefined) {
				this.response = {
					status: res.status,
					ms: 0,
					format: 'json',
					rawText: JSON.stringify(payload, null, 2),
					data: payload,
					error: payload.error
				};
			} else {
				this.response = payload;
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Request failed';
			this.response = {
				status: 0,
				ms: 0,
				format: 'json',
				rawText: JSON.stringify({ error: message }, null, 2),
				data: { error: message },
				error: message
			};
		} finally {
			this.responseLoading = false;
			void this.refreshActiveConnections();
		}
	}

	async refreshCredential(credId: string, tag?: string): Promise<void> {
		const res = await fetch(`/api/credentials/${encodeURIComponent(credId)}/refresh`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(tag ? { tag } : {})
		});
		const data = (await res.json()) as {
			values?: Record<string, string>;
			cachedAt?: string;
			availableTags?: string[];
			selectedTag?: string;
			taggedValues?: Record<string, Record<string, string>>;
			error?: string;
		};
		if (!res.ok) {
			throw new Error(data.error || i18n.store_ws_err_refresh_cred());
		}
		const cred = this.data.credentials.find((c) => c.id === credId);
		if (cred && data.values) {
			cred.queryConfig.cachedValues = data.values;
			cred.queryConfig.cachedAt = data.cachedAt ?? null;
			cred.queryConfig.availableTags = data.availableTags;
			cred.queryConfig.tag = data.selectedTag;
			cred.queryConfig.taggedValues = data.taggedValues;
		}
	}

	async previewQuery(
		queryId: string,
		apiId: string,
		params: Record<string, string>,
		tag?: string
	): Promise<{
		values: Record<string, string>;
		availableTags: string[];
		selectedTag?: string;
		taggedValues?: Record<string, Record<string, string>>;
	}> {
		const res = await fetch('/api/queries', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				action: 'preview',
				queryId,
				apiId,
				params,
				tag
			})
		});
		const payload = (await res.json()) as {
			values?: Record<string, string>;
			availableTags?: string[];
			selectedTag?: string;
			taggedValues?: Record<string, Record<string, string>>;
			error?: string;
		};
		if (!res.ok) {
			throw new Error(payload.error || i18n.store_ws_err_exec_query());
		}
		return {
			values: payload.values ?? {},
			availableTags: payload.availableTags ?? [],
			selectedTag: payload.selectedTag,
			taggedValues: payload.taggedValues
		};
	}

	async invalidateCredential(credId: string): Promise<void> {
		const res = await fetch(`/api/credentials/${encodeURIComponent(credId)}/refresh`, {
			method: 'DELETE'
		});
		if (!res.ok) return;
		const cred = this.data.credentials.find((c) => c.id === credId);
		if (cred) {
			cred.queryConfig.cachedValues = null;
			cred.queryConfig.cachedAt = null;
			cred.queryConfig.availableTags = undefined;
			cred.queryConfig.taggedValues = undefined;
		}
	}

	async runScenario(scenarioId: string): Promise<void> {
		const bp = this.scenarioBreakpoints[scenarioId];
		const res = await fetch('/api/execute/scenario', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				scenarioId,
				stopAfterStepIndex: typeof bp === 'number' ? bp : undefined
			})
		});
		const data = (await res.json()) as ScenarioExecutionResult;
		this.scenarioRuns[scenarioId] = data;
		void this.refreshActiveConnections();
	}

	clearCommandOutput(): void {
		this.commandResult = null;
		this.commandLiveLogs = [];
		this.commandProgressBars = [];
	}

	stopCommand(): void {
		this.commandAbortController?.abort();
	}

	async runCommand(): Promise<void> {
		const script = this.activeScript;
		if (!script || this.commandRunning) return;
		const startedAt = Date.now();
		this.commandRunning = true;
		this.clearCommandOutput();

		let parsedArgs: Record<string, unknown> = {};
		try {
			parsedArgs = JSON.parse(this.commandArgsJson || '{}');
		} catch {
			this.commandResult = {
				ok: false,
				durationMs: 0,
				logs: [],
				progress: [],
				result: null,
				error: i18n.store_ws_err_cmd_args_json()
			};
			this.commandRunning = false;
			return;
		}

		const abortController = new AbortController();
		this.commandAbortController = abortController;

		const upsertProgressBar = (bar: CommandProgressItem) => {
			const idx = this.commandProgressBars.findIndex((item) => item.id === bar.id);
			if (idx >= 0) {
				this.commandProgressBars[idx] = bar;
			} else {
				this.commandProgressBars.push(bar);
			}
		};

		const applyCommandEvent = (event: CommandStreamEvent) => {
			if (event.type === 'log') {
				this.commandLiveLogs.push(event.entry);
			} else if (event.type === 'progress_create' || event.type === 'progress_update') {
				upsertProgressBar(event.bar);
			} else if (event.type === 'progress_remove') {
				this.commandProgressBars = this.commandProgressBars.filter((item) => item.id !== event.id);
			} else if (event.type === 'done') {
				this.commandResult = event.result;
				this.commandLiveLogs = event.result.logs;
				if (event.result.progress) {
					this.commandProgressBars = event.result.progress;
				}
			} else if (event.type === 'error') {
				this.commandResult = event.result ?? {
					ok: false,
					durationMs: Date.now() - startedAt,
					logs: [...this.commandLiveLogs],
					progress: [...this.commandProgressBars],
					result: null,
					error: event.error
				};
			}
		};

		try {
			const res = await fetch('/api/execute/command', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ filename: script.filename, args: parsedArgs, stream: true }),
				signal: abortController.signal
			});

			const contentType = res.headers.get('content-type') || '';
			if (res.ok && res.body && contentType.includes('application/x-ndjson')) {
				await readNdjsonStream<CommandStreamEvent>(res.body, applyCommandEvent);
				if (!this.commandResult) {
					this.commandResult = {
						ok: false,
						durationMs: Date.now() - startedAt,
						logs: [...this.commandLiveLogs],
						progress: [...this.commandProgressBars],
						result: null,
						error: i18n.store_ws_err_cmd_stream_ended()
					};
				}
			} else {
				const payload = (await res.json().catch(() => ({}))) as Partial<CommandExecutionResult> & {
					error?: string;
				};
				if (typeof payload.ok === 'boolean') {
					const result = payload as CommandExecutionResult;
					this.commandResult = result;
					this.commandLiveLogs = result.logs ?? [];
					this.commandProgressBars = result.progress ?? [];
				} else {
					this.commandResult = {
						ok: false,
						durationMs: Date.now() - startedAt,
						logs: [...this.commandLiveLogs],
						progress: [...this.commandProgressBars],
						result: null,
						error: payload.error || i18n.store_ws_err_cmd_req_failed({ status: res.status })
					};
				}
			}
		} catch (err) {
			const aborted =
				abortController.signal.aborted ||
				(err instanceof DOMException && err.name === 'AbortError');
			const nowIso = new Date().toISOString();
			if (aborted) {
				this.commandProgressBars = this.commandProgressBars.map((bar) =>
					bar.status === 'running'
						? { ...bar, status: 'error', detail: bar.detail || 'Cancelled', updatedAt: nowIso }
						: bar
				);
			}
			const message = aborted
				? 'Command execution cancelled.'
				: err instanceof Error
					? err.message
					: 'Command execution failed.';
			this.commandResult = {
				ok: false,
				durationMs: Date.now() - startedAt,
				logs: [...this.commandLiveLogs],
				progress: [...this.commandProgressBars],
				result: null,
				error: message
			};
		} finally {
			if (this.commandAbortController === abortController) {
				this.commandAbortController = null;
			}
			this.commandRunning = false;
			void this.refreshActiveConnections();
		}
	}

	async persistSyncWorkspace(sw: SyncWorkspace): Promise<void> {
		await fetch('/api/sync', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(sw)
		});
	}

	async deleteSyncWorkspace(id: string): Promise<void> {
		this.data.syncWorkspaces = this.data.syncWorkspaces.filter((s) => s.id !== id);
		if (this.syncSel === id) {
			this.selectSyncWorkspace(this.data.syncWorkspaces[0]?.id || '');
		}
		await fetch('/api/sync', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
	}

	async deleteApi(apiId: string): Promise<void> {
		this.data.apis = this.data.apis.filter((a) => a.id !== apiId);
		this.data.credentials = this.data.credentials.filter((c) => c.api !== apiId);
		this.data.scenarios = this.data.scenarios.filter((s) => s.api !== apiId);
		if (this.activeApiId === apiId) {
			this.selectApi(this.data.apis[0]?.id || '');
		}
		await fetch(`/api/apis/${encodeURIComponent(apiId)}`, {
			method: 'DELETE'
		});
	}

	async jumpToSyncPath(rawPath: string): Promise<void> {
		await this.refreshSyncCompare(rawPath);
	}

	async refreshSyncCompare(jumpPath?: string): Promise<void> {
		const sw = this.activeSyncWorkspace;
		const hasConfiguredTarget = Boolean(
			sw?.targets.some((t) =>
				t.type === 'local' ? Boolean(t.workingDir.trim()) : Boolean(t.connectionId)
			)
		);
		if (!sw || sw.targets.length === 0 || !hasConfiguredTarget) {
			this.syncCompare = null;
			this.syncError = '';
			return;
		}
		this.normalizeSyncSelections();
		this.syncLoading = true;
		this.syncError = '';
		try {
			const res = await fetch('/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'compare',
					syncWorkspace: sw,
					masterTargetId: sw.masterTargetId,
					compareTargetId: this.syncCompareTargetId,
					currentDir: this.syncCurrentDir,
					selectedPath: this.syncSelectedPath || this.syncCurrentDir,
					...(jumpPath !== undefined ? { jumpPath } : {})
				})
			});
			const payload = (await res.json()) as SyncCompareResponse & { error?: string };
			if (!res.ok) {
				this.syncError = payload.error || i18n.store_ws_err_sync_inspect();
				return;
			}
			if (payload.error) {
				this.syncError = payload.error;
				if (jumpPath === undefined) {
					this.syncCompare = payload;
				}
				return;
			}
			if (jumpPath !== undefined) {
				if (payload.resolvedDir !== undefined) {
					this.syncCurrentDir = payload.resolvedDir;
				}
				if (payload.entryType === 'file' && payload.relativePath) {
					this.syncSelectedPath = payload.relativePath;
				} else {
					this.syncSelectedPath = payload.resolvedDir ?? '';
				}
			}
			if (
				this.syncCustomMaster &&
				(payload.entryType !== 'file' ||
					this.syncCustomMaster.relativePath !== payload.relativePath)
			) {
				this.syncCustomMaster = null;
			}
			this.syncCompare = payload;
			this.syncError = '';
		} catch (err) {
			this.syncError = err instanceof Error ? err.message : i18n.store_ws_err_ssh_connect();
		} finally {
			this.syncLoading = false;
			void this.refreshActiveConnections();
		}
	}

	recordSyncHistory(
		sw: SyncWorkspace,
		kind: 'sync' | 'revert',
		response: SyncPushResponse
	): void {
		const master = sw.targets.find((t) => t.id === (response.masterTargetId || sw.masterTargetId));
		const entry: SyncHistoryEntry = {
			id: `sh_${uid()}`,
			workspaceId: sw.id,
			kind,
			timestamp: new Date().toLocaleTimeString([], {
				hour: '2-digit',
				minute: '2-digit',
				second: '2-digit'
			}),
			masterLabel: master?.label || master?.workingDir || 'Master',
			relativePath: response.relativePath,
			selectedPaths: response.selectedPaths ?? (response.relativePath ? [response.relativePath] : []),
			ok: response.ok,
			durationMs: response.durationMs,
			results: response.results,
			fileSnapshots: response.fileSnapshots ?? []
		};
		this.syncHistory = [entry, ...this.syncHistory].slice(0, 10);
	}

	async pushSync(pathOverride?: string, targetIdsOverride?: string[]): Promise<void> {
		const sw = this.activeSyncWorkspace;
		if (!sw) return;
		this.syncPushing = true;
		this.syncProgressModalOpen = true;
		this.syncTotalFiles = 0;
		this.syncTotalTargets = 0;
		this.syncProgressFiles = [];
		this.syncProgressError = '';
		this.syncPushResult = null;

		const effectiveWorkspace: SyncWorkspace = targetIdsOverride
			? {
					...sw,
					targets: sw.targets.map((t) =>
						t.id === sw.masterTargetId
							? t
							: { ...t, enabled: targetIdsOverride.includes(t.id) }
					)
				}
			: sw;

		const useQueue = pathOverride === undefined && this.syncSelectedQueue.length > 0;
		const selectedPaths = useQueue
			? this.syncSelectedQueue.map((item) => item.path)
			: [pathOverride ?? (this.syncSelectedPath || this.syncCurrentDir)];
		const targetPath = selectedPaths[0] ?? '';

		const customMasterPayload =
			this.syncCustomMaster &&
			selectedPaths.some(
				(p) =>
					p === '' ||
					p === this.syncCustomMaster!.relativePath ||
					this.syncCustomMaster!.relativePath.startsWith(`${p}/`)
			)
				? this.syncCustomMaster
				: undefined;

		const applyStreamEvent = (ev: SyncStreamEvent) => {
			if (ev.type === 'start') {
				this.syncTotalTargets = ev.totalTargets;
			} else if (ev.type === 'discovered') {
				this.syncTotalFiles = ev.totalFiles;
			} else if (ev.type === 'file') {
				let entry = this.syncProgressFiles.find((f) => f.relativePath === ev.relativePath);
				if (!entry) {
					entry = {
						relativePath: ev.relativePath,
						bytes: ev.bytes,
						syncedTargets: [],
						failedTargets: []
					};
					this.syncProgressFiles.push(entry);
				}
				if (ev.status === 'synced') {
					if (!entry.syncedTargets.includes(ev.targetLabel)) {
						entry.syncedTargets.push(ev.targetLabel);
					}
				} else {
					entry.failedTargets.push({
						label: ev.targetLabel,
						error: ev.error || i18n.store_ws_err_write_failed()
					});
				}
			} else if (ev.type === 'done') {
				this.syncPushResult = ev.response;
			} else if (ev.type === 'error') {
				this.syncProgressError = ev.error;
			}
		};

		try {
			const res = await fetch('/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'sync',
					stream: true,
					syncWorkspace: effectiveWorkspace,
					masterTargetId: sw.masterTargetId,
					currentDir: this.syncCurrentDir,
					selectedPath: targetPath,
					selectedPaths,
					...(customMasterPayload ? { customMaster: customMasterPayload } : {})
				})
			});

			if (!res.ok) {
				const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
				this.syncProgressError = errPayload.error || 'Sync request failed.';
				return;
			}

			if (res.body) {
				const reader = res.body.getReader();
				const decoder = new TextDecoder();
				let buffer = '';

				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					let newlineIdx = buffer.indexOf('\n');
					while (newlineIdx >= 0) {
						const line = buffer.slice(0, newlineIdx).trim();
						buffer = buffer.slice(newlineIdx + 1);
						if (line) {
							try {
								applyStreamEvent(JSON.parse(line) as SyncStreamEvent);
							} catch {
								// ignore malformed chunk
							}
						}
						newlineIdx = buffer.indexOf('\n');
					}
				}
				const tail = buffer.trim();
				if (tail) {
					try {
						applyStreamEvent(JSON.parse(tail) as SyncStreamEvent);
					} catch {
						// ignore malformed tail
					}
				}
			} else {
				this.syncPushResult = (await res.json()) as SyncPushResponse;
			}

			if (this.syncPushResult) {
				this.recordSyncHistory(sw, 'sync', this.syncPushResult);
			}

			if (!this.syncProgressError) {
				await this.refreshSyncCompare();
			}
		} catch (err) {
			this.syncProgressError = err instanceof Error ? err.message : 'Sync failed.';
		} finally {
			this.syncPushing = false;
			void this.refreshActiveConnections();
		}
	}

	async revertSyncHistory(
		entry: SyncHistoryEntry,
		targetIds: string[]
	): Promise<{ ok: boolean; error?: string; response?: SyncPushResponse }> {
		const sw = this.data.syncWorkspaces.find((w) => w.id === entry.workspaceId) ?? this.activeSyncWorkspace;
		if (!sw || targetIds.length === 0) {
			return { ok: false, error: i18n.store_ws_err_revert_select_host() };
		}
		this.syncReverting = true;
		try {
			const res = await fetch('/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'revert',
					syncWorkspace: sw,
					targetIds,
					fileSnapshots: entry.fileSnapshots
				})
			});
			const payload = (await res.json()) as SyncPushResponse & { error?: string };
			if (!res.ok) {
				return { ok: false, error: payload.error || i18n.store_ws_err_revert_failed() };
			}
			this.recordSyncHistory(sw, 'revert', payload);
			await this.refreshSyncCompare();
			return { ok: payload.ok, response: payload };
		} catch (err) {
			return {
				ok: false,
				error: err instanceof Error ? err.message : i18n.store_ws_err_revert_failed()
			};
		} finally {
			this.syncReverting = false;
			void this.refreshActiveConnections();
		}
	}

	syncExplorerWorkspace(): void {
		const ws = this.activeExportWorkspace;
		this.dbExplorer.syncWorkspaceScope(
			ws?.id || '__default__',
			ws?.name ?? 'All Environments',
			ws?.connectionIds
		);
	}

	selectExportWorkspace(workspaceId: string): void {
		this.exportWorkspaceSel = workspaceId;
		this.exportBundle = [];
		this.exportPreviewPage = 1;
		const first = this.workspaceExportQueries[0];
		this.exportSel = first?.id || '';
		this.exportUsingScratch = !first;
		this.exportPreview = this.activeExportQuery?.cachedPreview ?? null;
		this.syncExplorerWorkspace();
	}

	openCreateDbWorkspaceModal(): void {
		this.dbWorkspaceModal = {
			open: true,
			mode: 'create',
			name: '',
			connectionIds: []
		};
	}

	openEditDbWorkspaceModal(id?: string): void {
		const target =
			(id ? this.data.exportWorkspaces.find((w) => w.id === id) : undefined) ??
			this.activeExportWorkspace;
		if (!target) return;
		const allIds = this.allDbWorkspaceConnectionIds;
		this.dbWorkspaceModal = {
			open: true,
			mode: 'edit',
			id: target.id,
			name: target.name,
			connectionIds:
				target.connectionIds !== undefined ? [...target.connectionIds] : [...allIds]
		};
	}

	saveDbWorkspaceModal(): void {
		const m = this.dbWorkspaceModal;
		if (!m || !m.name.trim()) return;
		const cleanName = m.name.trim();
		const knownIds = new Set(this.allDbWorkspaceConnectionIds);
		const validIds = Array.from(new Set(m.connectionIds)).filter(
			(cid) => knownIds.size === 0 || knownIds.has(cid)
		);

		if (m.mode === 'create') {
			const next: ExportWorkspace = {
				id: `ew_${uid()}`,
				name: cleanName,
				connectionIds: validIds
			};
			this.data.exportWorkspaces.push(next);
			this.selectExportWorkspace(next.id);
			void this.persistExportWorkspace(next);
			this.dbWorkspaceModal = null;
			this.dbExplorer.showToast(`Created workspace "${cleanName}"`, 'success');
		} else if (m.id) {
			const ws = this.data.exportWorkspaces.find((w) => w.id === m.id);
			if (ws) {
				ws.name = cleanName;
				ws.connectionIds = validIds;
				void this.persistExportWorkspace(ws);
			}
			this.syncExplorerWorkspace();
			this.dbWorkspaceModal = null;
			this.dbExplorer.showToast(`Updated workspace "${cleanName}"`, 'success');
		}
	}

	createExportWorkspace(): ExportWorkspace {
		const num = this.data.exportWorkspaces.length + 1;
		const next: ExportWorkspace = {
			id: `ew_${uid()}`,
			name: `Database Workspace ${num}`,
			connectionIds: []
		};
		this.data.exportWorkspaces.push(next);
		this.selectExportWorkspace(next.id);
		void this.persistExportWorkspace(next);
		return next;
	}

	async persistExportWorkspace(ew: ExportWorkspace): Promise<void> {
		await fetch('/api/export-workspaces', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(ew)
		});
	}

	async deleteExportWorkspace(id: string): Promise<void> {
		this.data.exportWorkspaces = this.data.exportWorkspaces.filter((w) => w.id !== id);
		this.data.exportQueries = this.data.exportQueries.filter((q) => q.workspaceId !== id);
		this.exportBundle = this.exportBundle.filter((b) =>
			this.data.exportQueries.some((q) => q.id === b.queryId)
		);
		if (this.exportWorkspaceSel === id) {
			this.exportWorkspaceSel = this.data.exportWorkspaces[0]?.id || '';
			const first = this.workspaceExportQueries[0];
			this.exportSel = first?.id || '';
			this.exportUsingScratch = !first;
			this.exportPreview = this.activeExportQuery?.cachedPreview ?? null;
		}
		if (this.dbWorkspaceModal?.id === id) {
			this.dbWorkspaceModal = null;
		}
		this.syncExplorerWorkspace();
		await fetch('/api/export-workspaces', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
	}

	selectExportQuery(id: string): void {
		this.exportUsingScratch = false;
		this.exportSel = id;
		this.exportPreviewPage = 1;
		this.exportPreview = this.activeExportQuery?.cachedPreview ?? null;
	}

	startScratchExportQuery(reset = false): void {
		if (reset) {
			const currentConn = this.activeExportQuery?.connectionId || this.dbConnections[0]?.id || '';
			this.scratchExportQuery = {
				id: 'scratch_query',
				workspaceId: this.activeExportWorkspace?.id || '',
				name: 'Quick Query',
				connectionId: currentConn,
				sql: '',
				params: [],
				columnWidths: [],
				sheetField: 'sheet',
				sheetName: 'Sheet1',
				format: this.scratchExportQuery.format || 'xlsx',
				timeoutMs: 30000,
				limit: 10000,
				defaultFilename: 'query_export'
			};
			delete this.exportParamValues['scratch_query'];
		} else if (!this.scratchExportQuery.connectionId) {
			this.scratchExportQuery.connectionId = this.dbConnections[0]?.id || '';
		}
		this.exportUsingScratch = true;
		this.exportPreviewPage = 1;
		this.exportPreview = this.scratchExportQuery.cachedPreview ?? null;
	}

	async saveScratchExportQuery(rawName: string): Promise<ExportQueryDefinition | null> {
		const source = this.activeExportQuery;
		if (!source) return null;
		const cleanName = rawName.trim() || `Query ${this.workspaceExportQueries.length + 1}`;
		const wsId =
			this.activeExportWorkspace?.id || this.data.exportWorkspaces[0]?.id || 'ew_ops';
		const cleanSlug =
			cleanName
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
				.replace(/^_+|_+$/g, '') || `query_${uid()}`;
		const newId = `exp_${uid()}`;
		const clone: ExportQueryDefinition = {
			...JSON.parse(JSON.stringify(source)),
			id: newId,
			workspaceId: wsId,
			name: cleanName,
			defaultFilename:
				source.id === 'scratch_query' && source.defaultFilename === 'query_export'
					? cleanSlug
					: source.defaultFilename || cleanSlug
		};
		delete clone.cachedPreview;
		if (this.exportParamValues[source.id]) {
			this.exportParamValues[newId] = { ...this.exportParamValues[source.id] };
		}
		if (source.cachedPreview) {
			clone.cachedPreview = {
				...source.cachedPreview,
				queryId: newId,
				title: cleanName
			};
		}
		this.data.exportQueries.push(clone);
		this.exportUsingScratch = false;
		this.exportSel = clone.id;
		this.exportPreview = clone.cachedPreview ?? this.exportPreview;
		await this.persistExportQuery(clone);
		return clone;
	}

	openExportSettings(options?: { promptZipExport?: boolean }): void {
		this.exportSettingsPromptExport = Boolean(options?.promptZipExport);
		this.exportSettingsModalOpen = true;
	}

	closeExportSettings(): void {
		this.exportSettingsModalOpen = false;
		this.exportSettingsPromptExport = false;
	}

	loadExportSheetTipPreference(): void {
		this.exportSheetTipDismissed = Boolean(this.persistedUiState.exportSheetTipDismissed);
	}

	dismissExportSheetTip(): void {
		this.exportSheetTipDismissed = true;
		this.persistedUiState = {
			...this.persistedUiState,
			exportSheetTipDismissed: true
		};
		this.patchUiState({ exportSheetTipDismissed: true }, 0);
	}

	createExportQuery(): ExportQueryDefinition {
		const wsId =
			this.activeExportWorkspace?.id || this.data.exportWorkspaces[0]?.id || 'ew_ops';
		const num = this.workspaceExportQueries.length + 1;
		const next: ExportQueryDefinition = {
			id: `exp_${uid()}`,
			workspaceId: wsId,
			name: `Query ${num}`,
			connectionId: this.dbConnections[0]?.id || '',
			sql: 'SELECT\n  id,\n  created_at,\n  description,\n  total_amount\nFROM records\nWHERE created_at >= :since_date\nORDER BY created_at DESC',
			params: [
				{
					name: 'since_date',
					label: 'Since date',
					type: 'date',
					defaultValue: '2026-11-01'
				}
			],
			columnWidths: [
				{ column: 'id', width: 12, wrap: false },
				{ column: 'created_at', width: 14, wrap: false },
				{ column: 'description', width: 40, wrap: true },
				{ column: 'total_amount', width: 16, wrap: false }
			],
			sheetField: 'sheet',
			sheetName: `Sheet${num}`,
			format: 'xlsx',
			timeoutMs: 30000,
			limit: 10000,
			defaultFilename: `export_query_${num}`
		};
		this.data.exportQueries.push(next);
		this.exportUsingScratch = false;
		this.exportSel = next.id;
		this.exportPreview = null;
		this.exportPreviewPage = 1;
		void this.persistExportQuery(next);
		return next;
	}

	async persistExportQuery(q: ExportQueryDefinition): Promise<void> {
		if (this.isScratchExportQuery(q)) return;
		const { cachedPreview: _omit, ...toSave } = q;
		await fetch('/api/exports', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(toSave)
		});
	}

	async duplicateExportQuery(id: string): Promise<void> {
		const res = await fetch('/api/exports', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'duplicate', queryId: id })
		});
		if (!res.ok) return;
		const payload = (await res.json()) as { exportQuery?: ExportQueryDefinition };
		if (payload.exportQuery) {
			this.data.exportQueries.push(payload.exportQuery);
			this.selectExportQuery(payload.exportQuery.id);
		}
	}

	async deleteExportQuery(id: string): Promise<void> {
		if (id === 'scratch_query') {
			this.startScratchExportQuery(true);
			return;
		}
		this.data.exportQueries = this.data.exportQueries.filter((q) => q.id !== id);
		this.exportBundle = this.exportBundle.filter((b) => b.queryId !== id);
		if (this.exportSel === id) {
			const first = this.workspaceExportQueries[0];
			this.exportSel = first?.id || '';
			this.exportUsingScratch = !first;
			this.exportPreview = this.activeExportQuery?.cachedPreview ?? null;
		}
		await fetch('/api/exports', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
	}

	isExportQueued(queryId: string): boolean {
		return this.exportBundle.some((b) => b.queryId === queryId);
	}

	toggleExportBundleItem(q: { id: string; name: string; sheetName?: string }): void {
		const idx = this.exportBundle.findIndex((b) => b.queryId === q.id);
		if (idx >= 0) {
			this.exportBundle.splice(idx, 1);
		} else {
			this.exportBundle.push({
				queryId: q.id,
				sheetName: q.sheetName || q.name || 'Sheet'
			});
		}
	}

	updateExportBundleSheetName(queryId: string, sheetName: string): void {
		const item = this.exportBundle.find((b) => b.queryId === queryId);
		if (item) {
			item.sheetName = sheetName;
		}
	}

	clearExportBundle(): void {
		this.exportBundle = [];
	}

	getExportParamValue(q: ExportQueryDefinition, paramName: string): string {
		const current = this.exportParamValues[q.id]?.[paramName];
		if (current !== undefined) return current;
		const def = q.params.find((p) => p.name === paramName);
		return def?.defaultValue ?? '';
	}

	setExportParamValue(queryId: string, paramName: string, value: string): void {
		if (!this.exportParamValues[queryId]) {
			this.exportParamValues[queryId] = {};
		}
		this.exportParamValues[queryId][paramName] = value;
	}

	collectParamMapForQuery(q: ExportQueryDefinition): Record<string, string> {
		const out: Record<string, string> = {};
		for (const p of q.params) {
			out[p.name] = this.getExportParamValue(q, p.name);
		}
		return out;
	}

	setExportPreviewPage(page: number): void {
		this.exportPreviewPage = Math.max(1, page);
		if (this.exportPreview && !this.exportPreview.isCached) {
			void this.runExportPreview();
		}
	}

	setExportPreviewPageSize(pageSize: number): void {
		this.exportPreviewPageSize = Math.max(1, pageSize);
		this.exportPreviewPage = 1;
		this.exportPreviewPaginate = true;
		if (this.exportPreview && !this.exportPreview.isCached) {
			void this.runExportPreview();
		}
	}

	setExportPreviewPaginate(paginate: boolean): void {
		this.exportPreviewPaginate = paginate;
		this.exportPreviewPage = 1;
		if (this.exportPreview && !this.exportPreview.isCached) {
			void this.runExportPreview();
		}
	}

	async runExportPreview(): Promise<void> {
		const q = this.activeExportQuery;
		if (!q) {
			this.exportPreview = null;
			return;
		}
		this.exportPreviewLoading = true;
		try {
			const { cachedPreview: _omit, ...cleanQuery } = q;
			const res = await fetch('/api/exports', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'preview',
					exportQuery: cleanQuery,
					connectionId: q.connectionId,
					paramValues: this.collectParamMapForQuery(q),
					paginate: this.exportPreviewPaginate,
					page: this.exportPreviewPage,
					pageSize: this.exportPreviewPageSize
				})
			});
			const payload = (await res.json().catch(() => ({}))) as ExportPreviewResponse & {
				cachedPreview?: ExportPreviewResponse;
				error?: string;
			};
			if (res.ok && payload && Array.isArray(payload.sheets)) {
				const { cachedPreview, ...preview } = payload;
				this.exportPreview = preview;
				if (preview.ok) {
					this.exportPreviewPage = preview.page;
					if (cachedPreview) {
						q.cachedPreview = cachedPreview;
					}
				}
			} else {
				this.exportPreview = {
					ok: false,
					queryId: q.id,
					title: q.name || 'Untitled Query',
					connectionName: '',
					generatedSql: payload.generatedSql || q.sql,
					paginate: this.exportPreviewPaginate,
					page: this.exportPreviewPage,
					pageSize: this.exportPreviewPageSize,
					totalPages: 1,
					totalMatchingRows: 0,
					durationMs: 0,
					hasSheetColumn: false,
					sheetField: q.sheetField?.trim() || 'sheet',
					sheets: [],
					error: payload.error || i18n.store_ws_err_preview_query()
				};
			}
		} catch (err) {
			this.exportPreview = {
				ok: false,
				queryId: q.id,
				title: q.name || 'Untitled Query',
				connectionName: '',
				generatedSql: q.sql,
				paginate: this.exportPreviewPaginate,
				page: this.exportPreviewPage,
				pageSize: this.exportPreviewPageSize,
				totalPages: 1,
				totalMatchingRows: 0,
				durationMs: 0,
				hasSheetColumn: false,
				sheetField: q.sheetField?.trim() || 'sheet',
				sheets: [],
				error: err instanceof Error ? err.message : i18n.store_ws_err_preview_query()
			};
		} finally {
			this.exportPreviewLoading = false;
			void this.refreshActiveConnections();
		}
	}

	private isTauriDesktop(): boolean {
		return (
			typeof window !== 'undefined' &&
			('__TAURI__' in window || '__TAURI_INTERNALS__' in window)
		);
	}

	private async saveFileInTauri(payload: {
		filename: string;
		content?: string;
		base64?: string;
		exportDownloadId?: string;
	}): Promise<void> {
		try {
			const res = await fetch('/api/workspace/save-file', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
			const data = (await res.json().catch(() => ({}))) as {
				saved?: boolean;
				cancelled?: boolean;
				path?: string;
				error?: string;
			};
			if (!res.ok || (!data.saved && !data.cancelled && data.error)) {
				this.exportProgressError =
					data.error || i18n.store_ws_err_save_file_http({ status: res.status });
			}
		} catch (err) {
			this.exportProgressError =
				err instanceof Error ? err.message : i18n.store_ws_err_save_file();
		}
	}

	triggerTextDownload(filename: string, content: string, mimeType: string): void {
		if (typeof document === 'undefined') return;
		if (this.isTauriDesktop()) {
			void this.saveFileInTauri({ filename, content });
			return;
		}
		const blob = new Blob([content], { type: mimeType });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	triggerDownloadUrl(filename: string, url: string): void {
		if (typeof document === 'undefined') return;
		if (this.isTauriDesktop()) {
			try {
				const parsed = new URL(url, window.location.origin);
				const downloadId =
					parsed.pathname === '/api/exports' ? parsed.searchParams.get('download') : null;
				if (downloadId) {
					void this.saveFileInTauri({ filename, exportDownloadId: downloadId });
					return;
				}
			} catch {
				// Fall through to fetch + base64
			}
			void (async () => {
				try {
					const res = await fetch(url);
					if (!res.ok) {
						this.exportProgressError = i18n.store_ws_err_fetch_download_http({ status: res.status });
						return;
					}
					const buf = new Uint8Array(await res.arrayBuffer());
					let binary = '';
					const chunkSize = 0x8000;
					for (let i = 0; i < buf.length; i += chunkSize) {
						binary += String.fromCharCode(...buf.subarray(i, i + chunkSize));
					}
					await this.saveFileInTauri({ filename, base64: btoa(binary) });
				} catch (err) {
					this.exportProgressError =
						err instanceof Error ? err.message : i18n.store_ws_err_save_download();
				}
			})();
			return;
		}
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
	}

	private async streamExportPayload(payload: {
		queries: ExportQueryDefinition[];
		bundle: ExportBundleSelection[];
		paramValuesByQuery: Record<string, Record<string, string>>;
		connectionId?: string;
		format: ExportFormat;
		timeoutMs: number;
		limit: number;
		filename: string;
	}): Promise<void> {
		this.exportRunning = true;
		this.exportProgressModalOpen = true;
		this.exportProgressPercent = 5;
		this.exportProgressLabel = 'Initializing export…';
		this.exportProgressError = '';
		this.exportProgressQueries = [];
		this.exportRunResult = null;
		this.exportCopiedJsonNotice = false;

		const applyEvent = async (ev: ExportStreamEvent) => {
			if (ev.type === 'stage') {
				this.exportProgressLabel = ev.label;
				this.exportProgressPercent = ev.percent;
			} else if (ev.type === 'query-progress') {
				this.exportProgressPercent = ev.percent;
				const idx = this.exportProgressQueries.findIndex((x) => x.queryId === ev.queryId);
				const item = {
					queryId: ev.queryId,
					queryName: ev.queryName,
					sheetName: ev.sheetName,
					rowsFetched: ev.rowsFetched
				};
				if (idx >= 0) {
					this.exportProgressQueries[idx] = item;
				} else {
					this.exportProgressQueries.push(item);
				}
			} else if (ev.type === 'done') {
				this.exportProgressPercent = 100;
				this.exportProgressLabel = ev.result.message;
				this.exportRunResult = ev.result;
				if ((ev.result.format === 'xlsx' || ev.result.format === 'zip') && ev.result.downloadUrl) {
					this.triggerDownloadUrl(ev.result.filename, ev.result.downloadUrl);
				} else if (ev.result.format === 'json' && ev.result.jsonContent !== undefined) {
					this.triggerTextDownload(
						ev.result.filename,
						ev.result.jsonContent,
						'application/json;charset=utf-8'
					);
				} else if (ev.result.format === 'csv' && ev.result.csvContent !== undefined) {
					this.triggerTextDownload(
						ev.result.filename,
						ev.result.csvContent,
						'text/csv;charset=utf-8'
					);
				}
			} else if (ev.type === 'error') {
				this.exportProgressError = ev.error;
			}
		};

		try {
			const res = await fetch('/api/exports', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'export',
					stream: true,
					...payload
				})
			});

			if (!res.ok) {
				const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
				this.exportProgressError = errPayload.error || 'Export request failed.';
				return;
			}

			if (res.body) {
				const reader = res.body.getReader();
				const decoder = new TextDecoder();
				let buffer = '';
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					let newlineIdx = buffer.indexOf('\n');
					while (newlineIdx >= 0) {
						const line = buffer.slice(0, newlineIdx).trim();
						buffer = buffer.slice(newlineIdx + 1);
						if (line) {
							try {
								await applyEvent(JSON.parse(line) as ExportStreamEvent);
							} catch {
								// ignore malformed chunk
							}
						}
						newlineIdx = buffer.indexOf('\n');
					}
				}
				const tail = buffer.trim();
				if (tail) {
					try {
						await applyEvent(JSON.parse(tail) as ExportStreamEvent);
					} catch {
						// ignore malformed tail
					}
				}
			}
		} catch (err) {
			this.exportProgressError = err instanceof Error ? err.message : 'Export failed.';
		} finally {
			this.exportRunning = false;
			void this.refreshActiveConnections();
		}
	}

	async runExplorerTabExport(
		tabId: string,
		formatOverride?: ExportFormat,
		sqlOverride?: string,
		opts?: { includeAllColumns?: boolean }
	): Promise<void> {
		const built = this.dbExplorer.buildExportQueryForTab(tabId, sqlOverride, opts);
		if (!built) return;
		const { query, paramValues } = built;
		const effectiveFormat: ExportFormat = formatOverride ?? query.format ?? 'xlsx';
		await this.streamExportPayload({
			queries: [query],
			bundle: [{ queryId: query.id, sheetName: query.sheetName || query.name || 'Sheet1' }],
			paramValuesByQuery: { [query.id]: paramValues },
			connectionId: query.connectionId,
			format: effectiveFormat,
			timeoutMs: query.timeoutMs || 30000,
			limit: query.limit ?? 10000,
			filename: query.defaultFilename || query.name || 'query_export'
		});
	}

	async runExplorerBundleExport(): Promise<void> {
		if (this.exportBundle.length === 0) return;
		const queries: ExportQueryDefinition[] = [];
		const paramValuesByQuery: Record<string, Record<string, string>> = {};

		for (const item of this.exportBundle) {
			const sq = this.dbExplorer.savedQueries.find((q) => q.id === item.queryId);
			if (!sq) continue;
			const openTab = this.dbExplorer.tabs.find(
				(t) => t.kind === 'console' && t.consoleSavedQueryId === sq.id
			);
			const params = openTab?.consoleParams ?? sq.params ?? [];
			const paramMap: Record<string, string> = {};
			for (const p of params) {
				paramMap[p.name] = openTab?.consoleParamValues?.[p.name] ?? p.defaultValue ?? '';
			}
			const cfg = openTab?.exportConfig;
			queries.push({
				id: sq.id,
				workspaceId: sq.workspaceId,
				name: sq.name,
				connectionId: openTab?.connectionId || sq.connectionId,
				database: openTab?.database || sq.database || undefined,
				sql: openTab?.sql ?? sq.sql,
				params,
				columnWidths: cfg?.columnWidths ?? sq.columnWidths ?? [],
				sheetField: cfg?.sheetField ?? sq.sheetField ?? 'sheet',
				sheetName: item.sheetName || cfg?.sheetName || sq.sheetName || sq.name,
				format: 'xlsx',
				timeoutMs: cfg?.timeoutMs ?? sq.timeoutMs ?? 30000,
				limit: cfg?.limit ?? sq.limit ?? 10000,
				defaultFilename: cfg?.defaultFilename ?? sq.defaultFilename ?? sq.name,
				...(cfg?.zipConfig ?? sq.zipConfig ? { zipConfig: cfg?.zipConfig ?? sq.zipConfig } : {})
			});
			paramValuesByQuery[sq.id] = paramMap;
		}

		if (queries.length === 0) return;
		const wsName = this.activeExportWorkspace?.name || 'workbook';
		const filename =
			wsName
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
				.replace(/^_+|_+$/g, '') || 'workbook';

		await this.streamExportPayload({
			queries,
			bundle: this.exportBundle,
			paramValuesByQuery,
			connectionId: queries[0].connectionId,
			format: 'xlsx',
			timeoutMs: Math.max(...queries.map((q) => q.timeoutMs || 30000)),
			limit: queries[0].limit ?? 10000,
			filename
		});
	}

	async runSqlExport(formatOverride?: ExportFormat): Promise<void> {
		const q = this.activeExportQuery;
		if (!q) return;

		const isMultiBundle = this.exportBundle.length > 1;
		const effectiveFormat: ExportFormat = isMultiBundle
			? 'xlsx'
			: formatOverride ?? q.format ?? 'xlsx';

		const bundle: ExportBundleSelection[] =
			this.exportBundle.length > 0
				? this.exportBundle
				: [{ queryId: q.id, sheetName: q.sheetName || q.name || 'Sheet1' }];

		const paramValuesByQuery: Record<string, Record<string, string>> = {};
		const cleanQueries: ExportQueryDefinition[] = [];
		const { cachedPreview: _scratchOmit, ...cleanScratch } = this.scratchExportQuery;
		cleanQueries.push(cleanScratch);
		for (const existingQ of this.data.exportQueries) {
			const { cachedPreview: _omit, ...cleanQ } = existingQ;
			cleanQueries.push(cleanQ);
		}
		for (const item of bundle) {
			const targetQ =
				item.queryId === this.scratchExportQuery.id
					? this.scratchExportQuery
					: this.data.exportQueries.find((x) => x.id === item.queryId);
			if (targetQ) {
				paramValuesByQuery[targetQ.id] = this.collectParamMapForQuery(targetQ);
			}
		}

		await this.streamExportPayload({
			queries: cleanQueries,
			bundle,
			paramValuesByQuery,
			connectionId: q.connectionId,
			format: effectiveFormat,
			timeoutMs: q.timeoutMs,
			limit: q.limit,
			filename: q.defaultFilename || q.name
		});
	}

	openApiImport(kind: 'openapi' | 'wsdl' = 'openapi'): void {
		this.importKind = kind;
		this.modal = 'api-import';
	}

	async importOpenApi(input: {
		specUrl?: string;
		rawSpec?: string;
		apiName?: string;
		sshConnectionId?: string;
		basicUser?: string;
		basicPass?: string;
	}): Promise<void> {
		const res = await fetch('/api/apis/import-openapi', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		});
		const data = (await res.json()) as {
			api?: ApiDefinition;
			credentials?: CredentialDefinition[];
			error?: string;
		};
		if (!res.ok || !data.api) {
			throw new Error(data.error || i18n.store_ws_err_import_openapi());
		}
		this.data.apis.push(data.api);
		if (data.credentials?.length) {
			this.data.credentials.push(...data.credentials);
		}
		this.mode = 'api';
		this.tab = 'explorer';
		this.selectApi(data.api.id);
		this.modal = null;
	}

	async importWsdl(input: {
		wsdlUrl?: string;
		rawWsdl?: string;
		apiName?: string;
		sshConnectionId?: string;
		basicUser?: string;
		basicPass?: string;
	}): Promise<void> {
		const res = await fetch('/api/apis/import-wsdl', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		});
		const data = (await res.json()) as {
			api?: ApiDefinition;
			credentials?: CredentialDefinition[];
			error?: string;
		};
		if (!res.ok || !data.api) {
			throw new Error(data.error || i18n.store_ws_err_import_wsdl());
		}
		this.data.apis.push(data.api);
		if (data.credentials?.length) {
			this.data.credentials.push(...data.credentials);
		}
		this.mode = 'api';
		this.tab = 'explorer';
		this.selectApi(data.api.id);
		this.modal = null;
	}

	// ---- Database Migration ----

	async loadMigrationMetadata(side: 'source' | 'target', refresh: boolean = false): Promise<void> {
		const connId = side === 'source' ? this.migSourceConnId : this.migTargetConnId;
		this.migError = '';
		this.migApplyResult = null;
		this.migDataResult = null;

		if (!refresh) {
			this.migComparison = null;
			this.migDataPreview = null;
			if (side === 'source') {
				this.migSourceDb = '';
				this.migSourceTable = '';
				this.migSourceDatabases = [];
				this.migSourceTables = [];
				this.migDataColumns = [];
				this.migKeyColumns = [];
				this.migUpdateOnConflictCols = [];
			} else {
				this.migTargetDb = '';
				this.migTargetTable = '';
				this.migTargetDatabases = [];
				this.migTargetTables = [];
			}
		}

		if (!connId) return;

		try {
			const dbRes = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'databases', connectionId: connId, refresh })
			});
			const dbPayload = (await dbRes.json()) as { databases?: string[]; error?: string };
			if (!dbRes.ok) {
				throw new Error(dbPayload.error || i18n.store_ws_err_load_dbs());
			}
			const dbs = dbPayload.databases ?? [];
			if (side === 'source') {
				this.migSourceDatabases = dbs;
				if (refresh && this.migSourceDb && !dbs.includes(this.migSourceDb)) {
					this.migSourceDb = '';
					this.migSourceTable = '';
					this.migSourceTables = [];
				}
			} else {
				this.migTargetDatabases = dbs;
				if (refresh && this.migTargetDb && !dbs.includes(this.migTargetDb)) {
					this.migTargetDb = '';
					this.migTargetTable = '';
					this.migTargetTables = [];
				}
			}

			const activeDb = side === 'source' ? this.migSourceDb : this.migTargetDb;
			if (refresh && activeDb) {
				await this.loadMigrationTables(side, true);
			}
		} catch (err) {
			this.migError = err instanceof Error ? err.message : i18n.store_ws_err_load_catalog();
		}
	}

	async loadMigrationTables(side: 'source' | 'target', refresh: boolean = false): Promise<void> {
		const connId = side === 'source' ? this.migSourceConnId : this.migTargetConnId;
		const database = side === 'source' ? this.migSourceDb : this.migTargetDb;

		if (!refresh) {
			this.migComparison = null;
			this.migApplyResult = null;
			this.migDataPreview = null;
			this.migDataResult = null;
			if (side === 'source') {
				this.migSourceTable = '';
				this.migSourceTables = [];
				this.migDataColumns = [];
				this.migKeyColumns = [];
				this.migUpdateOnConflictCols = [];
			} else {
				this.migTargetTable = '';
				this.migTargetTables = [];
			}
		}

		if (!connId || !database) return;

		this.migError = '';
		try {
			const res = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'tables', connectionId: connId, database, refresh })
			});
			const payload = (await res.json()) as {
				tables?: DbMigrationTableSummary[];
				error?: string;
			};
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_load_tables());
			}
			const tables = payload.tables ?? [];
			if (side === 'source') {
				this.migSourceTables = tables;
				if (this.migSourceTable && !tables.some((t) => t.name === this.migSourceTable)) {
					this.migSourceTable = '';
				}
			} else {
				this.migTargetTables = tables;
				if (this.migTargetTable && !tables.some((t) => t.name === this.migTargetTable)) {
					this.migTargetTable = '';
				}
			}
		} catch (err) {
			this.migError = err instanceof Error ? err.message : i18n.store_ws_err_load_tables();
		}
	}

	swapMigrationSides(): void {
		[this.migSourceConnId, this.migTargetConnId] = [this.migTargetConnId, this.migSourceConnId];
		[this.migSourceDb, this.migTargetDb] = [this.migTargetDb, this.migSourceDb];
		[this.migSourceTable, this.migTargetTable] = [this.migTargetTable, this.migSourceTable];
		[this.migSourceDatabases, this.migTargetDatabases] = [this.migTargetDatabases, this.migSourceDatabases];
		[this.migSourceTables, this.migTargetTables] = [this.migTargetTables, this.migSourceTables];
		this.migComparison = null;
		this.migApplyResult = null;
		this.migDataPreview = null;
		this.migDataResult = null;
		if (this.migSourceConnId && this.migTargetConnId && this.migSourceTable && this.migTargetTable) {
			void this.compareMigrationSchemas();
		}
	}

	async compareMigrationSchemas(refresh: boolean = false): Promise<void> {
		if (!this.migSourceConnId || !this.migTargetConnId || !this.migSourceTable || !this.migTargetTable) {
			return;
		}
		this.migComparing = true;
		this.migError = '';
		this.migApplyResult = null;
		try {
			const res = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'compare',
					sourceConnectionId: this.migSourceConnId,
					sourceDatabase: this.migSourceDb,
					sourceTable: this.migSourceTable,
					targetConnectionId: this.migTargetConnId,
					targetDatabase: this.migTargetDb,
					targetTable: this.migTargetTable,
					refresh
				})
			});
			const payload = (await res.json()) as DbSchemaComparisonResult & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_schema_compare());
			}
			this.migComparison = payload;
			const cols = payload.sourceTable.columns.map((c) => c.name);
			if (cols.length > 0) {
				this.migDataColumns = cols.slice(0, 7);
				const pkCols = payload.sourceTable.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
				this.migKeyColumns = pkCols.length > 0 ? pkCols : [cols[0]];
				this.migUpdateOnConflictCols = cols.filter((c) => !this.migKeyColumns.includes(c)).slice(0, 5);
			} else {
				this.migDataColumns = [];
				this.migKeyColumns = [];
				this.migUpdateOnConflictCols = [];
			}
		} catch (err) {
			this.migError = err instanceof Error ? err.message : 'Schema comparison failed.';
		} finally {
			this.migComparing = false;
		}
	}

	async refreshMigrationSqlScript(): Promise<void> {
		if (!this.migComparison) return;
		const selectedDiffIds = this.migComparison.diffs
			.filter((d) => d.selected && d.kind !== 'matched')
			.map((d) => d.id);
		try {
			const res = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'script',
					sourceConnectionId: this.migSourceConnId,
					sourceDatabase: this.migSourceDb,
					sourceTable: this.migSourceTable,
					targetConnectionId: this.migTargetConnId,
					targetDatabase: this.migTargetDb,
					targetTable: this.migTargetTable,
					selectedDiffIds
				})
			});
			const payload = (await res.json()) as { sqlScript?: string };
			if (res.ok && payload.sqlScript !== undefined && this.migComparison) {
				this.migComparison = { ...this.migComparison, sqlScript: payload.sqlScript };
			}
		} catch {
			// keep existing preview
		}
	}

	toggleMigrationDiff(id: string): void {
		if (!this.migComparison) return;
		this.migComparison = {
			...this.migComparison,
			diffs: this.migComparison.diffs.map((d) =>
				d.id === id ? { ...d, selected: !d.selected } : d
			)
		};
		void this.refreshMigrationSqlScript();
	}

	setAllMigrationDiffs(selected: boolean): void {
		if (!this.migComparison) return;
		this.migComparison = {
			...this.migComparison,
			diffs: this.migComparison.diffs.map((d) =>
				d.kind === 'matched' ? d : { ...d, selected: selected && !d.destructive }
			)
		};
		void this.refreshMigrationSqlScript();
	}

	async applyMigrationSchema(): Promise<void> {
		if (!this.migComparison) return;
		const selectedDiffIds = this.migComparison.diffs
			.filter((d) => d.selected && d.kind !== 'matched')
			.map((d) => d.id);
		if (selectedDiffIds.length === 0) {
			this.migError = 'Select at least one schema change before applying.';
			return;
		}
		this.migApplyingSchema = true;
		this.migError = '';
		try {
			const res = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'apply-schema',
					sourceConnectionId: this.migSourceConnId,
					sourceDatabase: this.migSourceDb,
					sourceTable: this.migSourceTable,
					targetConnectionId: this.migTargetConnId,
					targetDatabase: this.migTargetDb,
					targetTable: this.migTargetTable,
					selectedDiffIds
				})
			});
			const payload = (await res.json()) as DbSchemaApplyResult & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_apply_mig());
			}
			this.migApplyResult = payload;
			if (payload.ok) {
				await this.compareMigrationSchemas(true);
			}
		} catch (err) {
			this.migError = err instanceof Error ? err.message : i18n.store_ws_err_apply_mig();
		} finally {
			this.migApplyingSchema = false;
		}
	}

	async previewMigrationData(): Promise<void> {
		if (!this.migSourceConnId || !this.migSourceTable) return;
		this.migDataPreviewLoading = true;
		this.migError = '';
		try {
			const res = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'preview-data',
					sourceConnectionId: this.migSourceConnId,
					sourceDatabase: this.migSourceDb,
					sourceTable: this.migSourceTable,
					selectedColumns: this.migDataColumns,
					whereClause: this.migWhereClause
				})
			});
			const payload = (await res.json()) as DbDataMigrationPreview & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_preview_records());
			}
			this.migDataPreview = payload;
		} catch (err) {
			this.migError = err instanceof Error ? err.message : i18n.store_ws_err_preview_records();
		} finally {
			this.migDataPreviewLoading = false;
		}
	}

	async runDataMigration(): Promise<void> {
		if (!this.migSourceConnId || !this.migTargetConnId || !this.migSourceTable || !this.migTargetTable) {
			this.migError = 'Select source and target connections, databases, and tables first.';
			return;
		}
		this.migDataRunning = true;
		this.migError = '';
		this.migDataResult = null;
		const targetConn = this.dbConnections.find((c) => c.id === this.migTargetConnId);
		const isMysqlUpsert = targetConn?.engine === 'mysql' && this.migDataMode === 'upsert';
		try {
			const res = await fetch('/api/db/migration', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'run-data',
					sourceConnectionId: this.migSourceConnId,
					sourceDatabase: this.migSourceDb,
					sourceTable: this.migSourceTable,
					targetConnectionId: this.migTargetConnId,
					targetDatabase: this.migTargetDb,
					targetTable: this.migTargetTable,
					selectedColumns: this.migDataColumns,
					whereClause: this.migWhereClause,
					mode: this.migDataMode,
					keyColumns: isMysqlUpsert ? [] : this.migKeyColumns,
					updateColumns: this.migDataMode === 'upsert' ? this.migUpdateOnConflictCols : [],
					batchSize: this.migBatchSize,
					truncateTargetBeforeInsert: this.migTruncateTarget
				})
			});
			const payload = (await res.json()) as DbDataMigrationResult & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_data_mig());
			}
			this.migDataResult = payload;
		} catch (err) {
			this.migError = err instanceof Error ? err.message : 'Data migration failed.';
		} finally {
			this.migDataRunning = false;
		}
	}

	// ---- Database Data Importer (Phase 1 Stub API calls) ----

	private guessTargetTableForDataset(dsName: string, _totalDatasets: number): string {
		if (!this.activeImporterPreset || !this.impConnId || this.impTables.length === 0) {
			return '';
		}
		const lower = dsName.toLowerCase();
		const findTable = (needle: string): string | undefined =>
			this.impTables.find((t) => t.toLowerCase().includes(needle));
		if (lower.includes('order_item') || lower.includes('line_item')) {
			return findTable('order_item') || '';
		}
		if (lower.includes('customer')) {
			return findTable('customer') || '';
		}
		if (lower.includes('invoice')) {
			return findTable('invoice') || '';
		}
		if (lower.includes('staging') || lower.includes('event')) {
			return findTable('staging') || '';
		}
		if (lower.includes('order')) {
			return findTable('order') || '';
		}
		return '';
	}

	private buildMappingsForDataset(
		columns: ImporterDetectedField[],
		targetTable: string,
		savedMappings?: ImporterColumnMapping[]
	): ImporterColumnMapping[] {
		const targetCols = targetTable
			? (this.impColumnsByTable[targetTable] ??
				(targetTable === this.impTable ? this.impTargetColumns : []))
			: [];
		return columns.map((col, idx) => {
			const saved = savedMappings?.find(
				(m) => m.sourceField.toLowerCase() === col.name.toLowerCase()
			);
			if (saved) {
				return {
					...saved,
					id: `map_${idx}_${col.name}`,
					sourceField: col.name,
					sourceType: col.inferredType
				};
			}
			const exactTarget =
				targetCols.find((tc) => tc.name.toLowerCase() === col.name.toLowerCase()) ??
				targetCols.find(
					(tc) =>
						tc.name.toLowerCase().replace(/_/g, '') ===
						col.name.toLowerCase().replace(/[^a-z0-9]/g, '')
				);
			return {
				id: `map_${idx}_${col.name}`,
				sourceField: col.name,
				sourceType: col.inferredType,
				targetColumn: exactTarget?.name || '',
				outputName: exactTarget?.name || col.name,
				ignore: !exactTarget,
				transform: 'none',
				required: exactTarget ? !exactTarget.nullable : false
			};
		});
	}

	private getPresetDatasetConfigs(preset: ImporterPreset): ImporterDatasetPresetConfig[] {
		if (preset.datasets && preset.datasets.length > 0) {
			return preset.datasets;
		}
		return [
			{
				datasetName: '',
				include: true,
				targetTable: preset.targetTable,
				mappings: preset.mappings
			}
		];
	}

	private matchPresetDatasetConfig(
		datasetName: string,
		totalUploaded: number,
		presetConfigs: ImporterDatasetPresetConfig[]
	): ImporterDatasetPresetConfig | undefined {
		const exact = presetConfigs.find(
			(p) => p.datasetName && p.datasetName.toLowerCase() === datasetName.toLowerCase()
		);
		if (exact) return exact;
		if (totalUploaded === 1 && presetConfigs.length === 1) {
			return presetConfigs[0];
		}
		return undefined;
	}

	private applyPresetAndBuildPlans(): void {
		if (!this.impInspect) {
			this.impDatasetPlans = [];
			this.impMismatches = [];
			return;
		}
		const datasets = this.impInspect.datasets;
		const preset = this.activeImporterPreset;
		const presetConfigs = preset ? this.getPresetDatasetConfigs(preset) : [];

		this.impDatasetPlans = datasets.map((ds) => {
			if (preset) {
				const matched = this.matchPresetDatasetConfig(ds.name, datasets.length, presetConfigs);
				if (matched) {
					const table = matched.targetTable || '';
					return {
						datasetId: ds.id,
						datasetName: ds.name,
						kind: ds.kind,
						format: ds.format,
						readMode: ds.readMode,
						rowCount: ds.rowCount,
						include: matched.include,
						targetTable: table,
						columns: ds.columns,
						mappings: this.buildMappingsForDataset(ds.columns, table, matched.mappings)
					};
				}
				const guessed = this.guessTargetTableForDataset(ds.name, datasets.length);
				return {
					datasetId: ds.id,
					datasetName: ds.name,
					kind: ds.kind,
					format: ds.format,
					readMode: ds.readMode,
					rowCount: ds.rowCount,
					include: false,
					targetTable: guessed,
					columns: ds.columns,
					mappings: this.buildMappingsForDataset(ds.columns, guessed)
				};
			}

			const guessedTable = this.guessTargetTableForDataset(ds.name, datasets.length);
			return {
				datasetId: ds.id,
				datasetName: ds.name,
				kind: ds.kind,
				format: ds.format,
				readMode: ds.readMode,
				rowCount: ds.rowCount,
				include: Boolean(guessedTable) || datasets.length === 1,
				targetTable: guessedTable,
				columns: ds.columns,
				mappings: this.buildMappingsForDataset(ds.columns, guessedTable)
			};
		});

		this.impDismissedMismatchIds = [];
		this.recomputeImporterMismatches();

		const existingPlan = this.impDatasetPlans.find((p) => p.datasetId === this.impDatasetId);
		const preferredPlan =
			existingPlan ??
			this.impDatasetPlans.find((p) => p.include && p.targetTable) ??
			this.impDatasetPlans[0];
		if (preferredPlan) {
			this.selectImportDataset(preferredPlan.datasetId);
		} else {
			this.impDatasetId = '';
			this.impMappings = [];
		}
	}

	recomputeImporterMismatches(): void {
		const preset = this.activeImporterPreset;
		if (!this.impInspect || !preset) {
			this.impMismatches = [];
			return;
		}
		const mismatches: ImporterPresetMismatch[] = [];
		const presetConfigs = this.getPresetDatasetConfigs(preset);
		const matchedPlanIds = new Set<string>();

		for (const pds of presetConfigs) {
			const plan = this.impDatasetPlans.find((p) =>
				pds.datasetName
					? p.datasetName.toLowerCase() === pds.datasetName.toLowerCase()
					: this.impDatasetPlans.length === 1 && presetConfigs.length === 1
			);
			if (!plan) {
				if (pds.include) {
					mismatches.push({
						id: `missing_ds_${pds.datasetName}`,
						kind: 'missing_dataset',
						severity: 'error',
						datasetName: pds.datasetName,
						targetTable: pds.targetTable,
						message: i18n.store_ws_imp_drift_missing_ds({
							dataset: pds.datasetName,
							target: pds.targetTable || i18n.store_ws_imp_unassigned_table()
						})
					});
				}
				continue;
			}

			matchedPlanIds.add(plan.datasetId);

			if (!pds.include && !plan.include) {
				continue;
			}

			const targetCols = plan.targetTable ? (this.impColumnsByTable[plan.targetTable] ?? []) : [];

			for (const savedMap of pds.mappings) {
				const foundCol = plan.columns.find(
					(c) => c.name.toLowerCase() === savedMap.sourceField.toLowerCase()
				);
				if (!foundCol) {
					if (!savedMap.ignore) {
						mismatches.push({
							id: `missing_col_${plan.datasetName}_${savedMap.sourceField}`,
							kind: 'missing_source_column',
							severity: 'error',
							datasetName: plan.datasetName,
							targetTable: plan.targetTable,
							fieldName: savedMap.sourceField,
							message: i18n.store_ws_imp_drift_missing_field({
								field: savedMap.sourceField,
								target: savedMap.targetColumn || i18n.store_ws_imp_unmapped(),
								dataset: plan.datasetName
							})
						});
					}
					continue;
				}

				if (
					!savedMap.ignore &&
					savedMap.sourceType &&
					savedMap.sourceType !== 'unknown' &&
					foundCol.inferredType !== 'unknown' &&
					savedMap.sourceType !== foundCol.inferredType
				) {
					mismatches.push({
						id: `type_chg_${plan.datasetName}_${foundCol.name}`,
						kind: 'type_changed',
						severity: 'warning',
						datasetName: plan.datasetName,
						targetTable: plan.targetTable,
						fieldName: foundCol.name,
						message: i18n.store_ws_imp_drift_type_changed({
							col: foundCol.name,
							dataset: plan.datasetName,
							expected: savedMap.sourceType,
							detected: foundCol.inferredType
						})
					});
				}

				if (
					!savedMap.ignore &&
					savedMap.targetColumn &&
					targetCols.length > 0 &&
					!targetCols.some((tc) => tc.name === savedMap.targetColumn)
				) {
					mismatches.push({
						id: `missing_target_${plan.datasetName}_${savedMap.targetColumn}`,
						kind: 'missing_target_column',
						severity: 'error',
						datasetName: plan.datasetName,
						targetTable: plan.targetTable,
						fieldName: savedMap.sourceField,
						message: i18n.store_ws_imp_drift_target_col_missing({
							col: savedMap.targetColumn,
							table: plan.targetTable
						})
					});
				}
			}

			for (const col of plan.columns) {
				const inPreset = pds.mappings.some(
					(m) => m.sourceField.toLowerCase() === col.name.toLowerCase()
				);
				if (!inPreset) {
					mismatches.push({
						id: `new_col_${plan.datasetName}_${col.name}`,
						kind: 'new_source_column',
						severity: 'warning',
						datasetName: plan.datasetName,
						targetTable: plan.targetTable,
						fieldName: col.name,
						message: i18n.store_ws_imp_drift_new_field({
							col: col.name,
							type: col.inferredType,
							dataset: plan.datasetName
						})
					});
				}
			}
		}

		for (const plan of this.impDatasetPlans) {
			if (!matchedPlanIds.has(plan.datasetId)) {
				mismatches.push({
					id: `extra_ds_${plan.datasetName}`,
					kind: 'extra_dataset',
					severity: 'warning',
					datasetName: plan.datasetName,
					targetTable: plan.targetTable,
					message: i18n.store_ws_imp_drift_unexpected_ds({ dataset: plan.datasetName })
				});
			}
		}

		this.impMismatches = mismatches;
	}

	async loadImporterTargets(
		preserveKeyColumns: boolean = false,
		refresh: boolean = false
	): Promise<void> {
		if (!this.impConnId) {
			this.impDatabases = [];
			this.impTables = [];
			this.impTargetColumns = [];
			this.impColumnsByTable = {};
			return;
		}
		if (refresh) {
			this.impColumnsByTable = {};
		}
		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'targets',
					connectionId: this.impConnId,
					database: this.impDatabase,
					targetTable: this.impTable,
					refresh
				})
			});
			const payload = (await res.json()) as {
				databases?: string[];
				tables?: string[];
				targetColumns?: ImporterTargetColumn[];
				columnsByTable?: Record<string, ImporterTargetColumn[]>;
				error?: string;
			};
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_load_imp_targets());
			}
			if (payload.databases) {
				this.impDatabases = payload.databases;
				if (!this.impDatabase || !payload.databases.includes(this.impDatabase)) {
					this.impDatabase = payload.databases[0] || '';
				}
			}
			if (payload.tables) {
				this.impTables = payload.tables;
				if (this.impTable && !payload.tables.includes(this.impTable)) {
					this.impTable = payload.tables[0] || '';
				}
			}
			if (payload.columnsByTable) {
				this.impColumnsByTable = {
					...this.impColumnsByTable,
					...payload.columnsByTable
				};
			}
			const resolvedCols =
				(this.impTable ? this.impColumnsByTable[this.impTable] : undefined) ??
				payload.targetColumns;
			if (resolvedCols) {
				this.impTargetColumns = resolvedCols;
				if (!preserveKeyColumns) {
					const pkCols = resolvedCols.filter((c) => c.isPrimaryKey).map((c) => c.name);
					if (pkCols.length > 0) this.impKeyColumns = pkCols;
				}
			}
		} catch (err) {
			this.impError = err instanceof Error ? err.message : i18n.store_ws_err_load_imp_targets();
		}
	}

	async ensureImporterTableSchema(
		tableName: string,
		connectionId?: string,
		database?: string,
		refresh: boolean = false
	): Promise<ImporterTargetColumn[]> {
		const trimmed = tableName.trim();
		const connId = connectionId || this.impConnId;
		if (!trimmed || !connId) return [];
		if (!refresh && !connectionId && !database && this.impColumnsByTable[trimmed]?.length) {
			return this.impColumnsByTable[trimmed];
		}
		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'table-schema',
					connectionId: connId,
					database: database || this.impDatabase,
					targetTable: trimmed,
					refresh
				})
			});
			const payload = (await res.json()) as { columns?: ImporterTargetColumn[]; error?: string };
			if (!res.ok || !Array.isArray(payload.columns)) return [];
			this.impColumnsByTable = {
				...this.impColumnsByTable,
				[trimmed]: payload.columns
			};
			if (trimmed === this.impTable) {
				this.impTargetColumns = payload.columns;
				const pkCols = payload.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
				if (pkCols.length > 0 && !this.impKeyColumns.some((k) => payload.columns?.some((c) => c.name === k))) {
					this.impKeyColumns = pkCols;
				}
			}
			return payload.columns;
		} catch {
			return [];
		}
	}

	async inspectImportFile(fileInput: {
		name: string;
		sizeBytes: number;
		sampleText: string;
		file?: File;
	}): Promise<void> {
		this.impFile = {
			name: fileInput.name,
			sizeBytes: fileInput.sizeBytes,
			sampleText: fileInput.sampleText
		};
		this.impUploadFile = fileInput.file ?? null;
		this.impInspecting = true;
		this.impError = '';
		this.impRunResult = null;
		this.impPreview = null;
		try {
			const metaPayload = {
				action: 'inspect',
				connectionId: this.impConnId,
				database: this.impDatabase,
				targetTable: this.impTable,
				filename: fileInput.name,
				sizeBytes: fileInput.sizeBytes,
				sampleText: fileInput.sampleText
			};

			let res: Response;
			if (fileInput.file && !fileInput.sampleText) {
				const form = new FormData();
				form.set('payload', JSON.stringify(metaPayload));
				form.set('file', fileInput.file);
				res = await fetch('/api/db/importer', { method: 'POST', body: form });
			} else {
				res = await fetch('/api/db/importer', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(metaPayload)
				});
			}

			const payload = (await res.json()) as ImporterInspectResponse & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_inspect_upload());
			}
			this.impInspect = payload;
			if (payload.tables) this.impTables = payload.tables;
			if (payload.columnsByTable) {
				this.impColumnsByTable = {
					...this.impColumnsByTable,
					...payload.columnsByTable
				};
			}
			this.impTargetColumns = payload.targetColumns;
			this.applyPresetAndBuildPlans();
			const activePlan = this.impDatasetPlans.find((p) => p.datasetId === this.impDatasetId);
			if (activePlan?.targetTable && !this.impColumnsByTable[activePlan.targetTable]?.length) {
				await this.ensureImporterTableSchema(activePlan.targetTable);
				this.setDatasetTargetTable(activePlan.datasetId, activePlan.targetTable);
			}
		} catch (err) {
			this.impError = err instanceof Error ? err.message : 'File inspection failed.';
		} finally {
			this.impInspecting = false;
		}
	}

	clearInspectedImportFile(): void {
		this.impFile = null;
		this.impUploadFile = null;
		this.impInspect = null;
		this.impDatasetPlans = [];
		this.impDatasetId = '';
		this.impMappings = [];
		this.impMismatches = [];
		this.impDismissedMismatchIds = [];
		this.impPreview = null;
		this.impRunResult = null;
		this.impError = '';
	}

	get importerPresets(): ImporterPreset[] {
		return this.data.importerPresets ?? [];
	}

	get activeImporterPreset(): ImporterPreset | undefined {
		if (!this.impPresetSel) return undefined;
		return this.importerPresets.find((p) => p.id === this.impPresetSel);
	}

	async selectImporterPreset(id: string): Promise<void> {
		const preset = this.importerPresets.find((p) => p.id === id);
		if (!preset) return;
		this.impPresetSel = preset.id;
		this.impConnId = preset.connectionId;
		this.impDatabase = preset.database;
		this.impTable = preset.targetTable;
		this.impWriteMode = preset.writeMode;
		this.impDuplicatePolicy = preset.duplicatePolicy;
		this.impKeyColumns = [...preset.keyColumns];
		this.impBatchSize = preset.batchSize;
		this.impStopOnError = preset.stopOnError;
		this.impError = '';
		this.impRunResult = null;

		await this.loadImporterTargets(true);

		if (this.impInspect) {
			this.applyPresetAndBuildPlans();
		} else {
			this.impMappings = clonePlain(preset.mappings);
			this.impMismatches = [];
		}
	}

	startAdhocImportPreset(): void {
		this.impPresetSel = '';
		this.impConnId = '';
		this.impDatabase = '';
		this.impTable = '';
		this.impDatabases = [];
		this.impTables = [];
		this.impTargetColumns = [];
		this.impColumnsByTable = {};
		this.impKeyColumns = [];
		this.impMismatches = [];
		this.impDismissedMismatchIds = [];
		this.impError = '';
		if (this.impInspect) {
			this.applyPresetAndBuildPlans();
		}
	}

	async saveCurrentImporterPreset(newName?: string): Promise<ImporterPreset | null> {
		const existing = newName ? undefined : this.activeImporterPreset;
		const resolvedName = (newName ?? existing?.name ?? '').trim();
		if (!resolvedName) return null;

		const datasetsToSave: ImporterDatasetPresetConfig[] =
			this.impDatasetPlans.length > 0
				? this.impDatasetPlans.map((p) => ({
						datasetName: p.datasetName,
						kind: p.kind,
						include: p.include,
						targetTable: p.targetTable,
						mappings: clonePlain(p.mappings)
					}))
				: existing?.datasets
					? clonePlain(existing.datasets)
					: [];

		const primaryPlan =
			this.impDatasetPlans.find((p) => p.datasetId === this.impDatasetId) ??
			this.impDatasetPlans.find((p) => p.include && p.targetTable) ??
			this.impDatasetPlans[0];

		const preset: ImporterPreset = {
			id: existing?.id ?? `imp_${uid()}`,
			name: resolvedName,
			connectionId: this.impConnId,
			database: this.impDatabase,
			targetTable: primaryPlan?.targetTable || this.impTable,
			mappings: clonePlain(primaryPlan?.mappings ?? this.impMappings),
			...(datasetsToSave.length > 0 ? { datasets: datasetsToSave } : {}),
			writeMode: this.impWriteMode,
			duplicatePolicy: this.impDuplicatePolicy,
			keyColumns: [...this.impKeyColumns],
			batchSize: this.impBatchSize,
			stopOnError: this.impStopOnError
		};

		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'save-preset', preset })
			});
			const payload = (await res.json()) as { ok?: boolean; preset?: ImporterPreset; error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_save_imp_preset());
			}
			const list = [...(this.data.importerPresets ?? [])];
			const idx = list.findIndex((p) => p.id === preset.id);
			if (idx >= 0) {
				list[idx] = preset;
			} else {
				list.push(preset);
				list.sort((a, b) => a.name.localeCompare(b.name));
			}
			this.data.importerPresets = list;
			this.impPresetSel = preset.id;
			this.impMismatches = [];
			this.impDismissedMismatchIds = [];
			return preset;
		} catch (err) {
			this.impError = err instanceof Error ? err.message : i18n.store_ws_err_save_preset();
			return null;
		}
	}

	async duplicateImporterPreset(id: string): Promise<void> {
		const src = this.importerPresets.find((p) => p.id === id);
		if (!src) return;
		const clone: ImporterPreset = {
			...clonePlain(src),
			id: `imp_${uid()}`,
			name: `${src.name} copy`
		};
		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'save-preset', preset: clone })
			});
			if (!res.ok) return;
			const list = [...(this.data.importerPresets ?? []), clone].sort((a, b) =>
				a.name.localeCompare(b.name)
			);
			this.data.importerPresets = list;
			await this.selectImporterPreset(clone.id);
		} catch (err) {
			this.impError = err instanceof Error ? err.message : i18n.store_ws_err_dup_preset();
		}
	}

	async deleteImporterPreset(id: string): Promise<void> {
		try {
			const res = await fetch('/api/db/importer', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'delete-preset', presetId: id })
			});
			if (!res.ok) return;
			this.data.importerPresets = (this.data.importerPresets ?? []).filter((p) => p.id !== id);
			if (this.impPresetSel === id) {
				this.impPresetSel = '';
				this.impMismatches = [];
				this.impDismissedMismatchIds = [];
			}
		} catch (err) {
			this.impError = err instanceof Error ? err.message : i18n.store_ws_err_del_preset();
		}
	}

	selectImportDataset(datasetId: string): void {
		const plan =
			this.impDatasetPlans.find((p) => p.datasetId === datasetId) ?? this.impDatasetPlans[0];
		if (!plan) {
			this.impDatasetId = '';
			this.impMappings = [];
			this.impPreview = null;
			return;
		}
		this.impDatasetId = plan.datasetId;
		this.impTable = plan.targetTable;
		const targetCols = plan.targetTable
			? (this.impColumnsByTable[plan.targetTable] ?? [])
			: [];
		this.impTargetColumns = targetCols;
		this.impMappings = clonePlain(plan.mappings);
		if (targetCols.length > 0) {
			const hasCurrentKey = this.impKeyColumns.some((k) =>
				targetCols.some((tc) => tc.name === k)
			);
			if (!hasCurrentKey) {
				const pkCols = targetCols.filter((c) => c.isPrimaryKey).map((c) => c.name);
				if (pkCols.length > 0) this.impKeyColumns = pkCols;
			}
		} else if (plan.targetTable) {
			void this.ensureImporterTableSchema(plan.targetTable).then((cols) => {
				if (cols.length > 0 && this.impDatasetId === plan.datasetId) {
					this.impTargetColumns = cols;
				}
			});
		}
		this.impPreview = null;
		this.impRunResult = null;
		if (plan.include && plan.targetTable && plan.mappings.some((m) => !m.ignore && m.targetColumn)) {
			void this.validateImportPreview();
		}
	}

	setDatasetTargetTable(
		datasetId: string,
		targetTable: string,
		connectionId?: string,
		database?: string
	): void {
		const targetPlan = this.impDatasetPlans.find((p) => p.datasetId === datasetId);
		if (!targetPlan) return;

		if (targetTable && (!this.impColumnsByTable[targetTable]?.length || connectionId || database)) {
			void this.ensureImporterTableSchema(targetTable, connectionId, database).then((cols) => {
				if (cols.length > 0) {
					this.applyResolvedTableSchemaToDataset(datasetId, targetTable);
				}
			});
		}
		this.applyResolvedTableSchemaToDataset(datasetId, targetTable);
	}

	private applyResolvedTableSchemaToDataset(datasetId: string, targetTable: string): void {
		const targetPlan = this.impDatasetPlans.find((p) => p.datasetId === datasetId);
		if (!targetPlan) return;

		const preset = this.activeImporterPreset;
		const presetCfg = preset
			? this.matchPresetDatasetConfig(
					targetPlan.datasetName,
					this.impDatasetPlans.length,
					this.getPresetDatasetConfigs(preset)
				)
			: undefined;
		const savedMappings =
			presetCfg && presetCfg.targetTable === targetTable ? presetCfg.mappings : undefined;

		const nextMappings = this.buildMappingsForDataset(
			targetPlan.columns,
			targetTable,
			savedMappings
		);
		const nextInclude = targetTable ? true : targetPlan.include;

		this.impDatasetPlans = this.impDatasetPlans.map((p) =>
			p.datasetId === datasetId
				? { ...p, targetTable, include: nextInclude, mappings: nextMappings }
				: p
		);

		if (datasetId === this.impDatasetId) {
			this.impTable = targetTable;
			const cols = targetTable ? (this.impColumnsByTable[targetTable] ?? []) : [];
			this.impTargetColumns = cols;
			this.impMappings = clonePlain(nextMappings);
			if (cols.length > 0) {
				const pkCols = cols.filter((c) => c.isPrimaryKey).map((c) => c.name);
				if (pkCols.length > 0) this.impKeyColumns = pkCols;
			}
			this.impPreview = null;
			if (nextInclude && targetTable && nextMappings.some((m) => !m.ignore && m.targetColumn)) {
				void this.validateImportPreview();
			}
		}

		this.recomputeImporterMismatches();
	}

	toggleDatasetInclude(datasetId: string, explicitInclude?: boolean): void {
		const current = this.impDatasetPlans.find((p) => p.datasetId === datasetId);
		if (!current) return;

		const nextInclude = explicitInclude ?? !current.include;
		let nextTable = current.targetTable;
		let nextMappings = current.mappings;

		if (nextInclude && !nextTable) {
			nextTable = this.guessTargetTableForDataset(
				current.datasetName,
				this.impDatasetPlans.length
			);
			nextMappings = this.buildMappingsForDataset(current.columns, nextTable);
		}

		this.impDatasetPlans = this.impDatasetPlans.map((p) =>
			p.datasetId === datasetId
				? { ...p, include: nextInclude, targetTable: nextTable, mappings: nextMappings }
				: p
		);

		if (datasetId === this.impDatasetId) {
			this.impTable = nextTable;
			this.impTargetColumns = nextTable ? (this.impColumnsByTable[nextTable] ?? []) : [];
			this.impMappings = clonePlain(nextMappings);
			this.impPreview = null;
			if (nextInclude && nextTable && nextMappings.some((m) => !m.ignore && m.targetColumn)) {
				void this.validateImportPreview();
			}
		}

		this.recomputeImporterMismatches();
	}

	updateImportMapping(id: string, patch: Partial<ImporterColumnMapping>): void {
		const updated = this.impMappings.map((m) => (m.id === id ? { ...m, ...patch } : m));
		this.impMappings = updated;
		this.impDatasetPlans = this.impDatasetPlans.map((p) =>
			p.datasetId === this.impDatasetId ? { ...p, mappings: clonePlain(updated) } : p
		);
	}

	ignoreUnmappedImportColumns(): void {
		const updated = this.impMappings.map((m) => ({
			...m,
			ignore: !m.targetColumn
		}));
		this.impMappings = updated;
		this.impDatasetPlans = this.impDatasetPlans.map((p) =>
			p.datasetId === this.impDatasetId ? { ...p, mappings: clonePlain(updated) } : p
		);
	}

	autoMapImportColumns(): void {
		if (!this.impInspect) return;
		const updated = this.impMappings.map((m) => {
			const match =
				this.impTargetColumns.find((tc) => tc.name.toLowerCase() === m.sourceField.toLowerCase()) ??
				this.impTargetColumns.find(
					(tc) =>
						tc.name.toLowerCase().replace(/_/g, '') ===
						m.sourceField.toLowerCase().replace(/[^a-z0-9]/g, '')
				);
			if (!match) return m;
			return {
				...m,
				targetColumn: match.name,
				outputName: match.name,
				ignore: false,
				required: !match.nullable
			};
		});
		this.impMappings = updated;
		this.impDatasetPlans = this.impDatasetPlans.map((p) =>
			p.datasetId === this.impDatasetId ? { ...p, mappings: clonePlain(updated) } : p
		);
		void this.validateImportPreview();
	}

	autoMapNewPresetColumns(): void {
		if (!this.impInspect) return;
		const resolvedIds: string[] = [];
		this.impDatasetPlans = this.impDatasetPlans.map((plan) => {
			if (!plan.include || !plan.targetTable) return plan;
			const targetCols = this.impColumnsByTable[plan.targetTable] ?? [];
			const nextMappings = plan.mappings.map((m) => {
				if (m.targetColumn) return m;
				const match =
					targetCols.find((tc) => tc.name.toLowerCase() === m.sourceField.toLowerCase()) ??
					targetCols.find(
						(tc) =>
							tc.name.toLowerCase().replace(/_/g, '') ===
							m.sourceField.toLowerCase().replace(/[^a-z0-9]/g, '')
					);
				if (!match) return m;
				resolvedIds.push(`new_col_${plan.datasetName}_${m.sourceField}`);
				return {
					...m,
					targetColumn: match.name,
					outputName: match.name,
					ignore: false,
					required: !match.nullable
				};
			});
			return { ...plan, mappings: nextMappings };
		});

		const activePlan = this.impDatasetPlans.find((p) => p.datasetId === this.impDatasetId);
		if (activePlan) {
			this.impMappings = clonePlain(activePlan.mappings);
			void this.validateImportPreview();
		}
		if (resolvedIds.length > 0) {
			this.impDismissedMismatchIds = Array.from(
				new Set([...this.impDismissedMismatchIds, ...resolvedIds])
			);
		}
	}

	dismissImporterMismatches(): void {
		this.impDismissedMismatchIds = Array.from(
			new Set([...this.impDismissedMismatchIds, ...this.impMismatches.map((m) => m.id)])
		);
	}

	async validateImportPreview(): Promise<void> {
		if (!this.impInspect) return;
		const plan =
			this.impDatasetPlans.find((p) => p.datasetId === this.impDatasetId) ??
			this.impDatasetPlans[0];
		if (!plan || !plan.targetTable) {
			this.impPreview = null;
			return;
		}
		this.impValidating = true;
		this.impError = '';
		try {
			const metaPayload = {
				action: 'validate',
				connectionId: this.impConnId,
				database: this.impDatabase,
				datasetId: this.impDatasetId,
				datasetName: plan.datasetName,
				targetTable: plan.targetTable,
				targetColumns: clonePlain(this.impTargetColumns),
				mappings: clonePlain(this.impMappings),
				keyColumns: clonePlain(this.impKeyColumns),
				filename: this.impFile?.name || this.impInspect.filename,
				sampleText: this.impFile?.sampleText,
				readMode: plan.readMode ?? this.impInspect.readMode,
				parsedRowCount: plan.rowCount
			};

			let res: Response;
			if (this.impUploadFile) {
				const form = new FormData();
				form.set('payload', JSON.stringify(metaPayload));
				form.set('file', this.impUploadFile);
				res = await fetch('/api/db/importer', { method: 'POST', body: form });
			} else {
				res = await fetch('/api/db/importer', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(metaPayload)
				});
			}

			const payload = (await res.json()) as ImporterPreviewResponse & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_val_preview());
			}
			this.impPreview = payload;
		} catch (err) {
			this.impError = err instanceof Error ? err.message : 'Validation failed.';
		} finally {
			this.impValidating = false;
		}
	}

	async runDataImport(
		destOverrides?: Record<string, { connectionId?: string; database?: string }>
	): Promise<void> {
		if (!this.impInspect) return;
		const activeRuns = this.impDatasetPlans
			.filter((p) => p.include && p.targetTable && p.mappings.some((m) => !m.ignore && m.targetColumn))
			.map((p) => {
				const ov = destOverrides?.[p.datasetName.toLowerCase()];
				return {
					datasetName: p.datasetName,
					connectionId: ov?.connectionId || this.impConnId,
					database: ov?.database || this.impDatabase,
					targetTable: p.targetTable,
					mappings: clonePlain(p.mappings),
					readMode: p.readMode,
					parsedRowCount: p.rowCount
				};
			});
		if (activeRuns.length === 0) {
			this.impError = 'Include at least one sheet or file with a target table and mapped column.';
			return;
		}
		this.impRunning = true;
		this.impRunProgress = 18;
		this.impError = '';
		this.impRunResult = null;
		const timer = setInterval(() => {
			this.impRunProgress = Math.min(90, this.impRunProgress + 18);
		}, 120);
		try {
			const metaPayload = {
				action: 'run',
				connectionId: this.impConnId,
				database: this.impDatabase,
				targetTable: activeRuns[0].targetTable,
				datasetId: this.impDatasetId,
				datasetName: activeRuns[0].datasetName,
				mappings: activeRuns[0].mappings,
				datasetRuns: activeRuns,
				filename: this.impFile?.name || this.impInspect.filename,
				sampleText: this.impFile?.sampleText,
				writeMode: this.impWriteMode,
				duplicatePolicy: this.impDuplicatePolicy,
				keyColumns: clonePlain(this.impKeyColumns),
				batchSize: this.impBatchSize,
				stopOnError: this.impStopOnError
			};

			let res: Response;
			if (this.impUploadFile) {
				const form = new FormData();
				form.set('payload', JSON.stringify(metaPayload));
				form.set('file', this.impUploadFile);
				res = await fetch('/api/db/importer', { method: 'POST', body: form });
			} else {
				res = await fetch('/api/db/importer', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(metaPayload)
				});
			}

			const payload = (await res.json()) as ImporterRunResult & { error?: string };
			if (!res.ok) {
				throw new Error(payload.error || i18n.store_ws_err_imp_exec());
			}
			this.impRunProgress = 100;
			this.impRunResult = payload;
		} catch (err) {
			this.impError = err instanceof Error ? err.message : 'Import failed.';
		} finally {
			clearInterval(timer);
			this.impRunning = false;
		}
	}
}

