export type ProtocolType = 'rest' | 'soap';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'SOAP';
export type ThemeMode = 'system' | 'light' | 'dark';
export type AppLocale = 'en' | 'es';
export type AppMode = 'api' | 'command' | 'sync' | 'export';
export type ApiTab = 'explorer' | 'scenarios' | 'credentials';
export type DbTab = 'explorer' | 'migration' | 'importer';
export type SettingsSection = 'connections' | 'mcp' | 'keybinds' | 'general';

export interface ApiField {
	key: string;
	label: string;
	type: 'text' | 'secret' | 'select';
	options?: string[];
}

export interface AuthInjection {
	in: 'query' | 'header' | 'body';
	name: string;
	value: string;
}

export interface KeyValuePair {
	key: string;
	value: string;
}

export interface EndpointDefinition {
	id: string;
	method: HttpMethod;
	path: string;
	name: string;
	soapAction?: string;
	params: KeyValuePair[];
	headers?: KeyValuePair[];
	body?: string;
}

export interface ApiDefinition {
	id: string;
	slug: string;
	name: string;
	protocol: ProtocolType;
	base: string;
	wsdl?: string;
	targetNamespace?: string;
	headers?: KeyValuePair[];
	auth?: AuthInjection[];
	fields: ApiField[];
	sample: unknown;
	sampleXml?: string;
	endpoints: EndpointDefinition[];
}

export interface CredentialQueryConfig {
	queryId: string;
	params: Record<string, string>;
	map: Record<string, string>;
	tag?: string;
	availableTags?: string[];
	taggedValues?: Record<string, Record<string, string>>;
	cachedValues: Record<string, string> | null;
	cachedAt: string | null;
}

export interface CredentialDefinition {
	id: string;
	api: string;
	name: string;
	source: 'manual' | 'query';
	via: string;
	values: Record<string, string>;
	queryConfig: CredentialQueryConfig;
	authMode?: 'api' | 'custom';
	auth?: AuthInjection[];
}

export interface QueryDefinition {
	id: string;
	name: string;
	connectionId: string;
	shape: 'row' | 'kv';
	params: string[];
	cache: Record<string, string>;
	sql: string;
}

export type SshAuthMethod = 'key' | 'password';

export interface SshConnection {
	id: string;
	type: 'ssh';
	name: string;
	host: string;
	port: string;
	user: string;
	authMethod?: SshAuthMethod;
	privateKeyPath: string;
	passphrase?: string;
	password?: string;
	via?: string;
}

export type SqlEngine = 'postgres' | 'mysql' | 'mssql' | 'sqlite';

export interface DbConnection {
	id: string;
	type: 'db';
	name: string;
	engine: SqlEngine;
	host: string;
	port: string;
	database: string;
	user: string;
	password: string;
	via: string;
	/** Local file path (or `:memory:`) for file-based engines such as SQLite. */
	filePath?: string;
}

export type ConnectionDefinition = SshConnection | DbConnection;

export type DbWriteMode = 'insert' | 'insert-many' | 'upsert-many' | 'update';

export interface ScenarioCallAction {
	id: string;
	type: 'call';
	open: boolean;
	endpointIndex: number;
	inputs: KeyValuePair[];
}

export interface ScenarioDbAction {
	id: string;
	type: 'db';
	open: boolean;
	connectionId: string;
	mode: DbWriteMode;
	table: string;
	path: string;
	keyColumn: string;
	columns: KeyValuePair[];
}

export type ScenarioAction = ScenarioCallAction | ScenarioDbAction;

export interface ScenarioStep {
	id: string;
	endpointIndex: number;
	credentialId: string;
	credentialTag?: string;
	adhocQueryId?: string;
	adhocQueryParams?: Record<string, string>;
	adhocQueryTag?: string;
	inputs: KeyValuePair[];
	headers?: KeyValuePair[];
	body?: string;
	then: ScenarioAction[];
}

export interface ScenarioDefinition {
	id: string;
	api: string;
	name: string;
	credentialId: string;
	credentialTag?: string;
	adhocQueryId?: string;
	adhocQueryParams?: Record<string, string>;
	adhocQueryTag?: string;
	steps: ScenarioStep[];
}

export interface CommandScript {
	name: string;
	filename: string;
	kind: 'command' | 'shared';
	code: string;
}

