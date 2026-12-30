import { sliceAllStatements, tokenizeSql } from '$lib/codemirror/sql';
import * as i18n from '$lib/paraglide/messages';
import type { SqlEngine } from '$lib/types/workspace';
import {
	getSqlEngineProfile,
	quoteEngineIdentifier,
	quoteEngineObjectName
} from '$lib/utils/sql-engines';
import type {
	DbExplainResult,
	DbExplorerBootstrapPayload,
	DbExplorerCachedCatalogEntry,
	DbExplorerCachedSqlCatalog,
	DbExplorerColumn,
	DbExplorerConnection,
	DbExplorerCopyScript,
	DbExplorerCustomFrom,
	DbExplorerDatabase,
	DbExplorerGridResult,
	DbExplorerQueryHistoryEntry,
	DbExplorerRoutineDef,
	DbExplorerRowRecord,
	DbExplorerSavedQuery,
	DbExplorerSchemaModalState,
	DbExplorerTab,
	DbExplorerTabExportConfig,
	DbExplorerTabKind,
	DbExplorerTable,
	DbExplorerViewDef,
	PersistedDbExplorerTabsState
} from '$lib/types/db-explorer';
import type {
	DbConnection,
	ExportQueryDefinition,
	ExportQueryParam
} from '$lib/types/workspace';
import { toCustomCopyFormatId } from '$lib/utils/db-explorer-copy';
import {
	formatSqlLiteral,
	generateAlterTableDdl,
	generateDatabaseDdl,
	generateTableDdl
} from '$lib/utils/db-explorer-engine';

function applyConsoleAutoLimit(
	rawSql: string,
	page: number,
	pageSize: number
): { sql: string; autoLimited: boolean } {
	const trimmed = rawSql.trim();
	if (!trimmed) return { sql: trimmed, autoLimited: false };

	const statements = sliceAllStatements(trimmed);
	if (statements.length !== 1) {
		return { sql: trimmed, autoLimited: false };
	}

	const stmtText = statements[0].text.replace(/;\s*$/, '').trim();
	const { tokens } = tokenizeSql(stmtText);
	if (tokens.length === 0) return { sql: trimmed, autoLimited: false };

	const firstWord = tokens[0].type === 'word' ? tokens[0].value.toUpperCase() : '';
	if (firstWord !== 'SELECT' && firstWord !== 'WITH') {
		return { sql: trimmed, autoLimited: false };
	}

	let depth = 0;
	for (const tok of tokens) {
		if (tok.type === 'lparen') {
			depth++;
			continue;
		}
		if (tok.type === 'rparen') {
			depth = Math.max(0, depth - 1);
			continue;
		}
		if (depth === 0 && tok.type === 'word') {
			const upper = tok.value.toUpperCase();
			if (upper === 'LIMIT' || upper === 'FETCH' || upper === 'TOP' || upper === 'INTO') {
				return { sql: trimmed, autoLimited: false };
			}
		}
	}

	const safePage = Math.max(1, Math.floor(page));
	const safeSize = Math.max(1, Math.floor(pageSize));
	const offset = (safePage - 1) * safeSize;
	const limitClause =
		offset > 0 ? `LIMIT ${safeSize + 1} OFFSET ${offset}` : `LIMIT ${safeSize + 1}`;
	return {
		sql: `${stmtText}\n${limitClause}`,
		autoLimited: true
	};
}

