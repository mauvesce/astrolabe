import type { SqlDialectName, SqlTableMeta } from '$lib/codemirror/sql/types';
import type {
	ExportColumnWidth,
	ExportFormat,
	ExportQueryParam,
	ExportZipConfig,
	SqlEngine
} from './workspace';

export type DbExplorerObjectKind = 'table' | 'view' | 'custom_from' | 'function' | 'procedure' | 'trigger' | 'sequence';

export type DbExplorerIndexType = 'BTREE' | 'HASH' | 'GIN' | 'GIST' | 'FULLTEXT';

export type DbExplorerIndexOrder = 'NONE' | 'ASC' | 'DESC';

export interface DbExplorerIndexColumn {
	name: string;
	order: DbExplorerIndexOrder;
}

export type DbExplorerConstraintKind = 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK';

export interface DbExplorerFkMapping {
	id: string;
	column: string;
	refDatabase?: string;
	refTable: string;
	refColumn: string;
}

export type DbExplorerValueFormat =
	| 'auto'
	| 'text'
	| 'json'
	| 'xml'
	| 'yaml'
	| 'sql'
	| 'html'
	| 'jwt';

export interface DbExplorerColumn {
	id: string;
	name: string;
	type: string;
	length?: string;
	nullable: boolean;
	primaryKey: boolean;
	autoIncrement: boolean;
	defaultValue: string | null;
	comment?: string;
	isForeignKey?: boolean;
	foreignKeyRef?: string;
}

export interface DbExplorerIndex {
	id: string;
	name: string;
	type: DbExplorerIndexType;
	unique: boolean;
	isPrimary?: boolean;
	columns: string[];
	columnSpecs?: DbExplorerIndexColumn[];
	comment?: string;
}

export interface DbExplorerConstraint {
	id: string;
	name: string;
	kind: DbExplorerConstraintKind;
	columns: string[];
	refDatabase?: string;
	refTable?: string;
	refColumns?: string[];
	fkMappings?: DbExplorerFkMapping[];
	onDelete?: 'RESTRICT' | 'CASCADE' | 'SET NULL' | 'NO ACTION';
	onUpdate?: 'RESTRICT' | 'CASCADE' | 'SET NULL' | 'NO ACTION';
	checkExpression?: string;
}

export interface DbExplorerTableProperties {
	engine?: string;
	charset?: string;
	collation?: string;
	tablespace?: string;
	comment?: string;
}

export interface DbExplorerTable {
	name: string;
	schema?: string;
	rowCountEstimate: number;
	sizeLabel: string;
	columns: DbExplorerColumn[];
	indexes: DbExplorerIndex[];
	constraints: DbExplorerConstraint[];
	properties: DbExplorerTableProperties;
	schemaLoaded?: boolean;
	loadingSchema?: boolean;
}

export interface DbExplorerViewDef {
	name: string;
	schema?: string;
	definition: string;
	columns: DbExplorerColumn[];
	comment?: string;
}

export interface DbExplorerRoutineDef {
	name: string;
	kind: 'function' | 'procedure' | 'trigger' | 'sequence';
	returnType?: string;
	definition: string;
	comment?: string;
}

export interface DbExplorerDatabase {
	name: string;
	encoding: string;
	collation: string;
	owner?: string;
	sizeLabel: string;
	tables: DbExplorerTable[];
	views: DbExplorerViewDef[];
	routines: DbExplorerRoutineDef[];
	objectsLoaded?: boolean;
	loadingObjects?: boolean;
}

export interface DbExplorerConnection {
	id: string;
	name: string;
	engine: SqlEngine;
	host: string;
	port: string;
	user: string;
	version: string;
	connected: boolean;
	defaultDatabase?: string;
	visibleDatabases: string[];
	databases: DbExplorerDatabase[];
	databasesLoaded?: boolean;
	loadingDatabases?: boolean;
}

export interface DbExplorerCustomFrom {
	id: string;
	name: string;
	connectionId: string;
	database: string;
	baseTable: string;
	description: string;
	sql: string;
	filePath: string;
	updatedAt: string;
}

export interface DbExplorerSavedQuery {
	id: string;
	workspaceId?: string;
	name: string;
	connectionId: string;
	database: string;
	sql: string;
	params?: ExportQueryParam[];
	columnWidths?: ExportColumnWidth[];
	sheetField?: string;
	sheetName?: string;
	format?: ExportFormat;
	timeoutMs?: number;
	limit?: number;
	defaultFilename?: string;
	zipConfig?: ExportZipConfig;
	updatedAt: string;
}

export interface DbExplorerTabExportConfig {
	format: ExportFormat;
	sheetField: string;
	sheetName: string;
	columnWidths: ExportColumnWidth[];
	timeoutMs: number;
	limit: number;
	defaultFilename: string;
	zipConfig?: ExportZipConfig;
}

export interface DbExplorerWorkspace {
	id: string;
	name: string;
	connectionIds: string[];
}

export interface DbExplorerQueryHistoryEntry {
	id: string;
	timestamp: string;
	connectionId: string;
	connectionName: string;
	database: string;
	sql: string;
	durationMs: number;
	rowCount: number;
	status: 'ok' | 'error' | 'aborted';
	error?: string;
	inTransaction?: boolean;
	source: 'table' | 'console' | 'ddl' | 'transaction';
}

export interface DbExplorerRowRecord {
	__rowKey: string;
	__isNew?: boolean;
	__deleted?: boolean;
	[column: string]: unknown;
}

export interface DbExplorerCellChange {
	rowKey: string;
	column: string;
	oldValue: unknown;
	newValue: unknown;
}