export interface WorkspaceSettings {
	theme: ThemeMode;
	/** Optional ID of an active built-in or user-created theme; omitted/empty uses default Matte Obsidian or Light. */
	customTheme?: string;
	/** Optional interface language ('en' | 'es'). Defaults to 'en'. */
	locale?: AppLocale;
	/** Optional custom UI sans-serif font family name (falls back to Plus Jakarta Sans). */
	fontSans?: string;
	/** Optional custom monospace font family name (falls back to JetBrains Mono). */
	fontMono?: string;
	dataDir: string;
	defaultApi: string;
	sidebarWidths?: Record<string, number>;
	dbExplorerCopyFormat?: string;
	/** Custom keybind overrides keyed by KeybindId. Empty string disables a binding. */
	keybinds?: Record<string, string>;
}

export type SyncTargetType = 'ssh' | 'local';

export interface SyncTarget {
	id: string;
	label: string;
	/** Target transport type; omitted defaults to 'ssh' for backwards compatibility. */
	type?: SyncTargetType;
	connectionId: string;
	workingDir: string;
	enabled: boolean;
}

export interface SyncWorkspace {
	id: string;
	name: string;
	masterTargetId: string;
	targets: SyncTarget[];
}

export interface SyncFsEntry {
	path: string;
	name: string;
	type: 'file' | 'directory';
	size: number;
	modifiedAt: string;
	hash?: string;
}

export interface SyncTargetSummary {
	targetId: string;
	exists: boolean;
	status: 'master' | 'identical' | 'different' | 'missing';
}

export interface SyncCompareResponse {
	relativePath: string;
	resolvedDir?: string;
	entryType: 'file' | 'directory';
	masterTargetId: string;
	compareTargetId: string;
	masterFileContent?: string;
	targetFileContent?: string;
	targetExists: boolean;
	targetType?: 'file' | 'directory';
	targetSummaries: SyncTargetSummary[];
	masterEntries: SyncFsEntry[];
	error?: string;
}

export interface SyncCustomMasterPayload {
	relativePath: string;
	content: string;
	includeMaster?: boolean;
}

export interface SyncSelectedItem {
	path: string;
	type: 'file' | 'directory';
}

export interface SyncPushTargetResult {
	targetId: string;
	label: string;
	workingDir: string;
	status: 'synced' | 'skipped' | 'master' | 'error';
	filesWritten: number;
	dirsCreated: number;
	durationMs: number;
	message: string;
}

export interface SyncFileTargetBefore {
	targetId: string;
	targetLabel: string;
	existed: boolean;
	content?: string;
	isBinary?: boolean;
	tooLarge?: boolean;
}

export interface SyncFileSnapshot {
	relativePath: string;
	bytes: number;
	copiedContent?: string;
	isBinary?: boolean;
	tooLarge?: boolean;
	beforeByTarget: Record<string, SyncFileTargetBefore>;
}

export interface SyncPushResponse {
	ok: boolean;
	relativePath: string;
	selectedPaths?: string[];
	entryType: 'file' | 'directory';
	masterTargetId: string;
	durationMs: number;
	results: SyncPushTargetResult[];
	fileSnapshots?: SyncFileSnapshot[];
}

export interface SyncHistoryEntry {
	id: string;
	workspaceId: string;
	kind: 'sync' | 'revert';
	timestamp: string;
	masterLabel: string;
	relativePath: string;
	selectedPaths: string[];
	ok: boolean;
	durationMs: number;
	results: SyncPushTargetResult[];
	fileSnapshots: SyncFileSnapshot[];
}

export interface SyncProgressFileEvent {
	relativePath: string;
	targetId: string;
	targetLabel: string;
	bytes: number;
	status: 'synced' | 'error';
	error?: string;
	dirsCreated?: number;
}

export type SyncStreamEvent =
	| {
			type: 'start';
			totalTargets: number;
			selectedPaths: string[];
	  }
	| {
			type: 'discovered';
			totalFiles: number;
			files: string[];
	  }
	| ({
			type: 'file';
	  } & SyncProgressFileEvent)
	| {
			type: 'target-done';
			result: SyncPushTargetResult;
	  }
	| {
			type: 'done';
			response: SyncPushResponse;
	  }
	| {
			type: 'error';
			error: string;
	  };

export type ExportFormat = 'xlsx' | 'csv' | 'json' | 'zip';