function makeId(prefix: string): string {
	return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowTimeLabel(): string {
	const d = new Date();
	return [d.getHours(), d.getMinutes(), d.getSeconds()]
		.map((n) => String(n).padStart(2, '0'))
		.join(':');
}

function clonePlain<T>(val: T): T {
	return structuredClone($state.snapshot(val) as T);
}

function quoteObjName(name: string, engine: SqlEngine): string {
	return quoteEngineObjectName(name, engine);
}

function quoteColName(name: string, engine: SqlEngine): string {
	return quoteEngineIdentifier(name, engine);
}

export interface DbExplorerConfirmState {
	title: string;
	message: string;
	detail?: string;
	codeSnippet?: string;
	confirmLabel: string;
	danger?: boolean;
	onConfirm: () => void | Promise<void>;
}

export interface DbExplorerInspectorState {
	open: boolean;
	mode: 'field' | 'record';
	tabId: string;
	rowKey: string;
	column?: string;
	fullScreen: boolean;
}

interface GeneralQueryApiResponse {
	ok: boolean;
	error?: string;
	columns: DbExplorerColumn[];
	rows: DbExplorerRowRecord[];
	hasResultSet: boolean;
	affectedRows: number;
	durationMs: number;
	statementsExecuted: number;
	message: string;
	txSessionId: string | null;
	inTransaction: boolean;
	ddlExecuted: boolean;
}

export class DbExplorerStore {
	initialized = $state<boolean>(false);
	loadingCatalog = $state<boolean>(false);
	activeWorkspaceId = $state<string>('__default__');
	activeWorkspaceName = $state<string>('All Environments');
	activeWorkspaceConnectionIds = $state<string[] | undefined>(undefined);
	connections = $state<DbExplorerConnection[]>([]);
	cachedCatalog = $state<DbExplorerCachedCatalogEntry[]>([]);
	sqlCatalogs = $state<DbExplorerCachedSqlCatalog[]>([]);
	introspectingCatalogs = $state<Record<string, boolean>>({});
	introspectingConnections = $state<Record<string, boolean>>({});
	customFroms = $state<DbExplorerCustomFrom[]>([]);
	savedQueries = $state<DbExplorerSavedQuery[]>([]);
	copyScripts = $state<DbExplorerCopyScript[]>([]);
	selectedCopyFormat = $state<string>('csv');
	onCopyFormatChange?: (format: string) => void;
	schemaSqlPreviewHeight = $state<number>(176);
	schemaSqlPreviewCollapsed = $state<boolean>(false);
	onSchemaSqlPreviewChange?: (height: number, collapsed: boolean) => void;
	history = $state<DbExplorerQueryHistoryEntry[]>([]);

	// Sidebar tree expansion state (no connections auto-expanded on launch — strictly lazy)
	expandedNodes = $state<Record<string, boolean>>({
		'section:custom_froms': true
	});

	// Open workspace tabs (tables, views, custom froms, SQL consoles only)
	tabs = $state<DbExplorerTab[]>([]);
	activeTabId = $state<string>('');

	// Bottom history drawer state
	historyOpen = $state<boolean>(false);
	historyPopoutOpen = $state<boolean>(false);
	historyFilter = $state<string>('');

	// Quick Jump Cmd+K palette
	commandPaletteOpen = $state<boolean>(false);

	// Field / Record detail inspector drawer
	inspector = $state<DbExplorerInspectorState>({
		open: false,
		mode: 'field',
		tabId: '',
		rowKey: '',
		column: undefined,
		fullScreen: false
	});

	// Modals
	schemaModal = $state<DbExplorerSchemaModalState | null>(null);
	confirmModal = $state<DbExplorerConfirmState | null>(null);
	ddlModal = $state<{
		open: boolean;
		title: string;
		subtitle: string;
		sql: string;
		connectionId: string;
		database: string;
	} | null>(null);
	dbModal = $state<{
		open: boolean;
		mode: 'create' | 'edit';
		connectionId: string;
		originalName?: string;
		originalEncoding?: string;
		originalCollation?: string;
		originalOwner?: string;
		name: string;
		encoding: string;
		collation: string;
		owner: string;
	} | null>(null);
	visibleDbModal = $state<{ open: boolean; connectionId: string } | null>(null);
	customFromModal = $state<{
		open: boolean;
		mode: 'create' | 'edit';
		id?: string;
		name: string;
		connectionId: string;
		database: string;
		baseTable: string;
		description: string;
		sql: string;
	} | null>(null);
	saveQueryModal = $state<{ open: boolean; tabId: string; name: string } | null>(null);

	// Feedback toast
	toast = $state<{ text: string; tone: 'info' | 'success' | 'error' } | null>(null);
	private toastTimer: ReturnType<typeof setTimeout> | null = null;

	// Active query cancellation tokens & server query IDs per tab
	private queryTokens = new Map<string, number>();
	private activeQueryIds = new Map<string, string>();
	private schemaApplyState: {
		token: number;
		queryId: string;
		controller: AbortController;
		sql: string;
		startedAt: number;
	} | null = null;
	private schemaApplySeq = 0;
	private initPromise: Promise<void> | null = null;
	private workspaceTabsCache = new Map<
		string,
		{ tabs: DbExplorerTab[]; activeTabId: string }
	>();
	private persistedTabsByWorkspace: Record<string, PersistedDbExplorerTabsState> = {};
	private lastSavedTabsJson = new Map<string, string>();
	private saveTabsTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private restoredWorkspaces = new Set<string>();

	workspaceConnections = $derived<DbExplorerConnection[]>(
		this.activeWorkspaceConnectionIds !== undefined
			? this.connections.filter((c) => this.activeWorkspaceConnectionIds!.includes(c.id))
			: this.connections
	);

	workspaceCustomFroms = $derived<DbExplorerCustomFrom[]>(
		this.activeWorkspaceConnectionIds !== undefined
			? this.customFroms.filter((cf) => this.activeWorkspaceConnectionIds!.includes(cf.connectionId))
			: this.customFroms
	);

	workspaceSavedQueries = $derived<DbExplorerSavedQuery[]>(
		this.activeWorkspaceConnectionIds !== undefined
			? this.savedQueries.filter((sq) => this.activeWorkspaceConnectionIds!.includes(sq.connectionId))
			: this.savedQueries
	);

	activeTab = $derived<DbExplorerTab | undefined>(
		this.tabs.find((t) => t.id === this.activeTabId) ?? this.tabs[0]
	);

	showToast(text: string, tone: 'info' | 'success' | 'error' = 'info') {
		this.toast = { text, tone };
		if (this.toastTimer) clearTimeout(this.toastTimer);
		this.toastTimer = setTimeout(() => {
			this.toast = null;
		}, 3200);
	}

	private async postExplorer<T extends { ok?: boolean; error?: string }>(
		body: Record<string, unknown>,
		opts?: { signal?: AbortSignal }
	): Promise<T> {
		const res = await fetch('/api/db/explorer', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: opts?.signal
		});
		const data = (await res.json().catch(() => ({}))) as T;
		if (!res.ok || !data.ok) {
			throw new Error(data.error || i18n.store_dbe_err_explorer_req({ status: res.status }));
		}
		return data;
	}

	private async postQuery<T extends { ok?: boolean; error?: string }>(
		body: Record<string, unknown>,
		opts?: { signal?: AbortSignal }
	): Promise<T> {
		const res = await fetch('/api/db/query', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: opts?.signal
		});
		const data = (await res.json().catch(() => ({}))) as T;
		if (!res.ok || !data.ok) {
			throw new Error(data.error || i18n.store_dbe_err_query_req({ status: res.status }));
		}
		return data;
	}

	async ensureInitialized(workspaceDbConns: DbConnection[] = []): Promise<void> {
		if (this.initialized) {
			this.syncWorkspaceConnections(workspaceDbConns);
			void this.refreshCachedCatalog();
			return;
		}
		if (this.initPromise) {
			await this.initPromise;
			this.syncWorkspaceConnections(workspaceDbConns);
			return;
		}
		this.loadingCatalog = true;
		this.initPromise = (async () => {
			try {
				const payload = await this.postExplorer<{
					ok: boolean;
					data: DbExplorerBootstrapPayload;
				}>({ action: 'bootstrap' });
				this.connections = payload.data.connections;
				this.cachedCatalog = payload.data.cachedCatalog ?? [];
				this.sqlCatalogs = payload.data.sqlCatalogs ?? [];
				this.customFroms = payload.data.customFroms;
				this.savedQueries = payload.data.savedQueries;
				this.copyScripts = payload.data.copyScripts ?? [];
				this.history = payload.data.history ?? [];
				this.persistedTabsByWorkspace = payload.data.persistedTabs?.byWorkspace
					? { ...payload.data.persistedTabs.byWorkspace }
					: {};
				this.syncWorkspaceConnections(workspaceDbConns);
				this.restoreTabsForWorkspace(this.activeWorkspaceId);
				this.initialized = true;
			} catch (err) {
				this.syncWorkspaceConnections(workspaceDbConns);
				this.restoreTabsForWorkspace(this.activeWorkspaceId);
				this.initialized = true;
				this.showToast(
					err instanceof Error ? err.message : i18n.store_dbe_err_init(),
					'error'
				);
			} finally {
				this.loadingCatalog = false;
				this.initPromise = null;
			}
		})();
		await this.initPromise;
	}

	getSqlCatalogEntry(
		connectionId: string,
		database: string
	): DbExplorerCachedSqlCatalog | undefined {
		if (!connectionId || !database) return undefined;
		return this.sqlCatalogs.find(
			(entry) => entry.connectionId === connectionId && entry.database === database
		);
	}

	isIntrospectingCatalog(connectionId: string, database: string): boolean {
		if (!connectionId || !database) return false;
		return Boolean(this.introspectingCatalogs[`${connectionId}::${database}`]);
	}

	isIntrospectingConnection(connectionId: string): boolean {
		if (!connectionId) return false;
		if (this.introspectingConnections[connectionId]) return true;
		const prefix = `${connectionId}::`;
		return Object.keys(this.introspectingCatalogs).some(
			(k) => k.startsWith(prefix) && this.introspectingCatalogs[k]
		);
	}

	private upsertCachedCatalogFromSqlCatalog(catalog: DbExplorerCachedSqlCatalog) {
		const { connectionId, database, tables } = catalog;
		if (!connectionId || !database || !tables) return;
		const idx = this.cachedCatalog.findIndex(
			(e) => e.connectionId === connectionId && e.database === database
		);
		const existing = idx >= 0 ? this.cachedCatalog[idx] : null;
		const tableMap = new Map(
			(existing?.tables ?? []).map((t) => [t.name, { ...t }])
		);
		for (const [tableName, meta] of Object.entries(tables)) {
			if (!tableName) continue;
			const colNames = Array.isArray(meta?.columns)
				? meta.columns.map((c) => c.name).filter(Boolean)
				: [];
			const prev = tableMap.get(tableName);
			if (prev) {
				if (colNames.length > 0) {
					prev.columnNames = colNames;
					prev.columnCount = colNames.length;
				}
			} else {
				tableMap.set(tableName, {
					name: tableName,
					columnCount: colNames.length > 0 ? colNames.length : undefined,
					columnNames: colNames.length > 0 ? colNames : undefined
				});
			}
		}
		const nextEntry: DbExplorerCachedCatalogEntry = {
			connectionId,
			database,
			tables: Array.from(tableMap.values()),
			views: existing?.views ?? []
		};
		if (nextEntry.tables.length === 0 && nextEntry.views.length === 0) return;
		if (idx >= 0) {
			this.cachedCatalog[idx] = nextEntry;
		} else {
			this.cachedCatalog = [...this.cachedCatalog, nextEntry];
		}
	}

	async introspectDatabaseCatalog(
		connectionId: string,
		database: string,
		refresh = true,
		opts?: { silent?: boolean }
	): Promise<DbExplorerCachedSqlCatalog | null> {
		const targetDb = database.trim();
		if (!connectionId || !targetDb) {
			if (!opts?.silent) this.showToast(i18n.store_dbe_select_conn_db(), 'info');
			return null;
		}
		const key = `${connectionId}::${targetDb}`;
		if (this.introspectingCatalogs[key]) return null;
		this.introspectingCatalogs = { ...this.introspectingCatalogs, [key]: true };
		try {
			const signal =
				typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
					? AbortSignal.timeout(45_000)
					: undefined;
			const res = await this.postExplorer<{
				ok: boolean;
				catalog: DbExplorerCachedSqlCatalog;
			}>(
				{
					action: 'introspect_catalog',
					connectionId,
					database: targetDb,
					refresh
				},
				{ signal }
			);
			const idx = this.sqlCatalogs.findIndex(
				(e) => e.connectionId === connectionId && e.database === targetDb
			);
			if (idx >= 0) {
				this.sqlCatalogs[idx] = res.catalog;
			} else {
				this.sqlCatalogs = [...this.sqlCatalogs, res.catalog];
			}
			this.upsertCachedCatalogFromSqlCatalog(res.catalog);
			if (!opts?.silent) {
				const tblCount = Object.keys(res.catalog.tables).length;
				this.showToast(
					tblCount === 1
						? i18n.store_dbe_cached_schema_one({ db: targetDb })
						: i18n.store_dbe_cached_schema_many({ db: targetDb, count: tblCount }),
					'success'
				);
			}
			return res.catalog;
		} catch (err) {
			if (!opts?.silent) {
				this.showToast(
					err instanceof Error ? err.message : i18n.store_dbe_err_introspect_db({ db: targetDb }),
					'error'
				);
			}
			return null;
		} finally {
			const next = { ...this.introspectingCatalogs };
			delete next[key];
			this.introspectingCatalogs = next;
		}
	}

	async introspectVisibleDatabases(connectionId: string, refresh = true): Promise<void> {
		const conn = this.getConnection(connectionId);
		if (!conn) return;
		if (this.introspectingConnections[connectionId]) return;

		this.introspectingConnections = { ...this.introspectingConnections, [connectionId]: true };
		try {
			if (!conn.databasesLoaded) {
				await this.loadDatabases(connectionId);
			}
			const vis = new Set(conn.visibleDatabases);
			const targets = conn.databases.filter((d) => vis.size === 0 || vis.has(d.name));
			if (targets.length === 0) {
				this.showToast(i18n.store_dbe_no_visible_dbs({ name: conn.name }), 'info');
				return;
			}

			let okCount = 0;
			let totalTables = 0;
			const concurrency = Math.min(3, targets.length);
			let cursor = 0;
			const worker = async () => {
				while (cursor < targets.length) {
					const db = targets[cursor++];
					const cat = await this.introspectDatabaseCatalog(connectionId, db.name, refresh, {
						silent: true
					});
					if (cat) {
						okCount += 1;
						totalTables += Object.keys(cat.tables).length;
					}
				}
			};
			await Promise.all(Array.from({ length: concurrency }, () => worker()));

			if (okCount === 0) {
				this.showToast(i18n.store_dbe_err_introspect_conn({ name: conn.name }), 'error');
			} else if (okCount < targets.length) {
				this.showToast(
					i18n.store_dbe_cached_dbs_partial({
						ok: okCount,
						total: targets.length,
						name: conn.name,
						tables: totalTables
					}),
					'info'
				);
			} else {
				this.showToast(
					okCount === 1
						? i18n.store_dbe_cached_dbs_one({ name: conn.name, tables: totalTables })
						: i18n.store_dbe_cached_dbs_many({ count: okCount, name: conn.name, tables: totalTables }),
					'success'
				);
			}
		} finally {
			const next = { ...this.introspectingConnections };
			delete next[connectionId];
			this.introspectingConnections = next;
		}
	}

	async refreshCachedCatalog(): Promise<void> {
		try {
			const res = await this.postExplorer<{
				ok: boolean;
				cachedCatalog: DbExplorerCachedCatalogEntry[];
			}>({ action: 'cached_catalog' });
			this.cachedCatalog = res.cachedCatalog ?? [];
		} catch {
			// non-fatal background refresh
		}
	}

	private upsertCachedCatalogEntry(
		connectionId: string,
		database: string,
		tables: DbExplorerTable[],
		views: DbExplorerViewDef[]
	) {
		const nextEntry: DbExplorerCachedCatalogEntry = {
			connectionId,
			database,
			tables: tables.map((t) => ({
				name: t.name,
				sizeLabel: t.sizeLabel || undefined,
				columnCount: t.columns.length > 0 ? t.columns.length : undefined,
				columnNames: t.columns.length > 0 ? t.columns.map((c) => c.name) : undefined
			})),
			views: views.map((v) => ({
				name: v.name,
				columnCount: v.columns.length > 0 ? v.columns.length : undefined
			}))
		};
		const idx = this.cachedCatalog.findIndex(
			(e) => e.connectionId === connectionId && e.database === database
		);
		if (nextEntry.tables.length === 0 && nextEntry.views.length === 0) {
			if (idx >= 0) this.cachedCatalog.splice(idx, 1);
			return;
		}
		if (idx >= 0) {
			this.cachedCatalog[idx] = nextEntry;
		} else {
			this.cachedCatalog.push(nextEntry);
		}
	}

	syncWorkspaceScope(workspaceId: string, name: string, connectionIds?: string[]) {
		const nextId = workspaceId || '__default__';
		const nextName = name || 'All Environments';
		if (this.activeWorkspaceName !== nextName) {
			this.activeWorkspaceName = nextName;
		}
		const prevIds = this.activeWorkspaceConnectionIds;
		const sameIds =
			(prevIds === undefined && connectionIds === undefined) ||
			(Array.isArray(prevIds) &&
				Array.isArray(connectionIds) &&
				prevIds.length === connectionIds.length &&
				prevIds.every((id, i) => id === connectionIds[i]));
		if (!sameIds) {
			this.activeWorkspaceConnectionIds = connectionIds ? [...connectionIds] : undefined;
		}

		if (this.activeWorkspaceId !== nextId) {
			const prevId = this.activeWorkspaceId;
			if (this.initialized) {
				this.workspaceTabsCache.set(prevId, {
					tabs: this.tabs,
					activeTabId: this.activeTabId
				});
				this.persistTabsToStorage(prevId, true);
				if (this.inspector.open) {
					this.inspector.open = false;
				}
			}

			this.activeWorkspaceId = nextId;

			if (this.initialized) {
				const cached = this.workspaceTabsCache.get(nextId);
				if (cached) {
					this.tabs = cached.tabs;
					this.activeTabId = cached.activeTabId;
				} else {
					this.tabs = [];
					this.activeTabId = '';
					this.restoreTabsForWorkspace(nextId);
				}
			}
		}
	}

	private syncWorkspaceConnections(workspaceDbConns: DbConnection[]) {
		if (!workspaceDbConns || workspaceDbConns.length === 0) {
			if (this.initialized && this.connections.length > 0) {
				this.connections = [];
			}
			return;
		}

		const incomingIds = new Set(workspaceDbConns.map((c) => c.id));
		if (this.connections.some((c) => !incomingIds.has(c.id))) {
			this.connections = this.connections.filter((c) => incomingIds.has(c.id));
		}

		for (const wc of workspaceDbConns) {
			const existing = this.connections.find((c) => c.id === wc.id);
			const profile = getSqlEngineProfile(wc.engine);
			const nextHost = profile.capabilities.requiresNetwork ? wc.host || 'localhost' : wc.filePath || wc.database || '';
			const nextPort = profile.capabilities.requiresNetwork ? wc.port || profile.defaultPortStr : '';
			const nextUser = wc.user || '';
			const nextDefaultDb = wc.database?.trim() || profile.defaultDatabase;

			if (existing) {
				if (existing.name !== wc.name) existing.name = wc.name;
				if (existing.engine !== wc.engine) existing.engine = wc.engine;
				if (existing.host !== nextHost) existing.host = nextHost;
				if (existing.port !== nextPort) existing.port = nextPort;
				if (existing.user !== nextUser) existing.user = nextUser;
				if (existing.defaultDatabase !== nextDefaultDb) existing.defaultDatabase = nextDefaultDb;
			} else {
				this.connections.push({
					id: wc.id,
					name: wc.name,
					engine: wc.engine,
					host: nextHost,
					port: nextPort,
					user: nextUser,
					version: profile.label,
					connected: false,
					defaultDatabase: nextDefaultDb,
					visibleDatabases: [],
					databases: [],
					databasesLoaded: false
				});
			}
		}
	}

	// ---------- Lazy Catalog Introspection & Tree Expansion ----------

	async loadDatabases(connectionId: string, refresh = false): Promise<DbExplorerDatabase[]> {
		const conn = this.getConnection(connectionId);
		if (!conn) return [];
		if (conn.loadingDatabases) return conn.databases;

		conn.loadingDatabases = true;
		try {
			const res = await this.postExplorer<{
				ok: boolean;
				version: string;
				databases: DbExplorerDatabase[];
			}>({
				action: 'databases',
				connectionId,
				refresh
			});

			const existingByName = new Map(conn.databases.map((d) => [d.name, d]));
			conn.version = res.version || conn.version;
			conn.databases = res.databases.map((d) => {
				const prev = !refresh ? existingByName.get(d.name) : undefined;
				if (prev && prev.objectsLoaded) {
					return {
						...d,
						tables: prev.tables,
						views: prev.views,
						routines: prev.routines,
						objectsLoaded: true
					};
				}
				return d;
			});
			conn.connected = true;
			conn.databasesLoaded = true;
			if (refresh) {
				this.cachedCatalog = this.cachedCatalog.filter((e) => e.connectionId !== connectionId);
				this.showToast(
					i18n.store_dbe_refreshed_conn({ name: conn.name, count: conn.databases.length }),
					'success'
				);
			}
			return conn.databases;
		} catch (err) {
			const msg = err instanceof Error ? err.message : i18n.store_dbe_err_connect({ name: conn.name });
			this.showToast(msg, 'error');
			return conn.databases;
		} finally {
			conn.loadingDatabases = false;
		}
	}

	async loadDatabaseObjects(
		connectionId: string,
		database: string,
		refresh = false
	): Promise<DbExplorerDatabase | undefined> {
		const conn = this.getConnection(connectionId);
		if (!conn) return undefined;
		let db = conn.databases.find((d) => d.name === database);
		if (!db) {
			db = {
				name: database,
				encoding: getSqlEngineProfile(conn.engine).defaultEncoding,
				collation: getSqlEngineProfile(conn.engine).defaultCollation,
				sizeLabel: '—',
				tables: [],
				views: [],
				routines: [],
				objectsLoaded: false
			};
			conn.databases.push(db);
		}
		if (db.loadingObjects) return db;

		db.loadingObjects = true;
		try {
			const res = await this.postExplorer<{
				ok: boolean;
				tables: DbExplorerTable[];
				views: DbExplorerViewDef[];
				routines: DbExplorerRoutineDef[];
			}>({
				action: 'objects',
				connectionId,
				database,
				refresh
			});

			const existingTables = new Map(db.tables.map((t) => [t.name, t]));
			db.tables = res.tables.map((t) => {
				const prev = !refresh ? existingTables.get(t.name) : undefined;
				if (prev && prev.schemaLoaded) {
					return {
						...t,
						columns: prev.columns,
						indexes: prev.indexes,
						constraints: prev.constraints,
						properties: prev.properties,
						schemaLoaded: true
					};
				}
				return t;
			});
			db.views = res.views;
			db.routines = res.routines;
			db.objectsLoaded = true;
			conn.connected = true;
			this.upsertCachedCatalogEntry(connectionId, database, db.tables, db.views);
			return db;
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : i18n.store_dbe_err_load_objects({ db: database });
			this.showToast(msg, 'error');
			return db;
		} finally {
			db.loadingObjects = false;
		}
	}

	async loadTableDetail(
		connectionId: string,
		database: string,
		tableName: string,
		refresh = false
	): Promise<DbExplorerTable | undefined> {
		const conn = this.getConnection(connectionId);
		if (!conn) return undefined;
		let db = conn.databases.find((d) => d.name === database);
		if (!db) {
			db = {
				name: database,
				encoding: getSqlEngineProfile(conn.engine).defaultEncoding,
				collation: getSqlEngineProfile(conn.engine).defaultCollation,
				sizeLabel: '—',
				tables: [],
				views: [],
				routines: [],
				objectsLoaded: false
			};
			conn.databases.push(db);
		}

		const existing = db.tables.find((t) => t.name === tableName);
		if (existing?.loadingSchema) return existing;
		if (existing) existing.loadingSchema = true;

		try {
			const res = await this.postExplorer<{ ok: boolean; table: DbExplorerTable }>({
				action: 'table_schema',
				connectionId,
				database,
				tableName,
				refresh
			});
			const idx = db.tables.findIndex((t) => t.name === tableName);
			if (idx >= 0) {
				db.tables[idx] = { ...res.table, schemaLoaded: true, loadingSchema: false };
			} else {
				db.tables.push({ ...res.table, schemaLoaded: true, loadingSchema: false });
			}
			conn.connected = true;
			return db.tables.find((t) => t.name === tableName);
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : i18n.store_dbe_err_load_schema({ table: tableName });
			this.showToast(msg, 'error');
			if (existing) existing.loadingSchema = false;
			return existing;
		}
	}

	async refreshCatalog(): Promise<void> {
		const targets = this.workspaceConnections.filter(
			(c) => c.databasesLoaded || this.expandedNodes[`conn:${c.id}`]
		);
		if (targets.length === 0) {
			this.showToast(i18n.store_dbe_expand_conn_first(), 'info');
			return;
		}
		for (const conn of targets) {
			const loadedDbs = conn.databases.filter(
				(d) => d.objectsLoaded || this.expandedNodes[`db:${conn.id}:${d.name}`]
			);
			await this.loadDatabases(conn.id, true);
			for (const d of loadedDbs) {
				if (conn.databases.some((x) => x.name === d.name)) {
					await this.loadDatabaseObjects(conn.id, d.name, true);
				}
			}
		}
		this.showToast(i18n.store_dbe_refreshed_sidebar(), 'success');
	}

	disconnectConnection(connectionId: string) {
		const conn = this.getConnection(connectionId);
		if (!conn) return;
		conn.connected = false;
		conn.databasesLoaded = false;
		conn.databases = [];
		this.expandedNodes[`conn:${connectionId}`] = false;
		this.showToast(i18n.store_dbe_disconnected_conn({ name: conn.name }), 'info');
	}

	toggleNode(key: string) {
		this.expandedNodes[key] = !this.expandedNodes[key];
	}

	toggleConnectionNode(connectionId: string) {
		const key = `conn:${connectionId}`;
		const nextOpen = !this.expandedNodes[key];
		this.expandedNodes[key] = nextOpen;
		if (nextOpen) {
			const conn = this.getConnection(connectionId);
			if (conn && !conn.databasesLoaded && !conn.loadingDatabases) {
				void this.loadDatabases(connectionId);
			}
		}
	}

	toggleDatabaseNode(connectionId: string, dbName: string) {
		const key = `db:${connectionId}:${dbName}`;
		const nextOpen = !this.expandedNodes[key];
		this.expandedNodes[key] = nextOpen;
		if (nextOpen) {
			const tablesFolderKey = `folder:${connectionId}:${dbName}:tables`;
			if (this.expandedNodes[tablesFolderKey] === undefined) {
				this.expandedNodes[tablesFolderKey] = true;
			}
			const db = this.getDatabase(connectionId, dbName);
			if (db && !db.objectsLoaded && !db.loadingObjects) {
				void this.loadDatabaseObjects(connectionId, dbName);
			}
		}
	}

	toggleTableNode(connectionId: string, dbName: string, tableName: string) {
		const key = `tbl:${connectionId}:${dbName}:${tableName}`;
		const nextOpen = !this.expandedNodes[key];
		this.expandedNodes[key] = nextOpen;
		if (nextOpen) {
			const tbl = this.getTable(connectionId, dbName, tableName);
			if (tbl && !tbl.schemaLoaded && !tbl.loadingSchema) {
				void this.loadTableDetail(connectionId, dbName, tableName);
			}
		}
	}

	isNodeExpanded(key: string): boolean {
		return Boolean(this.expandedNodes[key]);
	}

	getConnection(connectionId: string): DbExplorerConnection | undefined {
		return this.connections.find((c) => c.id === connectionId);
	}

	getDatabase(connectionId: string, database: string): DbExplorerDatabase | undefined {
		return this.getConnection(connectionId)?.databases.find((d) => d.name === database);
	}

	getTable(connectionId: string, database: string, tableName: string): DbExplorerTable | undefined {
		return this.getDatabase(connectionId, database)?.tables.find((t) => t.name === tableName);
	}

	getView(connectionId: string, database: string, viewName: string): DbExplorerViewDef | undefined {
		return this.getDatabase(connectionId, database)?.views.find((v) => v.name === viewName);
	}

	openVisibleDbModal(connectionId: string) {
		this.visibleDbModal = { open: true, connectionId };
		const conn = this.getConnection(connectionId);
		if (conn && !conn.databasesLoaded && !conn.loadingDatabases) {
			void this.loadDatabases(connectionId);
		}
	}

	async saveVisibleDatabases(connectionId: string, visibleDatabases: string[]) {
		const conn = this.getConnection(connectionId);
		if (conn) {
			conn.visibleDatabases = [...visibleDatabases];
		}
		try {
			await this.postExplorer({
				action: 'save_visible_dbs',
				connectionId,
				visibleDatabases
			});
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_save_visible_dbs(),
				'error'
			);
		}
	}

	getPendingCount(tab: DbExplorerTab): number {
		let cellCount = 0;
		for (const rowMap of Object.values(tab.cellEdits)) {
			cellCount += Object.keys(rowMap).length;
		}
		return cellCount + tab.insertedRows.length + tab.deletedRowKeys.length;
	}

	hasUnsavedChanges(tab: DbExplorerTab): boolean {
		return this.getPendingCount(tab) > 0 || (tab.inTransaction && tab.txStatementsCount > 0);
	}

	private createBaseTab(
		partial: Partial<DbExplorerTab> &
			Pick<DbExplorerTab, 'id' | 'kind' | 'title' | 'connectionId' | 'database' | 'objectName'>
	): DbExplorerTab {
		return {
			whereClause: '',
			orderByClause: '',
			page: 1,
			pageSize: 25,
			loading: false,
			result: null,
			error: null,
			columnOrder: [],
			columnWidths: {},
			hiddenColumns: [],
			selectedCell: null,
			selectedRowKeys: [],
			selectedColumns: [],
			cellEdits: {},
			insertedRows: [],
			deletedRowKeys: [],
			autoCommit: true,
			inTransaction: false,
			txSessionId: null,
			txStatementsCount: 0,
			sql: '',
			lastExecutedSql: '',
			consoleResultTab: 'results',
			consoleMessages: [],
			consoleAffectedRows: null,
			...partial
		};
	}

	persistTabsToStorage(workspaceId = this.activeWorkspaceId, immediate = false) {
		const wsKey = workspaceId || '__default__';
		const payload: PersistedDbExplorerTabsState = {
			tabs: this.tabs.map((t) => ({
				id: t.id,
				kind: t.kind,
				title: t.title,
				connectionId: t.connectionId,
				database: t.database,
				objectName: t.objectName,
				customFromId: t.customFromId,
				whereClause: t.whereClause,
				orderByClause: t.orderByClause,
				pageSize: t.pageSize,
				sql: t.sql,
				consoleSavedQueryId: t.consoleSavedQueryId
			})),
			activeTabId: this.activeTabId
		};
		const serialized = JSON.stringify(payload);
		if (this.lastSavedTabsJson.get(wsKey) === serialized) return;
		this.lastSavedTabsJson.set(wsKey, serialized);
		this.persistedTabsByWorkspace[wsKey] = payload;

		if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
		const existingTimer = this.saveTabsTimers.get(wsKey);
		if (existingTimer) {
			clearTimeout(existingTimer);
			this.saveTabsTimers.delete(wsKey);
		}
		const send = () => {
			void this.postExplorer({
				action: 'save_tabs',
				workspaceKey: wsKey,
				state: payload
			}).catch(() => {
				// Ignore transient state save errors
			});
		};
		if (immediate) {
			send();
		} else {
			const timer = setTimeout(() => {
				this.saveTabsTimers.delete(wsKey);
				send();
			}, 250);
			this.saveTabsTimers.set(wsKey, timer);
		}
	}

	private restoreTabsForWorkspace(workspaceId: string) {
		const wsKey = workspaceId || '__default__';
		if (this.restoredWorkspaces.has(wsKey)) return;
		this.restoredWorkspaces.add(wsKey);
		if (this.tabs.length > 0) return;
		try {
			const parsed = this.persistedTabsByWorkspace[wsKey];
			if (!parsed || !Array.isArray(parsed.tabs)) return;

			const connIds = new Set(this.connections.map((c) => c.id));
			const customFromIds = new Set(this.customFroms.map((cf) => cf.id));
			const restored: DbExplorerTab[] = [];
			const seenIds = new Set<string>();

			for (const item of parsed.tabs) {
				if (!item || typeof item !== 'object') continue;
				const kind = item.kind;
				if (kind !== 'table' && kind !== 'view' && kind !== 'custom_from' && kind !== 'console') {
					continue;
				}
				const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : makeId('tab');
				if (seenIds.has(id)) continue;

				const connectionId = typeof item.connectionId === 'string' ? item.connectionId : '';
				const database = typeof item.database === 'string' ? item.database : '';
				const objectName = typeof item.objectName === 'string' ? item.objectName : '';
				const title = typeof item.title === 'string' && item.title.trim() ? item.title : objectName || 'Tab';

				if (kind === 'table' || kind === 'view') {
					if (!connectionId || !database || !objectName) continue;
					if (connIds.size > 0 && !connIds.has(connectionId)) continue;
				} else if (kind === 'custom_from') {
					if (!item.customFromId || !customFromIds.has(item.customFromId)) continue;
				} else if (kind === 'console') {
					if (connectionId && connIds.size > 0 && !connIds.has(connectionId)) continue;
				}

				seenIds.add(id);
				restored.push(
					this.createBaseTab({
						id,
						kind,
						title,
						connectionId,
						database,
						objectName,
						customFromId: item.customFromId,
						whereClause: typeof item.whereClause === 'string' ? item.whereClause : '',
						orderByClause: typeof item.orderByClause === 'string' ? item.orderByClause : '',
						pageSize:
							typeof item.pageSize === 'number' && [25, 50, 100, 250].includes(item.pageSize)
								? item.pageSize
								: 25,
						sql: typeof item.sql === 'string' ? item.sql : '',
						consoleSavedQueryId:
							typeof item.consoleSavedQueryId === 'string' ? item.consoleSavedQueryId : undefined
					})
				);
			}

			if (restored.length > 0) {
				this.tabs = restored;
				const savedActive =
					typeof parsed.activeTabId === 'string' && restored.some((t) => t.id === parsed.activeTabId)
						? parsed.activeTabId
						: restored[0].id;
				this.activeTabId = savedActive;
				this.lastSavedTabsJson.set(
					wsKey,
					JSON.stringify({
						tabs: restored.map((t) => ({
							id: t.id,
							kind: t.kind,
							title: t.title,
							connectionId: t.connectionId,
							database: t.database,
							objectName: t.objectName,
							customFromId: t.customFromId,
							whereClause: t.whereClause,
							orderByClause: t.orderByClause,
							pageSize: t.pageSize,
							sql: t.sql,
							consoleSavedQueryId: t.consoleSavedQueryId
						})),
						activeTabId: savedActive
					})
				);
			}
		} catch {
			// ignore corrupt state payload
		}
	}

	selectTab(tabId: string) {
		const wasActive = this.activeTabId === tabId;
		this.activeTabId = tabId;
		if (wasActive) return;
		const tab = this.tabs.find((t) => t.id === tabId);
		if (
			tab &&
			(tab.kind === 'table' || tab.kind === 'view' || tab.kind === 'custom_from') &&
			!tab.result &&
			!tab.loading
		) {
			void this.runTabQuery(tab.id);
		}
	}

	async openTableTab(
		connectionId: string,
		database: string,
		tableName: string,
		opts?: { whereClause?: string }
	) {
		const existing = this.tabs.find(
			(t) =>
				t.kind === 'table' &&
				t.connectionId === connectionId &&
				t.database === database &&
				t.objectName === tableName
		);
		if (existing) {
			this.activeTabId = existing.id;
			if (opts?.whereClause !== undefined) {
				existing.whereClause = opts.whereClause;
				existing.page = 1;
				await this.runTabQuery(existing.id, true);
			} else if (!existing.result && !existing.loading) {
				await this.runTabQuery(existing.id);
			}
			return;
		}

		const tab = this.createBaseTab({
			id: makeId('tab'),
			kind: 'table',
			title: tableName,
			connectionId,
			database,
			objectName: tableName,
			whereClause: opts?.whereClause ?? ''
		});
		this.tabs.push(tab);
		this.activeTabId = tab.id;
		await this.runTabQuery(tab.id);
	}

	async fetchForeignKeyRecord(opts: {
		connectionId: string;
		database: string;
		refTable: string;
		refColumn: string;
		value: unknown;
		txSessionId?: string | null;
	}): Promise<DbExplorerGridResult> {
		const conn = this.getConnection(opts.connectionId);
		const engine = conn?.engine ?? 'postgres';
		const quotedCol = quoteObjName(opts.refColumn, engine);
		const whereClause =
			opts.value === null || opts.value === undefined
				? `${quotedCol} IS NULL`
				: `${quotedCol} = ${formatSqlLiteral(opts.value)}`;
		const res = await this.postExplorer<{ ok: boolean; result: DbExplorerGridResult }>({
			action: 'query_data',
			connectionId: opts.connectionId,
			database: opts.database,
			kind: 'table',
			objectName: opts.refTable,
			whereClause,
			page: 1,
			pageSize: 5,
			txSessionId: opts.txSessionId || null
		});
		return res.result;
	}

	async openViewTab(connectionId: string, database: string, viewName: string) {
		const existing = this.tabs.find(
			(t) =>
				t.kind === 'view' &&
				t.connectionId === connectionId &&
				t.database === database &&
				t.objectName === viewName
		);
		if (existing) {
			this.activeTabId = existing.id;
			if (!existing.result && !existing.loading) {
				await this.runTabQuery(existing.id);
			}
			return;
		}
		const tab = this.createBaseTab({
			id: makeId('tab'),
			kind: 'view',
			title: viewName,
			connectionId,
			database,
			objectName: viewName
		});
		this.tabs.push(tab);
		this.activeTabId = tab.id;
		await this.runTabQuery(tab.id);
	}

	async openCustomFromTab(customFromId: string) {
		const cf = this.customFroms.find((c) => c.id === customFromId);
		if (!cf) return;
		const existing = this.tabs.find(
			(t) => t.kind === 'custom_from' && t.customFromId === customFromId
		);
		if (existing) {
			this.activeTabId = existing.id;
			if (!existing.result && !existing.loading) {
				await this.runTabQuery(existing.id);
			}
			return;
		}
		const tab = this.createBaseTab({
			id: makeId('tab'),
			kind: 'custom_from',
			title: cf.name,
			connectionId: cf.connectionId,
			database: cf.database,
			objectName: cf.name,
			customFromId: cf.id
		});
		this.tabs.push(tab);
		this.activeTabId = tab.id;
		await this.runTabQuery(tab.id);
	}

	openConsoleTab(opts?: {
		connectionId?: string;
		database?: string;
		sql?: string;
		title?: string;
		savedQueryId?: string;
		savedQuery?: DbExplorerSavedQuery;
	}) {
		const sq =
			opts?.savedQuery ??
			(opts?.savedQueryId
				? this.savedQueries.find((q) => q.id === opts.savedQueryId)
				: undefined);

		if (sq) {
			const existing = this.tabs.find(
				(t) => t.kind === 'console' && t.consoleSavedQueryId === sq.id
			);
			if (existing) {
				this.activeTabId = existing.id;
				return;
			}
		}

		const fallbackConn = this.workspaceConnections[0] ?? this.connections[0];
		const connId =
			sq?.connectionId || opts?.connectionId || this.activeTab?.connectionId || fallbackConn?.id || '';
		const conn = this.getConnection(connId);
		const dbName =
			sq?.database ||
			opts?.database ||
			(this.activeTab?.connectionId === connId ? this.activeTab.database : '') ||
			conn?.databases[0]?.name ||
			conn?.defaultDatabase ||
			'';
		const consoleNum = this.tabs.filter((t) => t.kind === 'console').length + 1;
		const firstTable = conn?.databases.find((d) => d.name === dbName)?.tables[0]?.name;
		const defaultSql =
			sq?.sql ??
			opts?.sql ??
			(firstTable
				? `-- ${conn?.name || 'Connection'} · ${dbName}\nSELECT *\nFROM ${firstTable}\nLIMIT 25;`
				: `-- ${conn?.name || 'Connection'}${dbName ? ` · ${dbName}` : ''}\nSELECT 1;`);

		const title = sq?.name || opts?.title || `Console ${consoleNum}`;
		const params: ExportQueryParam[] = sq?.params ? clonePlain(sq.params) : [];
		const paramValues: Record<string, string> = {};
		for (const p of params) {
			paramValues[p.name] = p.defaultValue ?? '';
		}
		const exportConfig: DbExplorerTabExportConfig = {
			format: sq?.format ?? 'xlsx',
			sheetField: sq?.sheetField ?? 'sheet',
			sheetName: sq?.sheetName || title,
			columnWidths: sq?.columnWidths ? clonePlain(sq.columnWidths) : [],
			timeoutMs: sq?.timeoutMs && sq.timeoutMs > 0 ? sq.timeoutMs : 30000,
			limit: sq?.limit !== undefined && sq.limit >= 0 ? sq.limit : 10000,
			defaultFilename:
				sq?.defaultFilename ||
				title
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, '_')
					.replace(/^_+|_+$/g, '') ||
				'query_export',
			...(sq?.zipConfig ? { zipConfig: clonePlain(sq.zipConfig) } : {})
		};

		const tab = this.createBaseTab({
			id: makeId('tab'),
			kind: 'console',
			title,
			connectionId: connId,
			database: dbName,
			objectName: title,
			sql: defaultSql,
			consoleSavedQueryId: sq?.id || opts?.savedQueryId,
			consoleParams: params,
			consoleParamValues: paramValues,
			exportConfig
		});
		this.tabs.push(tab);
		this.activeTabId = tab.id;

		if (conn && !conn.databasesLoaded && !conn.loadingDatabases) {
			void this.loadDatabases(conn.id).then((dbs) => {
				if (!tab.database && dbs[0]) {
					tab.database = dbs[0].name;
				}
			});
		}
	}

	private normalizeTableForSchemaEditor(
		table: DbExplorerTable,
		currentDatabase: string
	): DbExplorerTable {
		const copy = clonePlain(table);
		copy.indexes = copy.indexes.map((idx) => {
			const isPrimary =
				idx.isPrimary !== undefined
					? Boolean(idx.isPrimary)
					: idx.name === 'PRIMARY' || idx.name.endsWith('_pkey');
			const specs =
				idx.columnSpecs && idx.columnSpecs.length > 0
					? idx.columnSpecs.map((s) => ({ name: s.name, order: s.order || 'NONE' }))
					: idx.columns.map((name) => ({ name, order: 'NONE' as const }));
			return {
				...idx,
				isPrimary,
				unique: isPrimary ? true : idx.unique,
				columns: specs.map((s) => s.name),
				columnSpecs: specs
			};
		});
		copy.constraints = copy.constraints
			.filter((con) => con.kind !== 'PRIMARY KEY')
			.map((con) => {
				if (con.kind === 'FOREIGN KEY') {
					const existingMappings =
						con.fkMappings && con.fkMappings.length > 0
							? con.fkMappings
							: (con.columns.length > 0 ? con.columns : ['']).map((colName, i) => ({
									id: makeId('fkm'),
									column: colName,
									refDatabase: con.refDatabase || currentDatabase,
									refTable: con.refTable || '',
									refColumn: con.refColumns?.[i] || con.refColumns?.[0] || ''
								}));
					return {
						...con,
						refDatabase: con.refDatabase || currentDatabase,
						fkMappings: existingMappings
					};
				}
				return con;
			});
		return copy;
	}

	async openSchemaModal(connectionId: string, database: string, tableName?: string) {
		const isNew = !tableName;
		const conn = this.getConnection(connectionId);
		if (conn && !conn.databasesLoaded && !conn.loadingDatabases) {
			void this.loadDatabases(connectionId);
		}
		const db = this.getDatabase(connectionId, database);
		if (db && !db.objectsLoaded && !db.loadingObjects) {
			void this.loadDatabaseObjects(connectionId, database);
		}

		let existingTable = tableName ? this.getTable(connectionId, database, tableName) : undefined;
		if (tableName && (!existingTable || !existingTable.schemaLoaded)) {
			existingTable = await this.loadTableDetail(connectionId, database, tableName);
		}
		if (tableName && !existingTable) {
			this.showToast(i18n.store_dbe_err_load_schema_quoted({ table: tableName }), 'error');
			return;
		}

		// Lazily warm up referenced FK tables so referenced column dropdowns populate immediately
		if (existingTable) {
			for (const con of existingTable.constraints) {
				if (con.kind === 'FOREIGN KEY' && con.refTable) {
					const refDb = con.refDatabase || database;
					const refTbl = this.getTable(connectionId, refDb, con.refTable);
					if (!refTbl?.schemaLoaded) {
						void this.loadTableDetail(connectionId, refDb, con.refTable);
					}
				}
			}
		}

		const engineProfile = getSqlEngineProfile(conn?.engine);
		const rawDraft: DbExplorerTable = existingTable
			? this.normalizeTableForSchemaEditor(existingTable, database)
			: {
					name: 'new_table',
					schema: engineProfile.capabilities.supportsSchemaNamespace
						? engineProfile.defaultSchema
						: database,
					rowCountEstimate: 0,
					sizeLabel: '0 KB',
					columns: [
						{
							id: makeId('col'),
							name: 'id',
							type: engineProfile.id === 'sqlite' ? 'INTEGER' : 'bigint',
							nullable: false,
							primaryKey: true,
							autoIncrement: true,
							defaultValue: null,
							comment: 'Primary identifier'
						},
						{
							id: makeId('col'),
							name: 'created_at',
							type: engineProfile.defaultTimestampType,
							nullable: false,
							primaryKey: false,
							autoIncrement: false,
							defaultValue: engineProfile.defaultTimestampExpr
						}
					],
					indexes: [
						{
							id: makeId('idx'),
							name: engineProfile.defaultPrimaryKeyName('new_table'),
							type: 'BTREE',
							unique: true,
							isPrimary: true,
							columns: ['id'],
							columnSpecs: [{ name: 'id', order: 'NONE' }]
						}
					],
					constraints: [],
					properties: engineProfile.capabilities.supportsTableEngine
						? {
								engine: engineProfile.defaultTableEngine ?? 'InnoDB',
								charset: engineProfile.defaultEncoding,
								collation: engineProfile.defaultCollation,
								comment: ''
							}
						: { tablespace: engineProfile.id === 'postgres' ? 'pg_default' : '', comment: '' }
				};

		this.schemaModal = {
			open: true,
			connectionId,
			database,
			objectName: tableName || 'new_table',
			isNew,
			draft: rawDraft,
			original: existingTable ? clonePlain(rawDraft) : undefined,
			subTab: 'columns'
		};
	}

	hasUnsavedSchemaChanges(): boolean {
		const m = this.schemaModal;
		if (!m) return false;
		if (m.isNew) return true;
		if (!m.original) return false;
		return JSON.stringify($state.snapshot(m.draft)) !== JSON.stringify($state.snapshot(m.original));
	}

	closeSchemaModal(force = false) {
		const m = this.schemaModal;
		if (!m) return;
		if (!force && !m.isNew && this.hasUnsavedSchemaChanges()) {
			this.confirmModal = {
				title: i18n.store_dbe_confirm_discard_schema_title(),
				message: i18n.store_dbe_confirm_discard_schema_msg({ name: m.draft.name }),
				detail: i18n.store_dbe_confirm_discard_schema_detail(),
				confirmLabel: i18n.store_dbe_confirm_discard_close(),
				danger: true,
				onConfirm: () => {
					this.schemaModal = null;
					this.confirmModal = null;
				}
			};
			return;
		}
		this.schemaModal = null;
	}

	closeTab(tabId: string) {
		const idx = this.tabs.findIndex((t) => t.id === tabId);
		if (idx < 0) return;
		const tab = this.tabs[idx];

		const doClose = () => {
			if (tab.txSessionId) {
				const sid = tab.txSessionId;
				tab.txSessionId = null;
				void this.postQuery({ action: 'rollback', txSessionId: sid }).catch(() => {});
			}
			if (this.inspector.open && this.inspector.tabId === tabId) {
				this.inspector.open = false;
			}
			const currentIdx = this.tabs.findIndex((t) => t.id === tabId);
			if (currentIdx >= 0) {
				this.tabs.splice(currentIdx, 1);
				if (this.activeTabId === tabId) {
					this.activeTabId = this.tabs[Math.max(0, currentIdx - 1)]?.id ?? '';
				}
			}
		};

		if (this.hasUnsavedChanges(tab)) {
			this.confirmModal = {
				title: i18n.store_dbe_confirm_discard_tab_title(),
				message: i18n.store_dbe_confirm_discard_tab_msg({ title: tab.title }),
				detail: tab.txSessionId
					? i18n.store_dbe_confirm_discard_tab_detail_tx()
					: i18n.store_dbe_confirm_discard_tab_detail_local(),
				confirmLabel: i18n.store_dbe_confirm_discard_close(),
				danger: true,
				onConfirm: () => {
					doClose();
					this.confirmModal = null;
				}
			};
			return;
		}
		doClose();
	}

	reorderTab(fromTabId: string, toIndex: number): void {
		const fromIdx = this.tabs.findIndex((t) => t.id === fromTabId);
		if (fromIdx < 0) return;
		const clampedTo = Math.max(0, Math.min(this.tabs.length - 1, toIndex));
		if (fromIdx === clampedTo) return;
		const [moved] = this.tabs.splice(fromIdx, 1);
		this.tabs.splice(clampedTo, 0, moved);
		this.persistTabsToStorage();
	}

	stopTabQuery(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.loading) return;
		this.queryTokens.set(tabId, (this.queryTokens.get(tabId) ?? 0) + 1);
		const qid = this.activeQueryIds.get(tabId);
		if (qid) {
			this.activeQueryIds.delete(tabId);
			void this.postQuery({ action: 'cancel', queryId: qid }).catch(() => {});
		}
		tab.loading = false;
		const conn = this.getConnection(tab.connectionId);
		this.pushHistory({
			connectionId: tab.connectionId,
			connectionName: conn?.name || tab.connectionId,
			database: tab.database,
			sql:
				tab.kind === 'console'
					? (tab.consoleLastRawSql || tab.sql).trim()
					: `SELECT * FROM ${tab.objectName} (aborted)`,
			durationMs: 0,
			rowCount: 0,
			status: 'aborted',
			error: i18n.store_dbe_cancelled_by_user(),
			inTransaction: tab.inTransaction,
			source: tab.kind === 'console' ? 'console' : 'table'
		});
		this.showToast(i18n.store_dbe_cancel_requested(), 'info');
	}

	async countTabRows(tabId: string): Promise<void> {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.result || tab.countingRows) return;
		if (tab.kind !== 'table' && tab.kind !== 'view' && tab.kind !== 'custom_from') return;

		tab.countingRows = true;
		try {
			let customFromSql: string | undefined;
			if (tab.kind === 'custom_from') {
				const cf = this.customFroms.find((c) => c.id === tab.customFromId);
				if (!cf) throw new Error(i18n.store_dbe_err_cf_not_found({ name: tab.objectName }));
				customFromSql = cf.sql;
			}
			const res = await this.postExplorer<{
				ok: boolean;
				totalRows: number;
				totalPages: number;
				durationMs: number;
			}>({
				action: 'count_data',
				connectionId: tab.connectionId,
				database: tab.database,
				kind: tab.kind,
				objectName: tab.objectName,
				customFromSql,
				whereClause: tab.whereClause,
				page: tab.page,
				pageSize: tab.pageSize,
				txSessionId: tab.txSessionId || null
			});
			if (tab.result) {
				tab.result = {
					...tab.result,
					totalRows: res.totalRows,
					totalPages: res.totalPages,
					exactCount: true,
					hasMore: tab.page < res.totalPages
				};
			}
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_count_rows(),
				'error'
			);
		} finally {
			tab.countingRows = false;
		}
	}

	async runTabQuery(tabId: string, resetPage = false) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || (tab.kind !== 'table' && tab.kind !== 'view' && tab.kind !== 'custom_from')) return;

		if (resetPage) tab.page = 1;
		const token = (this.queryTokens.get(tabId) ?? 0) + 1;
		this.queryTokens.set(tabId, token);
		const queryId = makeId('q');
		this.activeQueryIds.set(tabId, queryId);

		tab.loading = true;
		tab.error = null;
		tab.consoleResultTab = 'results';

		const conn = this.getConnection(tab.connectionId);
		const startedAt = Date.now();

		try {
			let customFromSql: string | undefined;
			if (tab.kind === 'custom_from') {
				const cf = this.customFroms.find((c) => c.id === tab.customFromId);
				if (!cf) throw new Error(i18n.store_dbe_err_cf_not_found({ name: tab.objectName }));
				customFromSql = cf.sql;
			}

			const payload = await this.postExplorer<{ ok: boolean; result: DbExplorerGridResult }>({
				action: 'query_data',
				connectionId: tab.connectionId,
				database: tab.database,
				kind: tab.kind,
				objectName: tab.objectName,
				customFromSql,
				whereClause: tab.whereClause,
				orderByClause: tab.orderByClause,
				page: tab.page,
				pageSize: tab.pageSize,
				txSessionId: tab.txSessionId || null,
				queryId
			});

			if (this.queryTokens.get(tabId) !== token) return;

			const result = payload.result;
			tab.result = result;
			tab.page = result.page;
			if (conn) conn.connected = true;

			// Keep user's column order when columns match, otherwise sync
			const colNames = result.columns.map((c) => c.name);
			if (
				tab.columnOrder.length === 0 ||
				!colNames.every((n) => tab.columnOrder.includes(n)) ||
				tab.columnOrder.length !== colNames.length
			) {
				tab.columnOrder = colNames;
			}

			// Keep catalog table columns populated if they hadn't been expanded yet
			if (tab.kind === 'table' && !result.grouped && result.columns.length > 0) {
				const tbl = this.getTable(tab.connectionId, tab.database, tab.objectName);
				if (tbl && tbl.columns.length === 0) {
					tbl.columns = clonePlain(result.columns);
				}
			}

			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: result.generatedSql,
				durationMs: result.durationMs,
				rowCount: result.rows.length,
				status: 'ok',
				inTransaction: tab.inTransaction,
				source: 'table'
			});
		} catch (err) {
			if (this.queryTokens.get(tabId) !== token) return;
			const msg = err instanceof Error ? err.message : 'Query failed';
			tab.error = msg;
			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: `SELECT * FROM ${tab.objectName}${tab.whereClause ? ` WHERE ${tab.whereClause}` : ''}`,
				durationMs: Date.now() - startedAt,
				rowCount: 0,
				status: 'error',
				error: msg,
				inTransaction: tab.inTransaction,
				source: 'table'
			});
		} finally {
			if (this.activeQueryIds.get(tabId) === queryId) {
				this.activeQueryIds.delete(tabId);
			}
			if (this.queryTokens.get(tabId) === token) {
				tab.loading = false;
			}
		}
	}

	// ---------- Inline Editing & Structured Parameterized Row Mutations ----------

	stageCellEdit(tabId: string, rowKey: string, column: string, newValue: unknown) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.result?.editable) return;

		const inserted = tab.insertedRows.find((r) => r.__rowKey === rowKey);
		if (inserted) {
			if (newValue === undefined) {
				delete inserted[column];
			} else {
				inserted[column] = newValue;
			}
			return;
		}

		const origRow = tab.result.rows.find((r) => r.__rowKey === rowKey);
		if (!origRow) return;
		const origVal = origRow[column];

		if (!tab.cellEdits[rowKey]) tab.cellEdits[rowKey] = {};
		const same =
			(origVal === null && newValue === null) ||
			(origVal !== null && newValue !== null && String(origVal) === String(newValue));

		if (same) {
			delete tab.cellEdits[rowKey][column];
			if (Object.keys(tab.cellEdits[rowKey]).length === 0) {
				delete tab.cellEdits[rowKey];
			}
		} else {
			tab.cellEdits[rowKey][column] = { oldValue: origVal, newValue };
		}
	}

	revertCellEdit(tabId: string, rowKey: string, column: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.cellEdits[rowKey]) return;
		delete tab.cellEdits[rowKey][column];
		if (Object.keys(tab.cellEdits[rowKey]).length === 0) {
			delete tab.cellEdits[rowKey];
		}
	}

	addBlankRow(tabId: string, templateRow?: DbExplorerRowRecord) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.result?.editable) return;

		const key = makeId('newrow');
		const row: DbExplorerRowRecord = {
			__rowKey: key,
			__isNew: true
		};

		for (const c of tab.result.columns) {
			const hasDefault = Boolean(
				c.autoIncrement ||
					(c.defaultValue !== null && c.defaultValue !== undefined && c.defaultValue.trim() !== '')
			);
			if (templateRow && !c.autoIncrement) {
				if (templateRow[c.name] !== undefined) {
					row[c.name] = templateRow[c.name];
				}
			} else if (hasDefault) {
				// Omit key (undefined) so the grid displays <default> and INSERT omits it for DB evaluation
			} else {
				row[c.name] = c.nullable ? null : '';
			}
		}

		tab.insertedRows.unshift(row);
		const firstEditable = tab.result.columns.find((c) => !c.autoIncrement) ?? tab.result.columns[0];
		tab.selectedCell = { rowKey: key, column: firstEditable?.name || '' };
		tab.selectedRowKeys = [key];
		this.showToast(
			tab.autoCommit
				? i18n.store_dbe_new_row_autocommit()
				: i18n.store_dbe_new_row_tx(),
			'info'
		);
	}

	toggleDeleteSelectedRows(tabId: string, explicitKeys?: string[]) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.result?.editable) return;

		const keys =
			explicitKeys && explicitKeys.length > 0 ? [...explicitKeys] : [...tab.selectedRowKeys];
		if (keys.length === 0 && tab.selectedCell) {
			keys.push(tab.selectedCell.rowKey);
		}
		if (keys.length === 0) {
			this.showToast(i18n.store_dbe_select_rows_first(), 'info');
			return;
		}

		// DataGrip-style: stage/toggle deletion in red and wait for explicit Save
		for (const rk of keys) {
			const newIdx = tab.insertedRows.findIndex((r) => r.__rowKey === rk);
			if (newIdx >= 0) {
				tab.insertedRows.splice(newIdx, 1);
				continue;
			}
			if (tab.deletedRowKeys.includes(rk)) {
				tab.deletedRowKeys = tab.deletedRowKeys.filter((k) => k !== rk);
			} else {
				tab.deletedRowKeys = [...tab.deletedRowKeys, rk];
			}
		}
	}

	buildStagedStatements(tab: DbExplorerTab): string[] {
		if (tab.kind !== 'table' || !tab.result) return [];
		const pkCols = tab.result.primaryKeyColumns;
		const pageRows = tab.result.rows;
		const pendingStmts: string[] = [];

		const buildWhere = (row: DbExplorerRowRecord | undefined, fallbackKey: string): string => {
			if (row && pkCols.length > 0) {
				return pkCols.map((pk) => `${pk} = ${formatSqlLiteral(row[pk])}`).join(' AND ');
			}
			return `${pkCols[0] || 'id'} = ${formatSqlLiteral(fallbackKey)}`;
		};

		for (const [rowKey, edits] of Object.entries(tab.cellEdits)) {
			if (tab.deletedRowKeys.includes(rowKey)) continue;
			const target = pageRows.find((r) => r.__rowKey === rowKey);
			const sets = Object.entries(edits).map(
				([colName, change]) => `${colName} = ${formatSqlLiteral(change.newValue)}`
			);
			if (sets.length > 0) {
				pendingStmts.push(
					`UPDATE ${tab.objectName} SET ${sets.join(', ')} WHERE ${buildWhere(target, rowKey)};`
				);
			}
		}

		for (const ins of tab.insertedRows) {
			const cols = tab.result.columns.filter(
				(c) =>
					!(
						c.autoIncrement &&
						(ins[c.name] === null || ins[c.name] === undefined || ins[c.name] === '')
					)
			);
			const colNames = cols.map((c) => c.name);
			pendingStmts.push(
				`INSERT INTO ${tab.objectName} (${colNames.join(', ')}) VALUES (${colNames.map((c) => formatSqlLiteral(ins[c])).join(', ')});`
			);
		}

		for (const rk of tab.deletedRowKeys) {
			const target = pageRows.find((r) => r.__rowKey === rk);
			pendingStmts.push(`DELETE FROM ${tab.objectName} WHERE ${buildWhere(target, rk)};`);
		}

		return pendingStmts;
	}

	async commitTabChanges(
		tabId: string,
		opts?: { skipDeleteConfirm?: boolean; commitTxAfter?: boolean }
	): Promise<boolean> {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || tab.kind !== 'table' || !tab.result) return false;

		const pkCols = tab.result.primaryKeyColumns;
		const pageRows = tab.result.rows;

		const updates: Array<{ pkValues: Record<string, unknown>; changes: Record<string, unknown> }> = [];
		for (const [rowKey, edits] of Object.entries(tab.cellEdits)) {
			if (tab.deletedRowKeys.includes(rowKey)) continue;
			const target = pageRows.find((r) => r.__rowKey === rowKey);
			if (!target) continue;
			const pkValues: Record<string, unknown> = {};
			for (const pk of pkCols) pkValues[pk] = target[pk];
			const changes: Record<string, unknown> = {};
			for (const [colName, change] of Object.entries(edits)) {
				changes[colName] = change.newValue;
			}
			if (Object.keys(changes).length > 0) {
				updates.push({ pkValues, changes });
			}
		}

		const inserts: Record<string, unknown>[] = tab.insertedRows.map((ins) => {
			const clean: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(clonePlain(ins))) {
				if (k === '__rowKey' || k === '__isNew' || v === undefined) continue;
				clean[k] = v;
			}
			return clean;
		});

		const deletes: Record<string, unknown>[] = [];
		for (const rk of tab.deletedRowKeys) {
			const target = pageRows.find((r) => r.__rowKey === rk);
			if (!target) continue;
			const pkValues: Record<string, unknown> = {};
			for (const pk of pkCols) pkValues[pk] = target[pk];
			deletes.push(pkValues);
		}

		if (updates.length === 0 && inserts.length === 0 && deletes.length === 0) {
			if (tab.inTransaction) {
				await this.commitTransaction(tabId, { skipDeleteConfirm: true });
			}
			return true;
		}

		if (deletes.length > 0 && !opts?.skipDeleteConfirm) {
			const stmts = this.buildStagedStatements(tab);
			const totalCount = updates.length + inserts.length + deletes.length;
			const body = !tab.autoCommit ? `BEGIN;\n${stmts.join('\n')}\nCOMMIT;` : stmts.join('\n');
			this.confirmModal = {
				title:
					deletes.length === 1
						? i18n.store_dbe_confirm_save_deletes_title_one()
						: i18n.store_dbe_confirm_save_deletes_title_many({ count: deletes.length }),
				message:
					totalCount === 1 && deletes.length === 1
						? i18n.store_dbe_confirm_save_deletes_msg_one({ table: tab.objectName })
						: i18n.store_dbe_confirm_save_deletes_msg({
								total: totalCount,
								table: tab.objectName,
								deletes: deletes.length
							}),
				codeSnippet: body,
				confirmLabel: i18n.store_dbe_confirm_save_delete_btn(),
				danger: true,
				onConfirm: () => {
					this.confirmModal = null;
					if (opts?.commitTxAfter) {
						void this.commitTransaction(tabId, { skipDeleteConfirm: true });
					} else {
						void this.commitTabChanges(tabId, { skipDeleteConfirm: true });
					}
				}
			};
			return false;
		}

		const conn = this.getConnection(tab.connectionId);
		const startedAt = Date.now();
		tab.loading = true;
		try {
			const res = await this.postExplorer<{
				ok: boolean;
				statements: string[];
				affectedRows: number;
				durationMs: number;
				txSessionId: string | null;
				inTransaction: boolean;
			}>({
				action: 'mutate_rows',
				connectionId: tab.connectionId,
				database: tab.database,
				tableName: tab.objectName,
				txSessionId: tab.txSessionId || null,
				autoBeginTx: !tab.autoCommit,
				updates,
				inserts,
				deletes
			});

			tab.txSessionId = res.txSessionId;
			tab.inTransaction = res.inTransaction;
			if (tab.inTransaction) {
				tab.txStatementsCount += res.statements.length;
			}

			for (const sql of res.statements) {
				this.pushHistory({
					connectionId: tab.connectionId,
					connectionName: conn?.name || tab.connectionId,
					database: tab.database,
					sql,
					durationMs: res.durationMs,
					rowCount: res.affectedRows,
					status: 'ok',
					inTransaction: tab.inTransaction,
					source: 'table'
				});
			}

			tab.cellEdits = {};
			tab.insertedRows = [];
			tab.deletedRowKeys = [];
			tab.loading = false;

			await this.runTabQuery(tabId);
			this.showToast(
				tab.inTransaction
					? res.statements.length === 1
						? i18n.store_dbe_applied_tx_one()
						: i18n.store_dbe_applied_tx_many({ count: res.statements.length })
					: res.statements.length === 1
						? i18n.store_dbe_saved_changes_one({ affected: res.affectedRows })
						: i18n.store_dbe_saved_changes_many({
								count: res.statements.length,
								affected: res.affectedRows
							}),
				'success'
			);
			return true;
		} catch (err) {
			tab.loading = false;
			const msg = err instanceof Error ? err.message : i18n.store_dbe_err_save_rows();
			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: `-- Row mutation on ${tab.objectName}`,
				durationMs: Date.now() - startedAt,
				rowCount: 0,
				status: 'error',
				error: msg,
				inTransaction: tab.inTransaction,
				source: 'table'
			});
			this.showToast(msg, 'error');
			return false;
		}
	}

	revertTabChanges(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		const pending = this.getPendingCount(tab);
		if (pending === 0 && !tab.inTransaction) return;

		tab.cellEdits = {};
		tab.insertedRows = [];
		tab.deletedRowKeys = [];
		if (tab.inTransaction) {
			void this.rollbackTransaction(tabId);
		} else {
			this.showToast(
				pending === 1
					? i18n.store_dbe_reverted_one()
					: i18n.store_dbe_reverted_many({ count: pending }),
				'info'
			);
		}
	}

	// ---------- Real Persistent Transactions ----------

	toggleAutoCommit(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		if (!tab.autoCommit && (tab.inTransaction || this.getPendingCount(tab) > 0)) {
			this.showToast(i18n.store_dbe_err_autocommit_tx(), 'error');
			return;
		}
		tab.autoCommit = !tab.autoCommit;
		this.showToast(
			tab.autoCommit ? i18n.store_dbe_tx_mode_auto() : i18n.store_dbe_tx_mode_manual(),
			'info'
		);
	}

	async beginTransaction(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.connectionId) {
			this.showToast(i18n.store_dbe_select_conn_first(), 'error');
			return;
		}
		const conn = this.getConnection(tab.connectionId);
		try {
			const res = await this.postQuery<{
				ok: boolean;
				txSessionId: string;
				durationMs: number;
			}>({
				action: 'begin',
				connectionId: tab.connectionId,
				database: tab.database || undefined
			});
			tab.autoCommit = false;
			tab.inTransaction = true;
			tab.txSessionId = res.txSessionId;
			tab.txStatementsCount = 0;
			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: 'BEGIN TRANSACTION;',
				durationMs: res.durationMs,
				rowCount: 0,
				status: 'ok',
				inTransaction: true,
				source: 'transaction'
			});
			this.showToast(i18n.store_dbe_tx_started(), 'info');
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_start_tx(),
				'error'
			);
		}
	}

	async commitTransaction(tabId: string, opts?: { skipDeleteConfirm?: boolean }) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		if (this.getPendingCount(tab) > 0) {
			const ok = await this.commitTabChanges(tabId, {
				skipDeleteConfirm: opts?.skipDeleteConfirm,
				commitTxAfter: true
			});
			if (!ok) return;
		}
		const conn = this.getConnection(tab.connectionId);
		try {
			let durationMs = 0;
			if (tab.txSessionId) {
				const res = await this.postQuery<{ ok: boolean; durationMs: number }>({
					action: 'commit',
					txSessionId: tab.txSessionId
				});
				durationMs = res.durationMs;
			}
			tab.txSessionId = null;
			tab.inTransaction = false;
			tab.txStatementsCount = 0;
			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: 'COMMIT;',
				durationMs,
				rowCount: 0,
				status: 'ok',
				inTransaction: false,
				source: 'transaction'
			});
			this.showToast(i18n.store_dbe_tx_committed(), 'success');
			if (tab.kind === 'table') {
				await this.runTabQuery(tabId);
			}
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_commit_tx(),
				'error'
			);
		}
	}

	async rollbackTransaction(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		tab.cellEdits = {};
		tab.insertedRows = [];
		tab.deletedRowKeys = [];

		const conn = this.getConnection(tab.connectionId);
		try {
			let durationMs = 0;
			if (tab.txSessionId) {
				const res = await this.postQuery<{ ok: boolean; durationMs: number }>({
					action: 'rollback',
					txSessionId: tab.txSessionId
				});
				durationMs = res.durationMs;
			}
			tab.txSessionId = null;
			tab.inTransaction = false;
			tab.txStatementsCount = 0;
			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: 'ROLLBACK;',
				durationMs,
				rowCount: 0,
				status: 'ok',
				inTransaction: false,
				source: 'transaction'
			});
			this.showToast(i18n.store_dbe_tx_rolled_back(), 'info');
			if (tab.kind === 'table') {
				await this.runTabQuery(tabId);
			}
		} catch (err) {
			tab.txSessionId = null;
			tab.inTransaction = false;
			tab.txStatementsCount = 0;
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_rollback_tx(),
				'error'
			);
		}
	}

	// ---------- Real SQL Console Execution via /api/db/query ----------

	async reloadConsolePage(tabId: string, resetPage = false) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || tab.kind !== 'console') return;
		const sql = (tab.consoleLastRawSql || tab.sql).trim();
		if (!sql) return;
		await this.executeConsoleSql(tabId, sql, { resetPage });
	}

	async countConsoleRows(tabId: string): Promise<void> {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || tab.kind !== 'console' || !tab.result || tab.countingRows) return;
		const rawSql = (tab.consoleLastRawSql || tab.sql).trim();
		if (!rawSql) return;

		let typedParams: Record<string, unknown> | undefined;
		if (tab.consoleParams && tab.consoleParams.length > 0) {
			const out: Record<string, unknown> = {};
			for (const p of tab.consoleParams) {
				const raw = tab.consoleParamValues?.[p.name] ?? p.defaultValue ?? '';
				if (p.type === 'number') {
					const trimmed = String(raw).trim();
					out[p.name] = trimmed !== '' && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : null;
				} else if (p.type === 'date') {
					const trimmed = String(raw).trim();
					out[p.name] = trimmed !== '' ? trimmed : null;
				} else {
					out[p.name] = String(raw ?? '');
				}
			}
			typedParams = out;
		}

		tab.countingRows = true;
		try {
			const res = await this.postQuery<{
				ok: boolean;
				totalRows: number;
				totalPages: number;
				durationMs: number;
			}>({
				action: 'count',
				connectionId: tab.connectionId,
				database: tab.database || undefined,
				sql: rawSql,
				...(typedParams ? { params: typedParams } : {}),
				pageSize: tab.pageSize,
				txSessionId: tab.txSessionId || null
			});
			if (tab.result) {
				const hasMore = tab.page < res.totalPages;
				tab.consoleHasMore = hasMore;
				tab.result = {
					...tab.result,
					totalRows: res.totalRows,
					totalPages: res.totalPages,
					exactCount: true,
					hasMore
				};
			}
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_count_query_rows(),
				'error'
			);
		} finally {
			tab.countingRows = false;
		}
	}

	async explainConsoleSql(tabId: string, sqlOverride?: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || tab.kind !== 'console') return;
		if (!tab.connectionId) {
			this.showToast(i18n.store_dbe_select_conn_explain(), 'error');
			return;
		}

		const rawSql = (sqlOverride ?? tab.sql).trim();
		if (!rawSql) return;

		tab.explainOpen = true;
		tab.explainLoading = true;
		tab.explainError = null;

		let typedParams: Record<string, unknown> | undefined;
		if (tab.consoleParams && tab.consoleParams.length > 0) {
			const out: Record<string, unknown> = {};
			for (const p of tab.consoleParams) {
				const raw = tab.consoleParamValues?.[p.name] ?? p.defaultValue ?? '';
				if (p.type === 'number') {
					const trimmed = String(raw).trim();
					out[p.name] = trimmed !== '' && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : null;
				} else if (p.type === 'date') {
					const trimmed = String(raw).trim();
					out[p.name] = trimmed !== '' ? trimmed : null;
				} else {
					out[p.name] = String(raw ?? '');
				}
			}
			typedParams = out;
		}

		try {
			const res = await this.postQuery<{ ok: boolean; explain: DbExplainResult }>({
				action: 'explain',
				connectionId: tab.connectionId,
				database: tab.database || undefined,
				sql: rawSql,
				...(typedParams ? { params: typedParams } : {})
			});
			tab.explainResult = res.explain;
		} catch (err) {
			tab.explainError = err instanceof Error ? err.message : i18n.store_dbe_err_explain_sql();
		} finally {
			tab.explainLoading = false;
		}
	}

	async executeConsoleSql(
		tabId: string,
		sqlOverride?: string,
		opts?: { resetPage?: boolean }
	) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || tab.kind !== 'console') return;
		if (!tab.connectionId) {
			this.showToast(i18n.store_dbe_select_conn_run_sql(), 'error');
			return;
		}

		const rawSql = (sqlOverride ?? tab.sql).trim();
		if (!rawSql) return;

		if (opts?.resetPage !== false) {
			tab.page = 1;
		}
		tab.consoleLastRawSql = rawSql;

		const { sql: sqlToRun, autoLimited } = applyConsoleAutoLimit(rawSql, tab.page, tab.pageSize);

		const token = (this.queryTokens.get(tabId) ?? 0) + 1;
		this.queryTokens.set(tabId, token);
		const queryId = makeId('q');
		this.activeQueryIds.set(tabId, queryId);

		tab.loading = true;
		tab.error = null;
		tab.consoleResultTab = 'results';

		const conn = this.getConnection(tab.connectionId);
		const startedAt = Date.now();

		let typedParams: Record<string, unknown> | undefined;
		if (tab.consoleParams && tab.consoleParams.length > 0) {
			const out: Record<string, unknown> = {};
			for (const p of tab.consoleParams) {
				const raw = tab.consoleParamValues?.[p.name] ?? p.defaultValue ?? '';
				if (p.type === 'number') {
					const trimmed = String(raw).trim();
					out[p.name] = trimmed !== '' && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : null;
				} else if (p.type === 'date') {
					const trimmed = String(raw).trim();
					out[p.name] = trimmed !== '' ? trimmed : null;
				} else {
					out[p.name] = String(raw ?? '');
				}
			}
			typedParams = out;
		}

		try {
			const res = await this.postQuery<GeneralQueryApiResponse>({
				action: 'execute',
				connectionId: tab.connectionId,
				database: tab.database || undefined,
				sql: sqlToRun,
				...(typedParams ? { params: typedParams } : {}),
				txSessionId: tab.txSessionId || null,
				autoBeginTx: !tab.autoCommit,
				queryId
			});

			if (this.queryTokens.get(tabId) !== token) return;

			if (conn) conn.connected = true;

			const prevInTx = tab.inTransaction;
			tab.txSessionId = res.txSessionId;
			tab.inTransaction = res.inTransaction;
			if (!res.inTransaction) {
				tab.txStatementsCount = 0;
			} else if (prevInTx || !/^(BEGIN|START\s+TRANSACTION)\b/i.test(sqlToRun)) {
				tab.txStatementsCount += res.statementsExecuted;
			}

			const normalizedSql = sqlToRun.endsWith(';') ? sqlToRun : `${sqlToRun};`;
			tab.lastExecutedSql =
				tab.inTransaction && tab.txStatementsCount > 0
					? `-- Executed inside active transaction (statement #${tab.txStatementsCount})\n${normalizedSql}`
					: normalizedSql;

			tab.consoleMessages = [
				{
					level: 'info' as const,
					text:
						tab.inTransaction && tab.txStatementsCount > 0
							? `[TX #${tab.txStatementsCount}] ${res.message}`
							: res.message,
					time: nowTimeLabel()
				},
				...tab.consoleMessages
			].slice(0, 60);

			if (res.hasResultSet) {
				const hasMore = autoLimited && res.rows.length > tab.pageSize;
				const displayRows = hasMore ? res.rows.slice(0, tab.pageSize) : res.rows;
				const pageOffset = autoLimited ? (tab.page - 1) * tab.pageSize : 0;
				const totalRows = autoLimited ? pageOffset + displayRows.length : displayRows.length;
				const totalPages = autoLimited ? (hasMore ? tab.page + 1 : tab.page) : 1;

				tab.consoleAutoPaginated = autoLimited;
				tab.consoleHasMore = autoLimited ? hasMore : undefined;
				tab.result = {
					columns: res.columns,
					rows: displayRows,
					totalRows,
					page: autoLimited ? tab.page : 1,
					pageSize: autoLimited ? tab.pageSize : Math.max(25, displayRows.length),
					totalPages,
					hasMore: autoLimited ? hasMore : false,
					exactCount: !autoLimited || !hasMore,
					durationMs: res.durationMs,
					generatedSql: normalizedSql,
					editable: false,
					readOnlyReason: 'SQL console results are read-only',
					primaryKeyColumns: [],
					grouped: false
				};
				tab.consoleResultTab = 'results';
				tab.columnOrder = res.columns.map((c) => c.name);
			} else {
				tab.consoleAutoPaginated = false;
				tab.consoleHasMore = undefined;
				tab.result = null;
				tab.consoleResultTab = 'messages';
			}
			tab.consoleAffectedRows = res.affectedRows;

			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: sqlToRun,
				durationMs: res.durationMs,
				rowCount: res.affectedRows,
				status: 'ok',
				inTransaction: tab.inTransaction,
				source: 'console'
			});

			// If user executed DDL in the SQL console, refresh cached objects for that DB
			if (res.ddlExecuted && tab.database) {
				const db = this.getDatabase(tab.connectionId, tab.database);
				if (db?.objectsLoaded) {
					void this.loadDatabaseObjects(tab.connectionId, tab.database, true);
				}
			}
		} catch (err) {
			if (this.queryTokens.get(tabId) !== token) return;
			const msg = err instanceof Error ? err.message : 'SQL execution failed';
			tab.error = msg;
			tab.lastExecutedSql = sqlToRun;
			tab.consoleMessages = [
				{
					level: 'error' as const,
					text: tab.inTransaction
						? `ERROR: ${msg} (Transaction still active — rollback to clear)`
						: `ERROR: ${msg}`,
					time: nowTimeLabel()
				},
				...tab.consoleMessages
			].slice(0, 60);
			tab.consoleResultTab = 'messages';

			this.pushHistory({
				connectionId: tab.connectionId,
				connectionName: conn?.name || tab.connectionId,
				database: tab.database,
				sql: sqlToRun,
				durationMs: Date.now() - startedAt,
				rowCount: 0,
				status: 'error',
				error: msg,
				inTransaction: tab.inTransaction,
				source: 'console'
			});
		} finally {
			if (this.activeQueryIds.get(tabId) === queryId) {
				this.activeQueryIds.delete(tabId);
			}
			if (this.queryTokens.get(tabId) === token) {
				tab.loading = false;
			}
		}
	}

	// ---------- SQL Preview for Table Explorer ----------

	buildTablePreviewSql(tabId: string): string {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return '-- No active tab.';

		const sections: string[] = [];
		if (tab.result?.generatedSql) {
			sections.push(`-- Current SELECT query\n${tab.result.generatedSql}`);
		}

		if (tab.kind === 'table' && tab.result) {
			const pendingStmts = this.buildStagedStatements(tab);
			if (pendingStmts.length > 0) {
				const body = !tab.autoCommit
					? `BEGIN;\n${pendingStmts.join('\n')}\nCOMMIT;`
					: pendingStmts.join('\n');
				sections.push(
					`-- Staged changes (${pendingStmts.length} statement${pendingStmts.length === 1 ? '' : 's'} queued)\n${body}`
				);
			}
		}

		return sections.join('\n\n') || '-- No SQL generated yet.';
	}

	ensureTabExportConfig(tab: DbExplorerTab): DbExplorerTabExportConfig {
		if (!tab.exportConfig) {
			const baseName = tab.objectName || tab.title || 'query_export';
			const slug =
				baseName
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, '_')
					.replace(/^_+|_+$/g, '') || 'query_export';
			tab.exportConfig = {
				format: 'xlsx',
				sheetField: 'sheet',
				sheetName: baseName,
				columnWidths: [],
				timeoutMs: 30000,
				limit: 10000,
				defaultFilename: slug
			};
		}
		return tab.exportConfig;
	}

	getTabColumnSummary(tab: DbExplorerTab): {
		all: string[];
		visible: string[];
		hiddenCount: number;
		hasCustomOrder: boolean;
	} {
		const rawCols = tab.result?.columns ?? [];
		if (rawCols.length === 0) {
			return { all: [], visible: [], hiddenCount: 0, hasCustomOrder: false };
		}
		const rawNames = rawCols.map((c) => c.name);
		let ordered: string[];
		if (tab.columnOrder.length === 0) {
			ordered = rawNames;
		} else {
			const rawSet = new Set(rawNames);
			ordered = tab.columnOrder.filter((n) => rawSet.has(n));
			for (const n of rawNames) {
				if (!ordered.includes(n)) ordered.push(n);
			}
		}
		const hasCustomOrder = ordered.some((n, idx) => n !== rawNames[idx]);
		const hiddenSet = new Set(tab.hiddenColumns ?? []);
		const visible = hiddenSet.size > 0 ? ordered.filter((n) => !hiddenSet.has(n)) : ordered;
		const effectiveVisible = visible.length > 0 ? visible : ordered;
		const hiddenCount = ordered.length - effectiveVisible.length;
		return { all: ordered, visible: effectiveVisible, hiddenCount, hasCustomOrder };
	}

	buildExportQueryForTab(
		tabId: string,
		sqlOverride?: string,
		opts?: { includeAllColumns?: boolean }
	): {
		query: ExportQueryDefinition;
		paramValues: Record<string, string>;
	} | null {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return null;

		const cfg = this.ensureTabExportConfig(tab);
		const slugify = (raw: string) =>
			raw
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
				.replace(/^_+|_+$/g, '') || 'query_export';

		if (tab.kind === 'console') {
			const sql = (sqlOverride ?? (tab.sql.trim() || tab.lastExecutedSql?.trim() || '')).trim();
			if (!sql) return null;
			const params = tab.consoleParams ? clonePlain(tab.consoleParams) : [];
			const paramValues: Record<string, string> = {};
			for (const p of params) {
				paramValues[p.name] = tab.consoleParamValues?.[p.name] ?? p.defaultValue ?? '';
			}
			return {
				query: {
					id: tab.consoleSavedQueryId || `tab_${tab.id}`,
					workspaceId:
						this.activeWorkspaceId && this.activeWorkspaceId !== '__default__'
							? this.activeWorkspaceId
							: undefined,
					name: tab.title || 'Console Query',
					connectionId: tab.connectionId,
					database: tab.database || undefined,
					sql,
					params,
					columnWidths: clonePlain(cfg.columnWidths),
					sheetField: cfg.sheetField,
					sheetName: cfg.sheetName || tab.title || 'Sheet1',
					format: cfg.format,
					timeoutMs: cfg.timeoutMs,
					limit: cfg.limit,
					defaultFilename: cfg.defaultFilename || slugify(tab.title || 'console_query'),
					...(cfg.zipConfig ? { zipConfig: clonePlain(cfg.zipConfig) } : {})
				},
				paramValues
			};
		}

		const conn = this.getConnection(tab.connectionId);
		const engine = conn?.engine ?? 'postgres';
		let baseSql = '';
		if (tab.result?.generatedSql) {
			baseSql = tab.result.generatedSql
				.trim()
				.replace(/;\s*$/, '')
				.replace(/\s+LIMIT\s+\d+(?:\s+OFFSET\s+\d+)?\s*$/i, '')
				.trim();
		} else {
			const target = quoteObjName(tab.objectName, engine);
			const clauses: string[] = [];
			if (tab.whereClause.trim()) clauses.push(`WHERE ${tab.whereClause.trim()}`);
			if (tab.orderByClause.trim()) clauses.push(`ORDER BY ${tab.orderByClause.trim()}`);
			baseSql = `SELECT *\nFROM ${target}${clauses.length > 0 ? `\n${clauses.join('\n')}` : ''}`;
		}

		let sql = baseSql;
		if (sql && !opts?.includeAllColumns && !sqlOverride) {
			const { visible, hiddenCount, hasCustomOrder } = this.getTabColumnSummary(tab);
			if (visible.length > 0 && (hiddenCount > 0 || hasCustomOrder)) {
				const quotedCols = visible.map((c) => quoteColName(c, engine)).join(', ');
				if (tab.kind !== 'custom_from' && /^SELECT\s+\*\s+FROM\b/i.test(baseSql)) {
					sql = baseSql.replace(/^SELECT\s+\*/i, `SELECT ${quotedCols}`);
				} else {
					sql = `SELECT ${quotedCols}\nFROM (\n${baseSql}\n) AS _export_src`;
				}
			}
		}

		if (!sql) return null;
		const name = tab.objectName || tab.title;
		return {
			query: {
				id: `tab_${tab.id}`,
				workspaceId:
					this.activeWorkspaceId && this.activeWorkspaceId !== '__default__'
						? this.activeWorkspaceId
						: undefined,
				name,
				connectionId: tab.connectionId,
				database: tab.database || undefined,
				sql,
				params: [],
				columnWidths: clonePlain(cfg.columnWidths),
				sheetField: cfg.sheetField,
				sheetName: cfg.sheetName || name,
				format: cfg.format,
				timeoutMs: cfg.timeoutMs,
				limit: cfg.limit,
				defaultFilename: cfg.defaultFilename || slugify(name),
				...(cfg.zipConfig ? { zipConfig: clonePlain(cfg.zipConfig) } : {})
			},
			paramValues: {}
		};
	}

	async uploadCopyScript(filename: string, content: string): Promise<DbExplorerCopyScript | null> {
		try {
			const res = await this.postExplorer<{ ok: boolean; item: DbExplorerCopyScript }>({
				action: 'save_copy_script',
				filename,
				content
			});
			const item = res.item;
			const idx = this.copyScripts.findIndex((s) => s.filename === item.filename);
			if (idx >= 0) {
				this.copyScripts[idx] = item;
			} else {
				this.copyScripts = [...this.copyScripts, item].sort((a, b) => a.name.localeCompare(b.name));
			}
			this.setCopyFormat(toCustomCopyFormatId(item.filename));
			this.showToast(i18n.store_dbe_uploaded_script({ name: item.name }), 'success');
			return item;
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_upload_script(),
				'error'
			);
			return null;
		}
	}

	setCopyFormat(format: string): void {
		const next = format.trim() || 'csv';
		this.selectedCopyFormat = next;
		this.onCopyFormatChange?.(next);
	}

	setSchemaSqlPreview(height: number, collapsed: boolean): void {
		const normalized = Number.isFinite(height) ? Math.max(96, Math.min(480, Math.round(height))) : 176;
		this.schemaSqlPreviewHeight = normalized;
		this.schemaSqlPreviewCollapsed = collapsed;
		this.onSchemaSqlPreviewChange?.(normalized, collapsed);
	}

	async deleteCopyScript(filename: string): Promise<void> {
		try {
			await this.postExplorer({ action: 'delete_copy_script', filename });
			const removed = this.copyScripts.find((s) => s.filename === filename);
			this.copyScripts = this.copyScripts.filter((s) => s.filename !== filename);
			if (this.selectedCopyFormat === toCustomCopyFormatId(filename)) {
				this.setCopyFormat('csv');
			}
			this.showToast(
				i18n.store_dbe_removed_script({ name: removed?.name ?? filename }),
				'info'
			);
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_remove_script(),
				'error'
			);
		}
	}

	openSqlPreviewModal(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		const conn = this.getConnection(tab.connectionId);
		this.ddlModal = {
			open: true,
			title: i18n.store_dbe_sql_preview_title({ title: tab.title }),
			subtitle: `${conn?.name || tab.connectionId} / ${tab.database}`,
			sql: this.buildTablePreviewSql(tabId),
			connectionId: tab.connectionId,
			database: tab.database
		};
	}

	// ---------- Real Schema & Database DDL via /api/db/query ----------

	cancelSchemaApply() {
		const modal = this.schemaModal;
		const active = this.schemaApplyState;
		if (!modal || !modal.applying || !active) return;

		this.schemaApplyState = null;
		modal.applying = false;
		active.controller.abort();
		void this.postQuery({ action: 'cancel', queryId: active.queryId }).catch(() => {});

		const conn = this.getConnection(modal.connectionId);
		this.pushHistory({
			connectionId: modal.connectionId,
			connectionName: conn?.name || modal.connectionId,
			database: modal.database,
			sql: active.sql,
			durationMs: Date.now() - active.startedAt,
			rowCount: 0,
			status: 'aborted',
			error: i18n.store_dbe_cancelled_by_user(),
			source: 'ddl'
		});
		this.showToast(i18n.store_dbe_cancel_requested(), 'info');
	}

	async applySchemaModal() {
		const modal = this.schemaModal;
		if (!modal || modal.applying) return;
		const conn = this.getConnection(modal.connectionId);
		if (!conn) return;

		const draft = clonePlain(modal.draft);
		modal.error = null;
		const name = draft.name.trim();
		if (!name) {
			modal.error = i18n.store_dbe_err_table_name_req();
			this.showToast(modal.error, 'error');
			return;
		}
		if (draft.columns.length === 0) {
			modal.error = i18n.store_dbe_err_table_col_req();
			this.showToast(modal.error, 'error');
			return;
		}
		draft.name = name;
		draft.indexes = draft.indexes.map((idx) => {
			const cleanSpecs = (
				idx.columnSpecs ?? idx.columns.map((c) => ({ name: c, order: 'NONE' as const }))
			).filter((s) => Boolean(s.name?.trim()));
			return {
				...idx,
				columnSpecs: cleanSpecs,
				columns: cleanSpecs.map((s) => s.name)
			};
		});
		draft.constraints = draft.constraints.map((con) => ({
			...con,
			columns: con.columns.filter((c) => Boolean(c?.trim()))
		}));

		const sql = modal.isNew
			? generateTableDdl(draft, conn.engine, modal.database)
			: generateAlterTableDdl(modal.original!, draft, conn.engine, modal.database).sql;

		if (
			!sql.trim() ||
			sql.trim().startsWith('-- No pending schema changes') ||
			sql.trim().startsWith('-- No schema changes')
		) {
			this.showToast(i18n.store_dbe_no_ddl_changes(), 'info');
			return;
		}

		const startedAt = Date.now();
		const token = ++this.schemaApplySeq;
		const queryId = `ddl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const controller = new AbortController();
		this.schemaApplyState = { token, queryId, controller, sql, startedAt };
		modal.applying = true;

		try {
			const res = await this.postQuery<GeneralQueryApiResponse>(
				{
					action: 'execute',
					connectionId: modal.connectionId,
					database: modal.database,
					sql,
					queryId
				},
				{ signal: controller.signal }
			);
			if (this.schemaApplyState?.token !== token) return;

			const previousName = modal.objectName;
			// Refresh real objects & table detail from DB so local state matches server truth
			await this.loadDatabaseObjects(modal.connectionId, modal.database, true);
			const refreshedTable = await this.loadTableDetail(
				modal.connectionId,
				modal.database,
				name,
				true
			);
			if (this.schemaApplyState?.token !== token) return;

			if (!modal.isNew && previousName !== name) {
				for (const t of this.tabs) {
					if (
						t.kind === 'table' &&
						t.connectionId === modal.connectionId &&
						t.database === modal.database &&
						t.objectName === previousName
					) {
						t.objectName = name;
						t.title = name;
					}
				}
			}

			const syncedDraft = refreshedTable
				? this.normalizeTableForSchemaEditor(refreshedTable, modal.database)
				: draft;

			modal.isNew = false;
			modal.objectName = name;
			modal.original = clonePlain(syncedDraft);
			modal.draft = clonePlain(syncedDraft);

			const openTableTab = this.tabs.find(
				(t) =>
					t.kind === 'table' &&
					t.connectionId === modal.connectionId &&
					t.database === modal.database &&
					t.objectName === name
			);
			if (openTableTab) {
				void this.runTabQuery(openTableTab.id);
			}

			this.pushHistory({
				connectionId: modal.connectionId,
				connectionName: conn.name,
				database: modal.database,
				sql,
				durationMs: res.durationMs,
				rowCount: 0,
				status: 'ok',
				source: 'ddl'
			});
			this.schemaModal = null;
			this.showToast(i18n.store_dbe_schema_applied({ name }), 'success');
		} catch (err) {
			if (this.schemaApplyState?.token !== token || controller.signal.aborted) {
				return;
			}
			const msg = err instanceof Error ? err.message : i18n.store_dbe_err_apply_ddl();
			modal.error = msg;
			this.pushHistory({
				connectionId: modal.connectionId,
				connectionName: conn.name,
				database: modal.database,
				sql,
				durationMs: Date.now() - startedAt,
				rowCount: 0,
				status: 'error',
				error: msg,
				source: 'ddl'
			});
			this.showToast(msg, 'error');
		} finally {
			if (this.schemaApplyState?.token === token) {
				this.schemaApplyState = null;
			}
			modal.applying = false;
		}
	}

	// Database CRUD
	openCreateDatabaseModal(connectionId: string) {
		const conn = this.getConnection(connectionId);
		this.dbModal = {
			open: true,
			mode: 'create',
			connectionId,
			name: '',
			encoding: getSqlEngineProfile(conn?.engine).defaultEncoding,
			collation: getSqlEngineProfile(conn?.engine).defaultCollation,
			owner: conn?.user || getSqlEngineProfile(conn?.engine).defaultOwner
		};
	}

	openEditDatabaseModal(connectionId: string, dbName: string) {
		const db = this.getDatabase(connectionId, dbName);
		if (!db) return;
		this.dbModal = {
			open: true,
			mode: 'edit',
			connectionId,
			originalName: db.name,
			originalEncoding: db.encoding,
			originalCollation: db.collation,
			originalOwner: db.owner || '',
			name: db.name,
			encoding: db.encoding,
			collation: db.collation,
			owner: db.owner || ''
		};
	}

	async saveDatabaseModal() {
		const m = this.dbModal;
		if (!m || !m.name.trim()) return;
		const conn = this.getConnection(m.connectionId);
		if (!conn) return;
		const cleanName = m.name.trim();

		const sql = generateDatabaseDdl({
			mode: m.mode,
			engine: conn.engine,
			original:
				m.mode === 'edit'
					? {
							name: m.originalName || cleanName,
							encoding: m.originalEncoding ?? m.encoding,
							collation: m.originalCollation ?? m.collation,
							owner: m.originalOwner ?? ''
						}
					: undefined,
			draft: {
				name: cleanName,
				encoding: m.encoding,
				collation: m.collation,
				owner: m.owner
			}
		});

		if (
			!sql.trim() ||
			sql.trim().startsWith('-- No pending database changes') ||
			sql.trim().startsWith('-- No database changes')
		) {
			this.dbModal = null;
			return;
		}

		// Execute database-level DDL on the connection's default maintenance database
		const execDb = conn.defaultDatabase || undefined;
		const startedAt = Date.now();
		try {
			const res = await this.postQuery<GeneralQueryApiResponse>({
				action: 'execute',
				connectionId: conn.id,
				database: execDb,
				sql
			});

			await this.loadDatabases(conn.id, true);

			if (m.mode === 'create') {
				if (conn.visibleDatabases.length > 0 && !conn.visibleDatabases.includes(cleanName)) {
					await this.saveVisibleDatabases(conn.id, [...conn.visibleDatabases, cleanName]);
				}
				this.expandedNodes[`conn:${conn.id}`] = true;
				this.showToast(i18n.store_dbe_created_db({ name: cleanName }), 'success');
			} else if (m.originalName) {
				if (conn.visibleDatabases.includes(m.originalName)) {
					const nextVis = conn.visibleDatabases.map((v) =>
						v === m.originalName ? cleanName : v
					);
					await this.saveVisibleDatabases(conn.id, nextVis);
				}
				this.showToast(i18n.store_dbe_updated_db({ name: cleanName }), 'success');
			}

			this.pushHistory({
				connectionId: conn.id,
				connectionName: conn.name,
				database: cleanName,
				sql,
				durationMs: res.durationMs,
				rowCount: 0,
				status: 'ok',
				source: 'ddl'
			});
			this.dbModal = null;
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'Database DDL failed';
			this.pushHistory({
				connectionId: conn.id,
				connectionName: conn.name,
				database: cleanName,
				sql,
				durationMs: Date.now() - startedAt,
				rowCount: 0,
				status: 'error',
				error: msg,
				source: 'ddl'
			});
			this.showToast(msg, 'error');
		}
	}

	requestDropDatabase(connectionId: string, dbName: string) {
		const conn = this.getConnection(connectionId);
		if (!conn) return;
		const sql = `DROP DATABASE ${quoteObjName(dbName, conn.engine)};`;
		this.confirmModal = {
			title: i18n.store_dbe_confirm_drop_db_title({ name: dbName }),
			message: i18n.store_dbe_confirm_drop_db_msg({ name: dbName }),
			codeSnippet: sql,
			confirmLabel: i18n.store_dbe_confirm_drop_db_btn(),
			danger: true,
			onConfirm: async () => {
				const startedAt = Date.now();
				try {
					const execDb =
						conn.defaultDatabase && conn.defaultDatabase !== dbName
							? conn.defaultDatabase
							: getSqlEngineProfile(conn.engine).defaultDatabase || undefined;
					const res = await this.postQuery<GeneralQueryApiResponse>({
						action: 'execute',
						connectionId: conn.id,
						database: execDb,
						sql
					});
					await this.loadDatabases(conn.id, true);
					if (conn.visibleDatabases.includes(dbName)) {
						await this.saveVisibleDatabases(
							conn.id,
							conn.visibleDatabases.filter((v) => v !== dbName)
						);
					}
					this.tabs = this.tabs.filter(
						(t) => !(t.connectionId === connectionId && t.database === dbName)
					);
					if (!this.tabs.some((t) => t.id === this.activeTabId)) {
						this.activeTabId = this.tabs[0]?.id ?? '';
					}
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database: dbName,
						sql,
						durationMs: res.durationMs,
						rowCount: 0,
						status: 'ok',
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(i18n.store_dbe_dropped_db({ name: dbName }), 'info');
				} catch (err) {
					const msg = err instanceof Error ? err.message : i18n.store_dbe_err_drop_db();
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database: dbName,
						sql,
						durationMs: Date.now() - startedAt,
						rowCount: 0,
						status: 'error',
						error: msg,
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(msg, 'error');
				}
			}
		};
	}

	requestDropTable(connectionId: string, database: string, tableName: string) {
		const conn = this.getConnection(connectionId);
		if (!conn) return;
		const qTbl = quoteObjName(tableName, conn.engine);
		const sql = getSqlEngineProfile(conn.engine).dropTableCascade
			? `DROP TABLE ${qTbl} CASCADE;`
			: `DROP TABLE ${qTbl};`;
		this.confirmModal = {
			title: i18n.store_dbe_confirm_drop_table_title({ name: tableName }),
			message: i18n.store_dbe_confirm_drop_table_msg({ db: database, table: tableName }),
			codeSnippet: sql,
			confirmLabel: i18n.store_dbe_confirm_drop_table_btn(),
			danger: true,
			onConfirm: async () => {
				const startedAt = Date.now();
				try {
					const res = await this.postQuery<GeneralQueryApiResponse>({
						action: 'execute',
						connectionId: conn.id,
						database,
						sql
					});
					await this.loadDatabaseObjects(connectionId, database, true);
					this.tabs = this.tabs.filter(
						(t) =>
							!(
								t.connectionId === connectionId &&
								t.database === database &&
								t.objectName === tableName
							)
					);
					if (!this.tabs.some((t) => t.id === this.activeTabId)) {
						this.activeTabId = this.tabs[0]?.id ?? '';
					}
					if (
						this.schemaModal &&
						this.schemaModal.connectionId === connectionId &&
						this.schemaModal.database === database &&
						this.schemaModal.objectName === tableName
					) {
						this.schemaModal = null;
					}
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database,
						sql,
						durationMs: res.durationMs,
						rowCount: 0,
						status: 'ok',
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(i18n.store_dbe_dropped_table({ name: tableName }), 'info');
				} catch (err) {
					const msg = err instanceof Error ? err.message : i18n.store_dbe_err_drop_table();
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database,
						sql,
						durationMs: Date.now() - startedAt,
						rowCount: 0,
						status: 'error',
						error: msg,
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(msg, 'error');
				}
			}
		};
	}

	requestTruncateTable(connectionId: string, database: string, tableName: string) {
		const conn = this.getConnection(connectionId);
		if (!conn) return;
		const sql = `TRUNCATE TABLE ${quoteObjName(tableName, conn.engine)};`;
		this.confirmModal = {
			title: i18n.store_dbe_confirm_truncate_title({ name: tableName }),
			message: i18n.store_dbe_confirm_truncate_msg({ db: database, table: tableName }),
			codeSnippet: sql,
			confirmLabel: i18n.store_dbe_confirm_truncate_btn(),
			danger: true,
			onConfirm: async () => {
				const startedAt = Date.now();
				try {
					const res = await this.postQuery<GeneralQueryApiResponse>({
						action: 'execute',
						connectionId: conn.id,
						database,
						sql
					});
					const tbl = this.getTable(connectionId, database, tableName);
					if (tbl) tbl.rowCountEstimate = 0;
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database,
						sql,
						durationMs: res.durationMs,
						rowCount: 0,
						status: 'ok',
						source: 'ddl'
					});
					this.confirmModal = null;
					const openTab = this.tabs.find(
						(t) =>
							t.kind === 'table' &&
							t.connectionId === connectionId &&
							t.database === database &&
							t.objectName === tableName
					);
					if (openTab) await this.runTabQuery(openTab.id, true);
					this.showToast(i18n.store_dbe_truncated_table({ name: tableName }), 'info');
				} catch (err) {
					const msg = err instanceof Error ? err.message : i18n.store_dbe_err_truncate_table();
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database,
						sql,
						durationMs: Date.now() - startedAt,
						rowCount: 0,
						status: 'error',
						error: msg,
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(msg, 'error');
				}
			}
		};
	}

	requestDropView(connectionId: string, database: string, viewName: string) {
		const conn = this.getConnection(connectionId);
		if (!conn) return;
		const sql = `DROP VIEW ${quoteObjName(viewName, conn.engine)};`;
		this.confirmModal = {
			title: i18n.store_dbe_confirm_drop_view_title({ name: viewName }),
			message: i18n.store_dbe_confirm_drop_view_msg({ db: database, view: viewName }),
			codeSnippet: sql,
			confirmLabel: i18n.store_dbe_confirm_drop_view_btn(),
			danger: true,
			onConfirm: async () => {
				const startedAt = Date.now();
				try {
					const res = await this.postQuery<GeneralQueryApiResponse>({
						action: 'execute',
						connectionId: conn.id,
						database,
						sql
					});
					await this.loadDatabaseObjects(connectionId, database, true);
					this.tabs = this.tabs.filter(
						(t) =>
							!(
								t.kind === 'view' &&
								t.connectionId === connectionId &&
								t.database === database &&
								t.objectName === viewName
							)
					);
					if (!this.tabs.some((t) => t.id === this.activeTabId)) {
						this.activeTabId = this.tabs[0]?.id ?? '';
					}
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database,
						sql,
						durationMs: res.durationMs,
						rowCount: 0,
						status: 'ok',
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(i18n.store_dbe_dropped_view({ name: viewName }), 'info');
				} catch (err) {
					const msg = err instanceof Error ? err.message : i18n.store_dbe_err_drop_view();
					this.pushHistory({
						connectionId: conn.id,
						connectionName: conn.name,
						database,
						sql,
						durationMs: Date.now() - startedAt,
						rowCount: 0,
						status: 'error',
						error: msg,
						source: 'ddl'
					});
					this.confirmModal = null;
					this.showToast(msg, 'error');
				}
			}
		};
	}

	// ---------- Custom Froms CRUD (Local Filesystem Persistence) ----------

	openCreateCustomFromModal(connectionId?: string, database?: string) {
		const fallbackConn = this.workspaceConnections[0] ?? this.connections[0];
		const connId = connectionId || this.activeTab?.connectionId || fallbackConn?.id || '';
		const conn = this.getConnection(connId);
		const dbName =
			database ||
			(this.activeTab?.connectionId === connId ? this.activeTab.database : '') ||
			conn?.databases[0]?.name ||
			conn?.defaultDatabase ||
			'';
		const baseTable = conn?.databases.find((d) => d.name === dbName)?.tables[0]?.name || 'your_table';

		this.customFromModal = {
			open: true,
			mode: 'create',
			name: '',
			connectionId: connId,
			database: dbName,
			baseTable,
			description: '',
			sql: `SELECT t.*\nFROM ${baseTable} t`
		};

		if (conn && !conn.databasesLoaded && !conn.loadingDatabases) {
			void this.loadDatabases(conn.id).then((dbs) => {
				if (this.customFromModal && !this.customFromModal.database && dbs[0]) {
					this.customFromModal.database = dbs[0].name;
				}
			});
		}
	}

	openEditCustomFromModal(id: string) {
		const cf = this.customFroms.find((c) => c.id === id);
		if (!cf) return;
		this.customFromModal = {
			open: true,
			mode: 'edit',
			id: cf.id,
			name: cf.name,
			connectionId: cf.connectionId,
			database: cf.database,
			baseTable: cf.baseTable,
			description: cf.description,
			sql: cf.sql
		};
		const conn = this.getConnection(cf.connectionId);
		if (conn && !conn.databasesLoaded && !conn.loadingDatabases) {
			void this.loadDatabases(conn.id);
		}
	}

	async saveCustomFromModal() {
		const m = this.customFromModal;
		if (!m || !m.name.trim() || !m.sql.trim()) return;
		if (!m.connectionId || !m.database) {
			this.showToast(i18n.store_dbe_cf_select_conn_db(), 'error');
			return;
		}

		const itemPayload: Partial<DbExplorerCustomFrom> = {
			id: m.mode === 'edit' && m.id ? m.id : makeId('cf'),
			name: m.name.trim(),
			connectionId: m.connectionId,
			database: m.database,
			baseTable: m.baseTable || '',
			description: m.description.trim(),
			sql: m.sql.trim()
		};

		try {
			const res = await this.postExplorer<{ ok: boolean; item: DbExplorerCustomFrom }>({
				action: 'save_custom_from',
				item: itemPayload
			});
			const saved = res.item;
			if (m.mode === 'create') {
				this.customFroms = [saved, ...this.customFroms];
				this.expandedNodes['section:custom_froms'] = true;
				this.customFromModal = null;
				this.showToast(i18n.store_dbe_saved_cf({ name: saved.name }), 'success');
				void this.openCustomFromTab(saved.id);
			} else {
				const idx = this.customFroms.findIndex((c) => c.id === saved.id);
				if (idx >= 0) this.customFroms[idx] = saved;
				const openTab = this.tabs.find(
					(t) => t.kind === 'custom_from' && t.customFromId === saved.id
				);
				if (openTab) {
					openTab.title = saved.name;
					openTab.objectName = saved.name;
					openTab.connectionId = saved.connectionId;
					openTab.database = saved.database;
					void this.runTabQuery(openTab.id, true);
				}
				this.customFromModal = null;
				this.showToast(i18n.store_dbe_updated_cf({ name: saved.name }), 'success');
			}
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_save_cf(),
				'error'
			);
		}
	}

	requestDeleteCustomFrom(id: string) {
		const cf = this.customFroms.find((c) => c.id === id);
		if (!cf) return;
		this.confirmModal = {
			title: i18n.store_dbe_confirm_delete_cf_title({ name: cf.name }),
			message: i18n.store_dbe_confirm_delete_cf_msg({ path: cf.filePath }),
			confirmLabel: i18n.store_dbe_confirm_delete_btn(),
			danger: true,
			onConfirm: async () => {
				try {
					await this.postExplorer({ action: 'delete_custom_from', id });
					this.customFroms = this.customFroms.filter((c) => c.id !== id);
					this.tabs = this.tabs.filter((t) => t.customFromId !== id);
					if (!this.tabs.some((t) => t.id === this.activeTabId)) {
						this.activeTabId = this.tabs[0]?.id ?? '';
					}
					this.confirmModal = null;
					this.showToast(i18n.store_dbe_deleted_item({ name: cf.name }), 'info');
				} catch (err) {
					this.confirmModal = null;
					this.showToast(
						err instanceof Error ? err.message : i18n.store_dbe_err_delete_cf(),
						'error'
					);
				}
			}
		};
	}

	// ---------- Saved Queries (Local Filesystem Persistence) ----------

	openSaveQueryModal(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		const existing = tab.consoleSavedQueryId
			? this.savedQueries.find((q) => q.id === tab.consoleSavedQueryId)
			: undefined;
		this.saveQueryModal = {
			open: true,
			tabId,
			name: existing?.name || tab.title
		};
	}

	async confirmSaveQuery() {
		const m = this.saveQueryModal;
		if (!m || !m.name.trim()) return;
		const tab = this.tabs.find((t) => t.id === m.tabId);
		if (!tab) return;

		const cfg = this.ensureTabExportConfig(tab);
		const itemPayload: Partial<DbExplorerSavedQuery> = {
			id: tab.consoleSavedQueryId || makeId('sq'),
			workspaceId:
				this.activeWorkspaceId && this.activeWorkspaceId !== '__default__'
					? this.activeWorkspaceId
					: undefined,
			name: m.name.trim(),
			connectionId: tab.connectionId,
			database: tab.database,
			sql: tab.sql,
			params: tab.consoleParams ? clonePlain(tab.consoleParams) : [],
			columnWidths: clonePlain(cfg.columnWidths),
			sheetField: cfg.sheetField,
			sheetName: cfg.sheetName || m.name.trim(),
			format: cfg.format,
			timeoutMs: cfg.timeoutMs,
			limit: cfg.limit,
			defaultFilename: cfg.defaultFilename,
			...(cfg.zipConfig ? { zipConfig: clonePlain(cfg.zipConfig) } : {})
		};

		try {
			const res = await this.postExplorer<{ ok: boolean; item: DbExplorerSavedQuery }>({
				action: 'save_query',
				item: itemPayload
			});
			const saved = res.item;
			const idx = this.savedQueries.findIndex((q) => q.id === saved.id);
			if (idx >= 0) {
				this.savedQueries[idx] = saved;
			} else {
				this.savedQueries = [saved, ...this.savedQueries];
			}
			tab.consoleSavedQueryId = saved.id;
			tab.title = saved.name;
			this.saveQueryModal = null;
			this.showToast(i18n.store_dbe_saved_query({ name: saved.name }), 'success');
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_save_query(),
				'error'
			);
		}
	}

	async persistSavedQueryFromTab(tabId: string) {
		const tab = this.tabs.find((t) => t.id === tabId);
		if (!tab || !tab.consoleSavedQueryId) return;
		const existing = this.savedQueries.find((q) => q.id === tab.consoleSavedQueryId);
		if (!existing) return;

		const cfg = this.ensureTabExportConfig(tab);
		const itemPayload: Partial<DbExplorerSavedQuery> = {
			id: existing.id,
			workspaceId:
				existing.workspaceId ||
				(this.activeWorkspaceId && this.activeWorkspaceId !== '__default__'
					? this.activeWorkspaceId
					: undefined),
			name: existing.name,
			connectionId: tab.connectionId,
			database: tab.database,
			sql: tab.sql,
			params: tab.consoleParams ? clonePlain(tab.consoleParams) : [],
			columnWidths: clonePlain(cfg.columnWidths),
			sheetField: cfg.sheetField,
			sheetName: cfg.sheetName || existing.name,
			format: cfg.format,
			timeoutMs: cfg.timeoutMs,
			limit: cfg.limit,
			defaultFilename: cfg.defaultFilename,
			...(cfg.zipConfig ? { zipConfig: clonePlain(cfg.zipConfig) } : {})
		};

		try {
			const res = await this.postExplorer<{ ok: boolean; item: DbExplorerSavedQuery }>({
				action: 'save_query',
				item: itemPayload
			});
			const saved = res.item;
			const idx = this.savedQueries.findIndex((q) => q.id === saved.id);
			if (idx >= 0) {
				this.savedQueries[idx] = saved;
			}
		} catch {
			// silent background sync
		}
	}

	async duplicateSavedQuery(id: string) {
		try {
			const res = await this.postExplorer<{ ok: boolean; item: DbExplorerSavedQuery }>({
				action: 'duplicate_query',
				id
			});
			this.savedQueries = [res.item, ...this.savedQueries];
			this.showToast(i18n.store_dbe_duplicated_item({ name: res.item.name }), 'success');
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_duplicate_query(),
				'error'
			);
		}
	}

	async deleteSavedQuery(id: string) {
		try {
			await this.postExplorer({ action: 'delete_query', id });
			this.savedQueries = this.savedQueries.filter((q) => q.id !== id);
			this.showToast(i18n.store_dbe_deleted_query(), 'info');
		} catch (err) {
			this.showToast(
				err instanceof Error ? err.message : i18n.store_dbe_err_delete_query(),
				'error'
			);
		}
	}

	// ---------- DDL Inspector Modal ----------

	async openDdlForObject(
		connectionId: string,
		database: string,
		kind: 'table' | 'view' | 'custom_from' | 'routine',
		name: string,
		customFromId?: string
	) {
		const conn = this.getConnection(connectionId);
		let sql = '';
		if (kind === 'table') {
			let t = this.getTable(connectionId, database, name);
			if (!t?.schemaLoaded) {
				t = await this.loadTableDetail(connectionId, database, name);
			}
			if (t) sql = generateTableDdl(t, conn?.engine || 'postgres', database);
		} else if (kind === 'view') {
			const v = this.getView(connectionId, database, name);
			if (v) sql = v.definition;
		} else if (kind === 'custom_from') {
			const cf = this.customFroms.find((c) => c.id === customFromId || c.name === name);
			if (cf) {
				sql = `-- Local virtual table: ${cf.filePath}\n-- ${cf.description || 'Custom FROM definition'}\n\n${cf.sql};`;
			}
		} else if (kind === 'routine') {
			const r = this.getDatabase(connectionId, database)?.routines.find((x) => x.name === name);
			if (r) sql = r.definition;
		}
		this.ddlModal = {
			open: true,
			title: i18n.store_dbe_ddl_title({ name }),
			subtitle: `${conn?.name || connectionId} / ${database}`,
			sql: sql || '-- No DDL available.',
			connectionId,
			database
		};
	}

	// ---------- Field / Record Inspector ----------

	openInspector(opts: {
		tabId: string;
		rowKey: string;
		column?: string;
		mode: 'field' | 'record';
		fullScreen?: boolean;
	}) {
		this.inspector = {
			open: true,
			tabId: opts.tabId,
			rowKey: opts.rowKey,
			column: opts.column,
			mode: opts.mode,
			fullScreen: opts.fullScreen ?? false
		};
	}

	pushHistory(entry: Omit<DbExplorerQueryHistoryEntry, 'id' | 'timestamp'>) {
		this.history = [
			{
				id: makeId('qh'),
				timestamp: nowTimeLabel(),
				...entry
			},
			...this.history
		].slice(0, 120);
	}
}