export interface DbExplorerGridResult {
	columns: DbExplorerColumn[];
	rows: DbExplorerRowRecord[];
	totalRows: number;
	page: number;
	pageSize: number;
	totalPages: number;
	hasMore?: boolean;
	exactCount?: boolean;
	durationMs: number;
	generatedSql: string;
	editable: boolean;
	readOnlyReason?: string;
	primaryKeyColumns: string[];
	grouped?: boolean;
	error?: string;
}

export type DbExplorerTabKind = 'table' | 'view' | 'custom_from' | 'console';

export type DbExplorerSchemaSubTab = 'columns' | 'indexes' | 'constraints' | 'properties';

export interface DbExplorerSchemaModalState {
	open: boolean;
	connectionId: string;
	database: string;
	objectName: string;
	isNew: boolean;
	draft: DbExplorerTable;
	original?: DbExplorerTable;
	subTab: DbExplorerSchemaSubTab;
	applying?: boolean;
	error?: string | null;
}

export interface DbExplorerCopyScript {
	id: string;
	filename: string;
	name: string;
	content: string;
	updatedAt: string;
}

export interface DbExplorerTab {
	id: string;
	kind: DbExplorerTabKind;
	title: string;
	connectionId: string;
	database: string;
	objectName: string;
	customFromId?: string;
	// Table/View/CustomFrom query controls
	whereClause: string;
	orderByClause: string;
	page: number;
	pageSize: number;
	// Data state
	loading: boolean;
	countingRows?: boolean;
	result: DbExplorerGridResult | null;
	error: string | null;
	// Grid UX state
	columnOrder: string[];
	columnWidths: Record<string, number>;
	hiddenColumns?: string[];
	selectedCell: { rowKey: string; column: string } | null;
	selectedRowKeys: string[];
	selectedColumns: string[];
	// Pending edits (for table tabs)
	cellEdits: Record<string, Record<string, { oldValue: unknown; newValue: unknown }>>;
	insertedRows: DbExplorerRowRecord[];
	deletedRowKeys: string[];
	// Transaction state per tab
	autoCommit: boolean;
	inTransaction: boolean;
	txStatementsCount: number;
	txSessionId?: string | null;
	// SQL Console state
	sql: string;
	lastExecutedSql?: string;
	consoleLastRawSql?: string;
	consoleAutoPaginated?: boolean;
	consoleHasMore?: boolean;
	consoleSavedQueryId?: string;
	consoleParams?: ExportQueryParam[];
	consoleParamValues?: Record<string, string>;
	exportConfig?: DbExplorerTabExportConfig;
	consoleResultTab: 'results' | 'sql' | 'messages';
	consoleMessages: Array<{ level: 'info' | 'warn' | 'error'; text: string; time: string }>;
	consoleAffectedRows: number | null;
	explainOpen?: boolean;
	explainResult?: DbExplainResult | null;
	explainLoading?: boolean;
	explainError?: string | null;
}

export type ExplainSeverity = 'good' | 'warn' | 'critical';

export interface ExplainStep {
	id: string;
	depth: number;
	title: string;
	operation: string;
	table?: string;
	index?: string;
	estimatedRows?: number;
	actualRows?: number;
	actualTimeMs?: number;
	cost?: number;
	filter?: string;
	severity: ExplainSeverity;
	explanation: string;
	badges?: string[];
}

export interface ExplainRecommendation {
	id: string;
	severity: 'warn' | 'critical';
	title: string;
	reason: string;
	proposedSql?: string;
}

export interface DbExplainResult {
	engine: 'postgres' | 'mysql' | 'sqlite';
	sql: string;
	analyzed: boolean;
	health: ExplainSeverity;
	headline: string;
	summary: string;
	totalCost?: number;
	executionTimeMs?: number;
	planningTimeMs?: number;
	estimatedRows?: number;
	steps: ExplainStep[];
	recommendations: ExplainRecommendation[];
	rawPlan: unknown;
	durationMs: number;
}

export interface DbExplorerCachedTableItem {
	name: string;
	sizeLabel?: string;
	columnCount?: number;
	columnNames?: string[];
}

export interface DbExplorerCachedViewItem {
	name: string;
	columnCount?: number;
}

export interface DbExplorerCachedCatalogEntry {
	connectionId: string;
	database: string;
	tables: DbExplorerCachedTableItem[];
	views: DbExplorerCachedViewItem[];
}

export interface PersistedDbExplorerTab {
	id: string;
	kind: DbExplorerTabKind;
	title: string;
	connectionId: string;
	database: string;
	objectName: string;
	customFromId?: string;
	whereClause?: string;
	orderByClause?: string;
	pageSize?: number;
	sql?: string;
	consoleSavedQueryId?: string;
}

export interface PersistedDbExplorerTabsState {
	tabs: PersistedDbExplorerTab[];
	activeTabId: string;
}

export interface PersistedDbExplorerTabsStorage {
	version: 2;
	byWorkspace: Record<string, PersistedDbExplorerTabsState>;
}

export interface DbExplorerCachedSqlCatalog {
	connectionId: string;
	database: string;
	dialect: SqlDialectName;
	cachedAt: string;
	tables: Record<string, SqlTableMeta>;
}

export interface DbExplorerBootstrapPayload {
	workspaces: DbExplorerWorkspace[];
	connections: DbExplorerConnection[];
	customFroms: DbExplorerCustomFrom[];
	savedQueries: DbExplorerSavedQuery[];
	copyScripts?: DbExplorerCopyScript[];
	cachedCatalog?: DbExplorerCachedCatalogEntry[];
	sqlCatalogs?: DbExplorerCachedSqlCatalog[];
	persistedTabs?: PersistedDbExplorerTabsStorage;
	history: DbExplorerQueryHistoryEntry[];
}