export type ExportZipDuplicateMode = 'suffix' | 'overwrite' | 'skip';
export type ExportZipMatchOperator = 'starts_with' | 'ends_with' | 'contains' | 'equals';
export type ExportZipNullMode = 'skip' | 'empty';
export type ExportZipDecompression =
	| 'none'
	| 'gzinflate'
	| 'gzdecode'
	| 'gzuncompress'
	| 'brotli'
	| 'auto';

export interface ExportZipDuplicateRule {
	id: string;
	pattern: string;
	operator: ExportZipMatchOperator;
	action: ExportZipDuplicateMode;
}

export interface ExportZipConfig {
	filenamePattern: string;
	contentColumn: string;
	autoDetectJsonXml?: boolean;
	decompression?: ExportZipDecompression;
	duplicateMode?: ExportZipDuplicateMode;
	duplicateRules?: ExportZipDuplicateRule[];
	nullMode?: ExportZipNullMode;
}

export interface ExportQueryParam {
	name: string;
	label?: string;
	type: 'text' | 'number' | 'date';
	defaultValue: string;
}

export interface ExportColumnWidth {
	column: string;
	width: number;
	wrap?: boolean;
}

export interface ExportWorkspace {
	id: string;
	name: string;
	connectionIds?: string[];
}

export interface ExportQueryDefinition {
	id: string;
	workspaceId?: string;
	name: string;
	connectionId: string;
	database?: string;
	sql: string;
	params: ExportQueryParam[];
	columnWidths: ExportColumnWidth[];
	sheetField?: string;
	sheetName?: string;
	format: ExportFormat;
	timeoutMs: number;
	limit: number;
	defaultFilename: string;
	zipConfig?: ExportZipConfig;
	cachedPreview?: ExportPreviewResponse;
}

export interface ExportBundleSelection {
	queryId: string;
	sheetName: string;
}

export interface ExportSheetPreview {
	sheetName: string;
	title: string;
	columns: string[];
	columnWidths: ExportColumnWidth[];
	rows: Array<Record<string, unknown>>;
	totalRows: number;
}

export interface ExportPreviewResponse {
	ok: boolean;
	queryId: string;
	title: string;
	connectionName: string;
	generatedSql: string;
	paginate: boolean;
	page: number;
	pageSize: number;
	totalPages: number;
	totalMatchingRows: number;
	durationMs: number;
	hasSheetColumn: boolean;
	sheetField: string;
	sheets: ExportSheetPreview[];
	isCached?: boolean;
	cachedAt?: string;
	error?: string;
}

export interface ExportRunSheetSummary {
	sheetName: string;
	title: string;
	rowCount: number;
	columnCount: number;
}

export interface ExportRunResult {
	ok: boolean;
	format: ExportFormat;
	filename: string;
	durationMs: number;
	totalRows: number;
	jsonContent?: string;
	csvContent?: string;
	downloadId?: string;
	downloadUrl?: string;
	zipFileCount?: number;
	zipSkippedCount?: number;
	sheets: ExportRunSheetSummary[];
	stubbed: boolean;
	message: string;
}

export type ExportStreamEvent =
	| {
			type: 'stage';
			stage: 'connecting' | 'querying' | 'formatting';
			label: string;
			percent: number;
	  }
	| {
			type: 'query-progress';
			queryId: string;
			queryName: string;
			sheetName: string;
			rowsFetched: number;
			percent: number;
	  }
	| {
			type: 'done';
			result: ExportRunResult;
	  }
	| {
			type: 'error';
			error: string;
	  };

export interface WorkspaceData {
	settings: WorkspaceSettings;
	apis: ApiDefinition[];
	credentials: CredentialDefinition[];
	queries: QueryDefinition[];
	exportWorkspaces: ExportWorkspace[];
	exportQueries: ExportQueryDefinition[];
	importerPresets?: ImporterPreset[];
	connections: ConnectionDefinition[];
	scenarios: ScenarioDefinition[];
	commands: CommandScript[];
	sharedHelpers: CommandScript[];
	syncWorkspaces: SyncWorkspace[];
	aiGuide: string;
}

export interface RequestDetails {
	method: string;
	url: string;
	headers: Record<string, string>;
	body?: string;
	via?: string;
}

export interface ResponsePayload {
	status: number;
	statusText?: string;
	ms: number;
	sizeBytes?: number;
	format: 'json' | 'xml';
	rawText: string;
	data: unknown;
	headers?: Record<string, string>;
	sourceLabel?: string;
	requestDetails?: RequestDetails;
	error?: string;
}

export interface InferredVariable {
	path: string;
	type: string;
	sample?: string;
}

export interface ScenarioStepResult {
	stepIndex: number;
	endpointName: string;
	response: ResponsePayload;
	actionSummaries: string[];
	inferredFields?: InferredVariable[];
}

export interface ScenarioExecutionResult {
	scenarioId: string;
	ok: boolean;
	durationMs: number;
	steps: ScenarioStepResult[];
	stoppedAtBreakpointStep?: number;
	error?: string;
}

export interface CommandLogEntry {
	level: 'info' | 'warn' | 'error';
	message: string;
	timestamp: string;
}

export type CommandProgressStatus = 'running' | 'done' | 'error';

export interface CommandProgressItem {
	id: string;
	label: string;
	current: number;
	total: number | null;
	detail?: string;
	status: CommandProgressStatus;
	updatedAt: string;
}

export interface CommandExecutionResult {
	ok: boolean;
	durationMs: number;
	logs: CommandLogEntry[];
	progress?: CommandProgressItem[];
	result: unknown;
	error?: string;
}

export type CommandStreamEvent =
	| { type: 'log'; entry: CommandLogEntry }
	| { type: 'progress_create'; bar: CommandProgressItem }
	| { type: 'progress_update'; bar: CommandProgressItem }
	| { type: 'progress_remove'; id: string }
	| { type: 'done'; result: CommandExecutionResult }
	| { type: 'error'; error: string; result?: CommandExecutionResult };

export interface ActiveTunnelEntryInfo {
	key: string;
	connectionId: string;
	targetHost: string;
	targetPort: number;
	localHost: string;
	localPort: number;
	openSockets: number;
	createdAt: string;
	lastUsedAt: string;
}

export interface ActiveSshSessionInfo {
	connectionId: string;
	name: string;
	host: string;
	port: string;
	user: string;
	via?: string;
	connectedAt: string;
	lastUsedAt: string;
	useCount: number;
	tunnels: ActiveTunnelEntryInfo[];
}

export interface ActiveDbSessionInfo {
	key: string;
	connectionId: string;
	name: string;
	engine: SqlEngine;
	host: string;
	port: string;
	user: string;
	database: string;
	via?: string;
	connectedAt: string;
	lastUsedAt: string;
	useCount: number;
	inUseCount: number;
}

export type DbMigrationSection = 'schema' | 'data';

export interface DbMigrationTableSummary {
	name: string;
	schema?: string;
	columnCount?: number;
	engine?: string;
}

export interface DbColumnSchema {
	name: string;
	dataType: string;
	length?: string | null;
	nullable: boolean;
	defaultValue: string | null;
	isPrimaryKey: boolean;
	comment?: string;
}

export interface DbIndexSchema {
	name: string;
	columns: string[];
	unique: boolean;
	method?: string;
}

export interface DbConstraintSchema {
	name: string;
	kind: 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK';
	definition: string;
}

export interface DbTableSchema {
	table: string;
	columns: DbColumnSchema[];
	indexes: DbIndexSchema[];
	constraints: DbConstraintSchema[];
}

export type DbSchemaDiffKind = 'added' | 'removed' | 'modified' | 'matched';
export type DbSchemaDiffCategory = 'column' | 'primary_key' | 'index' | 'constraint';

export interface DbSchemaDiffItem {
	id: string;
	category: DbSchemaDiffCategory;
	name: string;
	kind: DbSchemaDiffKind;
	sourceValue: string | null;
	targetValue: string | null;
	changeSummary: string[];
	sqlPreview: string;
	selected: boolean;
	destructive?: boolean;
}

export interface DbSchemaComparisonResult {
	sourceLabel: string;
	targetLabel: string;
	sourceTable: DbTableSchema;
	targetTable: DbTableSchema;
	diffs: DbSchemaDiffItem[];
	summary: {
		added: number;
		modified: number;
		removed: number;
		matched: number;
	};
	sqlScript: string;
	warnings: string[];
	stubbed?: boolean;
}

export interface DbSchemaApplyResult {
	ok: boolean;
	appliedIds: string[];
	statementsExecuted: number;
	durationMs: number;
	message: string;
	errors: Array<{ diffId: string; statement: string; error: string }>;
	stubbed?: boolean;
}

export type DbDataMigrationMode = 'insert' | 'update' | 'upsert';

export interface DbDataMigrationConfig {
	selectedColumns: string[];
	whereClause: string;
	mode: DbDataMigrationMode;
	keyColumns: string[];
	updateOnConflictColumns: string[];
	batchSize: number;
	truncateTargetBeforeInsert: boolean;
}

export interface DbDataMigrationPreview {
	columns: string[];
	rows: Record<string, unknown>[];
	matchedWhereClause: string;
	stubbed?: boolean;
}

export interface DbDataMigrationResult {
	ok: boolean;
	mode: DbDataMigrationMode;
	sourceRecordCount: number;
	targetRecordCountBefore: number;
	targetRecordCountAfter: number;
	totalProcessed: number;
	inserted: number;
	updated: number;
	skipped: number;
	failed: number;
	durationMs: number;
	message: string;
	errors: Array<{ rowIndex: number; keyValue?: string; error: string }>;
	stubbed?: boolean;
}

export type ImporterFormat =
	| 'csv'
	| 'tsv'
	| 'json'
	| 'jsonl'
	| 'xlsx'
	| 'xls'
	| 'xml'
	| 'sql'
	| 'parquet';

export type ImporterCompression =
	| 'none'
	| 'zip'
	| 'gzip'
	| 'brotli'
	| 'zstd'
	| 'bzip2'
	| 'xz'
	| 'tar'
	| 'tar.gz'
	| 'jsonl.tar';

export type ImporterInferredType =
	| 'string'
	| 'integer'
	| 'decimal'
	| 'boolean'
	| 'date'
	| 'timestamp'
	| 'json'
	| 'unknown';

export interface ImporterDetectedField {
	name: string;
	inferredType: ImporterInferredType;
	nullable: boolean;
	sampleValues: string[];
	distinctEstimate?: number;
}

export type ImporterReadMode = 'stream' | 'parsed';

export interface ImporterDatasetOption {
	id: string;
	name: string;
	kind: 'sheet' | 'table' | 'file' | 'root';
	format: ImporterFormat;
	readMode: ImporterReadMode;
	rowCount?: number;
	columns: ImporterDetectedField[];
}

export type ImporterTransformOp =
	| 'none'
	| 'trim'
	| 'lowercase'
	| 'uppercase'
	| 'to_integer'
	| 'to_decimal'
	| 'to_boolean'
	| 'to_iso_date'
	| 'null_if_empty'
	| 'json_stringify'
	| 'default_value';

export interface ImporterColumnMapping {
	id: string;
	sourceField: string;
	sourceType: ImporterInferredType;
	targetColumn: string;
	outputName: string;
	ignore: boolean;
	transform: ImporterTransformOp;
	transformParam?: string;
	required?: boolean;
}

export interface ImporterTargetColumn {
	name: string;
	dataType: string;
	nullable: boolean;
	isPrimaryKey: boolean;
	defaultValue: string | null;
}

export interface ImporterInspectResponse {
	filename: string;
	sizeBytes: number;
	compression: ImporterCompression;
	detectedFormat: ImporterFormat;
	readMode: ImporterReadMode;
	rootEntryName?: string;
	datasets: ImporterDatasetOption[];
	selectedDatasetId: string;
	targetColumns: ImporterTargetColumn[];
	columnsByTable?: Record<string, ImporterTargetColumn[]>;
	tables?: string[];
	rawSampleSnippet?: string;
	stubbed?: boolean;
}

export type ImporterValidationSeverity = 'error' | 'warning';

export interface ImporterValidationIssue {
	rowIndex: number;
	sourceField: string;
	targetColumn: string;
	severity: ImporterValidationSeverity;
	kind: 'type_mismatch' | 'missing_required' | 'invalid_record' | 'length_exceeded';
	message: string;
	rawValue: string;
}

export interface ImporterPreviewRow {
	rowIndex: number;
	values: Record<string, unknown>;
	status: 'valid' | 'warning' | 'error';
	issues: ImporterValidationIssue[];
}

export interface ImporterPreviewResponse {
	columns: string[];
	rows: ImporterPreviewRow[];
	readMode: ImporterReadMode;
	totalRows?: number;
	validCount: number;
	warningCount: number;
	errorCount: number;
	issues: ImporterValidationIssue[];
	stubbed?: boolean;
}

export type ImporterWriteMode = 'insert' | 'update' | 'upsert';
export type ImporterDuplicatePolicy = 'skip' | 'overwrite' | 'update' | 'fail';

export interface ImporterDatasetRunSummary {
	datasetName: string;
	targetTable: string;
	totalRows: number;
	inserted: number;
	updated: number;
	skipped: number;
	failed: number;
}

export interface ImporterRunResult {
	ok: boolean;
	totalRows: number;
	succeeded: number;
	inserted: number;
	updated: number;
	skipped: number;
	failed: number;
	batchesCompleted: number;
	totalBatches: number;
	durationMs: number;
	message: string;
	datasetResults?: ImporterDatasetRunSummary[];
	errors: Array<{ rowIndex: number; datasetName?: string; reason: string; rawPreview?: string }>;
	stubbed?: boolean;
}

export interface ImporterDatasetPresetConfig {
	datasetName: string;
	kind?: 'sheet' | 'table' | 'file' | 'root';
	include: boolean;
	targetTable: string;
	mappings: ImporterColumnMapping[];
}

export type ImporterMismatchKind =
	| 'missing_dataset'
	| 'extra_dataset'
	| 'missing_source_column'
	| 'new_source_column'
	| 'missing_target_column'
	| 'type_changed';

export interface ImporterPresetMismatch {
	id: string;
	kind: ImporterMismatchKind;
	severity: 'warning' | 'error';
	datasetName: string;
	targetTable?: string;
	fieldName?: string;
	message: string;
}

export interface ImporterDatasetPlan {
	datasetId: string;
	datasetName: string;
	kind: 'sheet' | 'table' | 'file' | 'root';
	format: ImporterFormat;
	readMode: ImporterReadMode;
	rowCount?: number;
	include: boolean;
	targetTable: string;
	columns: ImporterDetectedField[];
	mappings: ImporterColumnMapping[];
}

export interface ImporterPreset {
	id: string;
	name: string;
	connectionId: string;
	database: string;
	targetTable: string;
	mappings: ImporterColumnMapping[];
	datasets?: ImporterDatasetPresetConfig[];
	writeMode: ImporterWriteMode;
	duplicatePolicy: ImporterDuplicatePolicy;
	keyColumns: string[];
	batchSize: number;
	stopOnError: boolean;
}

// ─── MCP Configuration ──────────────────────────────────────────────────────

export type McpTransport = 'streamable-http' | 'sse';

export type McpServiceId = 'database' | 'ssh' | 'sync' | 'api';

export type McpExportDelivery = 'temp-path' | 'output-dir' | 'inline-base64';

export interface McpServiceExposure {
	serviceId: McpServiceId;
	enabled: boolean;
	/** Allowed workspace IDs (or SSH connection IDs for `ssh`) exposed by this entrypoint. */
	workspaceIds: string[];
}

export interface McpApiKey {
	id: string;
	label: string;
	/** Masked preview, e.g. ast_mcp_••••8f2a */
	prefix: string;
	createdAt: string;
	revokedAt?: string | null;
}

export interface McpEntrypoint {
	id: string;
	name: string;
	enabled: boolean;
	readOnly: boolean;
	path: string;
	services: McpServiceExposure[];
	keys: McpApiKey[];
}

export interface McpHandshake {
	serverName: string;
	description: string;
}

export interface McpSshLimits {
	idleTimeoutMinutes: number;
	maxConcurrentSessions: number;
}

export interface McpExportSettings {
	delivery: McpExportDelivery;
	outputDir: string;
}

export interface McpConfig {
	enabled: boolean;
	transport: McpTransport;
	port: string;
	handshake: McpHandshake;
	sshLimits: McpSshLimits;
	exportSettings: McpExportSettings;
	entrypoints: McpEntrypoint[];
}

export interface WorkspaceUiState {
	lastWorkspaces?: {
		api?: string | null;
		sync?: string | null;
		export?: string | null;
	};
	exportSheetTipDismissed?: boolean;
	dbExplorerCopyFormat?: string;
	sqlConsoleHeight?: number | null;
	schemaSqlPreviewHeight?: number | null;
	schemaSqlPreviewCollapsed?: boolean;
}




