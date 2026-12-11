import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
	DbConnection,
	ExportFormat,
	ExportQueryDefinition,
	ImporterColumnMapping,
	ImporterDuplicatePolicy,
	ImporterPreset,
	ImporterWriteMode,
	McpConfig,
	McpEntrypoint,
	McpServiceId,
	ScenarioDefinition,
	SshConnection,
	SyncWorkspace,
	WorkspaceData
} from '$lib/types/workspace';
import {
	fetchExplorerTableDetail,
	listExplorerDatabaseObjects,
	listExplorerDatabases
} from '../db/explorer-engine';
import {
	listSavedQueries,
	saveCustomFrom,
	savedQueryToExportDefinition,
	upsertSavedQuery
} from '../db/explorer-store';
import { executeDataImport } from '../db/importer-engine';
import { compareMigrationSchemas } from '../db/migration-engine';
import { executeGeneralQuery, isDdlSql, splitSqlStatements } from '../db/query-runner';
import { executeApiRequest } from '../engines/request-runner';
import { executeScenario } from '../engines/scenario-runner';
import { getExportDownload, runLiveExport } from '../export/export-runner';
import { sftpSyncDriver } from '../sync/sftp-driver';
import {
	loadWorkspace,
	saveImporterPreset,
	saveScenario
} from '../workspace/fs-store';
import { mcpSshSessions } from './ssh-sessions';

export interface McpToolDefinition {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

export interface McpToolResult {
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

function getService(ep: McpEntrypoint, id: McpServiceId) {
	return ep.services.find((s) => s.serviceId === id);
}

function resolveAllowedDbConnectionIds(workspace: WorkspaceData, ep: McpEntrypoint): Set<string> {
	const svc = getService(ep, 'database');
	if (!svc?.enabled || svc.workspaceIds.length === 0) return new Set();
	const allowed = new Set<string>();
	const allDbIds = workspace.connections
		.filter((c): c is DbConnection => c.type === 'db')
		.map((c) => c.id);

	for (const wsId of svc.workspaceIds) {
		const ws = workspace.exportWorkspaces.find((w) => w.id === wsId);
		if (!ws) continue;
		if (ws.connectionIds === undefined) {
			for (const id of allDbIds) allowed.add(id);
		} else {
			for (const id of ws.connectionIds) allowed.add(id);
		}
	}
	return allowed;
}

function resolveAllowedSshConnectionIds(ep: McpEntrypoint): Set<string> {
	const svc = getService(ep, 'ssh');
	if (!svc?.enabled) return new Set();
	return new Set(svc.workspaceIds);
}

function resolveAllowedSyncWorkspaceIds(ep: McpEntrypoint): Set<string> {
	const svc = getService(ep, 'sync');
	if (!svc?.enabled) return new Set();
	return new Set(svc.workspaceIds);
}

function resolveAllowedApiIds(ep: McpEntrypoint): Set<string> {
	const svc = getService(ep, 'api');
	if (!svc?.enabled) return new Set();
	return new Set(svc.workspaceIds);
}

function isReadOnlySql(sql: string, dialect: 'pg' | 'mysql'): boolean {
	if (isDdlSql(sql)) return false;
	const statements = splitSqlStatements(sql, dialect);
	const allowedStart = /^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|VALUES)\b/i;
	const forbiddenKeyword = /\b(INSERT|UPDATE|DELETE|MERGE|REPLACE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|COPY|CALL|DO)\b/i;
	for (const stmt of statements) {
		const cleaned = stmt.replace(/^(\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*/g, '').trim();
		if (!cleaned) continue;
		if (!allowedStart.test(cleaned) || forbiddenKeyword.test(cleaned)) {
			return false;
		}
	}
	return true;
}

function okJson(payload: unknown): McpToolResult {
	return {
		content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
	};
}

function uid(prefix: string): string {
	return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

export function listToolsForEntrypoint(ep: McpEntrypoint): McpToolDefinition[] {
	const tools: McpToolDefinition[] = [];
	const ro = ep.readOnly;

	if (getService(ep, 'database')?.enabled) {
		tools.push(
			{
				name: 'db_list_connections',
				description: 'List available database connections.',
				inputSchema: { type: 'object', properties: {} }
			},
			{
				name: 'db_list_databases',
				description: 'List databases on a connection.',
				inputSchema: {
					type: 'object',
					required: ['connectionId'],
					properties: {
						connectionId: { type: 'string' },
						refresh: { type: 'boolean', description: 'Bypass schema cache.' }
					}
				}
			},
			{
				name: 'db_list_tables',
				description: 'List tables, views, and routines in a database, or inspect a specific table schema.',
				inputSchema: {
					type: 'object',
					required: ['connectionId', 'database'],
					properties: {
						connectionId: { type: 'string' },
						database: { type: 'string' },
						table: { type: 'string', description: 'Table name to fetch columns, indexes, and foreign keys.' },
						refresh: { type: 'boolean', description: 'Bypass schema cache.' }
					}
				}
			},
			{
				name: 'db_query',
				description: ro ? 'Execute a read-only SQL query.' : 'Execute a SQL query.',
				inputSchema: {
					type: 'object',
					required: ['connectionId', 'sql'],
					properties: {
						connectionId: { type: 'string' },
						database: { type: 'string' },
						sql: { type: 'string' },
						params: { type: 'object' },
						timeoutMs: { type: 'number' }
					}
				}
			},
			{
				name: 'db_list_saved_queries',
				description: 'List saved SQL queries (with optional export configuration and :param definitions).',
				inputSchema: { type: 'object', properties: {} }
			},
			{
				name: 'db_run_exporter',
				description: 'Export the results of a saved SQL query to a file (xlsx, csv, json, or zip).',
				inputSchema: {
					type: 'object',
					required: ['queryId'],
					properties: {
						queryId: { type: 'string', description: 'Saved query ID from db_list_saved_queries.' },
						params: { type: 'object', additionalProperties: { type: 'string' } },
						format: { type: 'string', enum: ['xlsx', 'csv', 'json', 'zip'] },
						filename: { type: 'string' },
						outputDir: {
							type: 'string',
							description:
								'Destination directory path to save the exported file directly (supports ~). Overrides default export delivery when provided.'
						},
						limit: { type: 'number' }
					}
				}
			},
			{
				name: 'db_run_anonymous_exporter',
				description: 'Run an ad-hoc SQL query and export the results to a file.',
				inputSchema: {
					type: 'object',
					required: ['connectionId', 'sql'],
					properties: {
						connectionId: { type: 'string' },
						database: { type: 'string', description: 'Target database name (optional; defaults to connection database).' },
						sql: { type: 'string', description: 'SQL query (supports :param placeholders).' },
						params: {
							type: 'object',
							additionalProperties: { type: 'string' },
							description: 'Values for :param placeholders.'
						},
						format: {
							type: 'string',
							enum: ['xlsx', 'csv', 'json', 'zip'],
							description: 'Output format (default: xlsx).'
						},
						filename: { type: 'string', description: 'Output filename (default: export).' },
						outputDir: {
							type: 'string',
							description:
								'Destination directory path to save the exported file directly (supports ~). Overrides default export delivery when provided.'
						},
						sheetName: { type: 'string', description: 'Worksheet name for xlsx (default: Sheet1).' },
						sheetField: {
							type: 'string',
							description: 'Column name to split rows into separate sheets.'
						},
						columnWidths: {
							type: 'array',
							items: {
								type: 'object',
								required: ['column', 'width'],
								properties: {
									column: { type: 'string' },
									width: { type: 'number' }
								}
							}
						},
						limit: { type: 'number', description: 'Max rows (default: 10000).' },
						timeoutMs: { type: 'number', description: 'Query timeout in ms (default: 30000).' }
					}
				}
			},
			{
				name: 'db_migration_diff',
				description: 'Compare two table schemas and generate migration SQL.',
				inputSchema: {
					type: 'object',
					required: ['sourceConnectionId', 'sourceTable', 'targetConnectionId'],
					properties: {
						sourceConnectionId: { type: 'string' },
						sourceDatabase: { type: 'string' },
						sourceTable: { type: 'string' },
						targetConnectionId: { type: 'string' },
						targetDatabase: { type: 'string' },
						targetTable: { type: 'string' },
						refresh: { type: 'boolean', description: 'Bypass schema cache.' }
					}
				}
			}
		);

		if (!ro) {
			tools.push(
				{
					name: 'db_save_query',
					description: 'Create or update a saved SQL query (with optional export settings and :param definitions).',
					inputSchema: {
						type: 'object',
						required: ['name', 'connectionId', 'sql'],
						properties: {
							id: { type: 'string', description: 'Existing saved query ID to update (omit to create new).' },
							workspaceId: { type: 'string' },
							name: { type: 'string' },
							connectionId: { type: 'string' },
							database: { type: 'string' },
							sql: { type: 'string' },
							format: { type: 'string', enum: ['xlsx', 'csv', 'json', 'zip'] },
							sheetName: { type: 'string' },
							sheetField: { type: 'string' },
							defaultFilename: { type: 'string' },
							limit: { type: 'number' },
							timeoutMs: { type: 'number' }
						}
					}
				},
				{
					name: 'db_create_custom_from',
					description: 'Save a reusable virtual table query (Custom From).',
					inputSchema: {
						type: 'object',
						required: ['name', 'connectionId', 'database', 'sql'],
						properties: {
							name: { type: 'string' },
							connectionId: { type: 'string' },
							database: { type: 'string' },
							sql: { type: 'string' },
							description: { type: 'string' }
						}
					}
				},
				{
					name: 'db_run_import',
					description: 'Import rows into a table using inline mappings or a saved preset.',
					inputSchema: {
						type: 'object',
						properties: {
							presetId: { type: 'string', description: 'Existing importer preset ID.' },
							savePresetName: { type: 'string', description: 'Save configuration as a new preset.' },
							connectionId: { type: 'string' },
							database: { type: 'string' },
							targetTable: { type: 'string' },
							rows: { type: 'array', items: { type: 'object' } },
							mappings: { type: 'array', items: { type: 'object' } },
							writeMode: { type: 'string', enum: ['insert', 'upsert', 'update'] },
							duplicatePolicy: { type: 'string', enum: ['skip', 'overwrite', 'error'] },
							keyColumns: { type: 'array', items: { type: 'string' } },
							batchSize: { type: 'number' },
							stopOnError: { type: 'boolean' }
						}
					}
				}
			);
		}
	}

	if (getService(ep, 'ssh')?.enabled) {
		tools.push(
			{
				name: 'ssh_list_connections',
				description: 'List available SSH servers and active sessions.',
				inputSchema: { type: 'object', properties: {} }
			},
			{
				name: 'ssh_exec',
				description: 'Execute a command over SSH.',
				inputSchema: {
					type: 'object',
					required: ['connectionId', 'command'],
					properties: {
						connectionId: { type: 'string' },
						command: { type: 'string' },
						sessionId: { type: 'string', description: 'Reuse an existing session and its working directory.' },
						cwd: { type: 'string' }
					}
				}
			},
			{
				name: 'ssh_close_session',
				description: 'Close an active SSH session.',
				inputSchema: {
					type: 'object',
					required: ['sessionId'],
					properties: {
						sessionId: { type: 'string' }
					}
				}
			}
		);
	}

	if (getService(ep, 'sync')?.enabled) {
		tools.push(
			{
				name: 'sync_list_workspaces',
				description: 'List Sync workspaces and their configured server directories.',
				inputSchema: { type: 'object', properties: {} }
			},
			{
				name: 'sync_list_targets',
				description: 'List server targets in a Sync workspace.',
				inputSchema: {
					type: 'object',
					properties: {
						syncWorkspaceId: { type: 'string', description: 'Filter by workspace ID.' }
					}
				}
			},
			{
				name: 'sync_list_directory',
				description: 'List files and subdirectories in a Sync workspace.',
				inputSchema: {
					type: 'object',
					required: ['syncWorkspaceId'],
					properties: {
						syncWorkspaceId: { type: 'string' },
						masterTargetId: { type: 'string' },
						dir: { type: 'string' }
					}
				}
			},
			{
				name: 'sync_read_file',
				description: 'Read a file across the master and target servers in a Sync workspace.',
				inputSchema: {
					type: 'object',
					required: ['syncWorkspaceId', 'relativePath'],
					properties: {
						syncWorkspaceId: { type: 'string' },
						relativePath: { type: 'string' },
						masterTargetId: { type: 'string' },
						targetIds: { type: 'array', items: { type: 'string' } }
					}
				}
			}
		);

		if (!ro) {
			tools.push({
				name: 'sync_push',
				description: 'Push a file or directory from a master target or custom content to target servers.',
				inputSchema: {
					type: 'object',
					required: ['syncWorkspaceId', 'relativePath', 'targetIds'],
					properties: {
						syncWorkspaceId: { type: 'string' },
						relativePath: { type: 'string' },
						masterTargetId: { type: 'string' },
						targetIds: { type: 'array', items: { type: 'string' } },
						customContent: { type: 'string', description: 'Content to write instead of reading from master.' },
						includeMaster: { type: 'boolean', description: 'Also write customContent to the master server.' }
					}
				}
			});
		}
	}

	if (getService(ep, 'api')?.enabled) {
		tools.push(
			{
				name: 'api_list',
				description: 'List available APIs, endpoints, credential names, and scenarios.',
				inputSchema: { type: 'object', properties: {} }
			},
			{
				name: 'api_call',
				description: ro ? 'Call a GET API endpoint.' : 'Call an API endpoint.',
				inputSchema: {
					type: 'object',
					required: ['apiId', 'endpointIndex'],
					properties: {
						apiId: { type: 'string' },
						endpointIndex: { type: 'number' },
						credentialId: { type: 'string' },
						credentialTag: { type: 'string' },
						inputs: { type: 'object', additionalProperties: { type: 'string' } },
						body: { type: 'string' }
					}
				}
			}
		);

		if (!ro) {
			tools.push(
				{
					name: 'api_run_scenario',
					description: 'Run a saved multi-step API scenario.',
					inputSchema: {
						type: 'object',
						required: ['scenarioId'],
						properties: {
							scenarioId: { type: 'string' },
							stopAfterStepIndex: { type: 'number' }
						}
					}
				},
				{
					name: 'api_create_scenario',
					description: 'Save a new multi-step API scenario.',
					inputSchema: {
						type: 'object',
						required: ['apiId', 'name', 'steps'],
						properties: {
							apiId: { type: 'string' },
							name: { type: 'string' },
							credentialId: { type: 'string' },
							steps: { type: 'array', items: { type: 'object' } }
						}
					}
				}
			);
		}
	}

	return tools;
}

function resolveDirPath(dir: string): string {
	const trimmed = dir.trim();
	if (trimmed === '~') return os.homedir();
	if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
		return path.resolve(os.homedir(), trimmed.slice(2));
	}
	return path.resolve(trimmed);
}

async function deliverExportResult(
	result: Awaited<ReturnType<typeof runLiveExport>>,
	fallbackFilename: string,
	format: ExportFormat,
	config: McpConfig,
	requestedOutputDir?: string
): Promise<McpToolResult> {
	let fileBuffer: Buffer | null = null;
	let mimeType = 'application/octet-stream';
	if (result.downloadUrl) {
		const dlId = result.downloadUrl.split('/').pop() ?? '';
		const entry = getExportDownload(dlId);
		if (entry) {
			fileBuffer = entry.buffer;
			mimeType = entry.contentType;
		}
	} else if (result.csvContent !== undefined) {
		fileBuffer = Buffer.from(result.csvContent, 'utf-8');
		mimeType = 'text/csv; charset=utf-8';
	} else if (result.jsonContent !== undefined) {
		fileBuffer = Buffer.from(result.jsonContent, 'utf-8');
		mimeType = 'application/json; charset=utf-8';
	}

	const delivery = config.exportSettings.delivery;
	const trimmedRequestedDir = requestedOutputDir?.trim() || '';
	if (fileBuffer && delivery === 'inline-base64' && !trimmedRequestedDir) {
		return okJson({
			filename: result.filename,
			format: result.format,
			mimeType,
			bytes: fileBuffer.length,
			totalRows: result.totalRows,
			durationMs: result.durationMs,
			base64: fileBuffer.toString('base64')
		});
	}

	if (fileBuffer) {
		const outDir = trimmedRequestedDir
			? resolveDirPath(trimmedRequestedDir)
			: delivery === 'output-dir' && config.exportSettings.outputDir.trim()
				? resolveDirPath(config.exportSettings.outputDir)
				: path.join(os.tmpdir(), 'astrolabe-mcp-exports');
		await fs.mkdir(outDir, { recursive: true });
		const safeName = path.basename(result.filename || `${fallbackFilename}.${format}`);
		const savedPath = path.join(outDir, `${Date.now()}_${safeName}`);
		await fs.writeFile(savedPath, fileBuffer);
		return okJson({
			filename: result.filename,
			format: result.format,
			mimeType,
			bytes: fileBuffer.length,
			totalRows: result.totalRows,
			durationMs: result.durationMs,
			savedPath
		});
	}

	return okJson(result);
}

export async function callToolForEntrypoint(
	config: McpConfig,
	ep: McpEntrypoint,
	toolName: string,
	args: Record<string, unknown> = {}
): Promise<McpToolResult> {
	const available = listToolsForEntrypoint(ep);
	if (!available.some((t) => t.name === toolName)) {
		return {
			isError: true,
			content: [{ type: 'text', text: `Tool "${toolName}" is not enabled on entrypoint "${ep.name}".` }]
		};
	}

	try {
		const workspace = await loadWorkspace();
		const allowedDbIds = resolveAllowedDbConnectionIds(workspace, ep);
		const allowedSshIds = resolveAllowedSshConnectionIds(ep);
		const allowedSyncIds = resolveAllowedSyncWorkspaceIds(ep);
		const allowedApiIds = resolveAllowedApiIds(ep);
		const allSsh = workspace.connections.filter((c): c is SshConnection => c.type === 'ssh');

		const requireAllowedDb = (connId: string): DbConnection => {
			if (!allowedDbIds.has(connId)) {
				throw new Error(`Database connection "${connId}" is not allowed on this entrypoint.`);
			}
			const found = workspace.connections.find((c): c is DbConnection => c.type === 'db' && c.id === connId);
			if (!found) throw new Error(`Database connection "${connId}" not found.`);
			return found;
		};

		switch (toolName) {
			case 'db_list_connections': {
				const conns = workspace.connections
					.filter((c): c is DbConnection => c.type === 'db' && allowedDbIds.has(c.id))
					.map((c) => ({
						id: c.id,
						name: c.name,
						engine: c.engine,
						host: c.host,
						port: c.port,
						database: c.database
					}));
				return okJson({ connections: conns });
			}

			case 'db_list_databases': {
				const connId = String(args.connectionId ?? '');
				requireAllowedDb(connId);
				const data = await listExplorerDatabases(workspace, connId, Boolean(args.refresh));
				return okJson(data);
			}

			case 'db_list_tables': {
				const connId = String(args.connectionId ?? '');
				const database = String(args.database ?? '');
				requireAllowedDb(connId);
				if (typeof args.table === 'string' && args.table.trim()) {
					const detail = await fetchExplorerTableDetail(
						workspace,
						connId,
						database,
						args.table.trim(),
						Boolean(args.refresh)
					);
					return okJson(detail);
				}
				const objs = await listExplorerDatabaseObjects(
					workspace,
					connId,
					database,
					Boolean(args.refresh)
				);
				return okJson(objs);
			}

			case 'db_query': {
				const connId = String(args.connectionId ?? '');
				const sql = String(args.sql ?? '');
				const conn = requireAllowedDb(connId);
				const dialect = conn.engine === 'mysql' ? 'mysql' : 'pg';
				if (ep.readOnly && !isReadOnlySql(sql, dialect)) {
					throw new Error('This entrypoint is read-only. Only SELECT/SHOW/EXPLAIN/DESCRIBE queries are allowed.');
				}
				const res = await executeGeneralQuery(workspace, {
					connectionId: connId,
					database: typeof args.database === 'string' ? args.database : undefined,
					sql,
					params: (args.params as Record<string, unknown>) ?? undefined,
					timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined
				});
				return okJson(res);
			}

			case 'db_list_saved_queries': {
				const allowedWsIds = new Set(getService(ep, 'database')?.workspaceIds ?? []);
				const allSaved = await listSavedQueries(workspace.settings.dataDir);
				const list = allSaved
					.filter(
						(q) =>
							allowedDbIds.has(q.connectionId) &&
							(!q.workspaceId || allowedWsIds.has(q.workspaceId))
					)
					.map((q) => ({
						id: q.id,
						workspaceId: q.workspaceId,
						name: q.name,
						connectionId: q.connectionId,
						database: q.database,
						format: q.format ?? 'xlsx',
						params: q.params ?? [],
						sheetName: q.sheetName,
						sheetField: q.sheetField,
						defaultFilename: q.defaultFilename,
						updatedAt: q.updatedAt
					}));
				return okJson({ savedQueries: list });
			}

			case 'db_run_exporter': {
				const queryId = String(args.queryId ?? '');
				const allowedWsIds = new Set(getService(ep, 'database')?.workspaceIds ?? []);
				const allSaved = await listSavedQueries(workspace.settings.dataDir);
				const sq = allSaved.find(
					(x) => x.id === queryId && (!x.workspaceId || allowedWsIds.has(x.workspaceId))
				);
				if (!sq) throw new Error(`Saved query "${queryId}" not found or not allowed on this entrypoint.`);
				requireAllowedDb(sq.connectionId);

				const q = savedQueryToExportDefinition(sq);
				const format = (typeof args.format === 'string' ? args.format : q.format) as ExportFormat;
				const filename =
					typeof args.filename === 'string' && args.filename.trim()
						? args.filename.trim()
						: q.defaultFilename || q.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
				const paramMap = (args.params as Record<string, string>) ?? {};

				const result = await runLiveExport(workspace, {
					queries: [q],
					bundle: [{ queryId: q.id, sheetName: q.sheetName || q.name }],
					paramValuesByQuery: { [q.id]: paramMap },
					format,
					timeoutMs: q.timeoutMs || 30000,
					limit: typeof args.limit === 'number' ? args.limit : q.limit || 10000,
					filename
				});

				const outputDir = typeof args.outputDir === 'string' ? args.outputDir : undefined;
				return deliverExportResult(result, filename, format, config, outputDir);
			}

			case 'db_run_anonymous_exporter': {
				const connectionId = String(args.connectionId ?? '');
				const sql = String(args.sql ?? '');
				const conn = requireAllowedDb(connectionId);
				const dialect = conn.engine === 'mysql' ? 'mysql' : 'pg';
				if (ep.readOnly && !isReadOnlySql(sql, dialect)) {
					throw new Error('This entrypoint is read-only. Only SELECT/SHOW/EXPLAIN/DESCRIBE queries are allowed.');
				}

				const format = (typeof args.format === 'string' ? args.format : 'xlsx') as ExportFormat;
				const filename =
					typeof args.filename === 'string' && args.filename.trim()
						? args.filename.trim()
						: 'export';
				const sheetName =
					typeof args.sheetName === 'string' && args.sheetName.trim()
						? args.sheetName.trim()
						: 'Sheet1';
				const sheetField = typeof args.sheetField === 'string' ? args.sheetField.trim() : '';
				const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.round(args.limit) : 10000;
				const timeoutMs =
					typeof args.timeoutMs === 'number' && args.timeoutMs > 0 ? Math.round(args.timeoutMs) : 30000;
				const rawParams =
					args.params && typeof args.params === 'object' ? (args.params as Record<string, unknown>) : {};
				const paramMap: Record<string, string> = {};
				for (const [k, v] of Object.entries(rawParams)) {
					paramMap[k] = v == null ? '' : String(v);
				}
				const columnWidths = Array.isArray(args.columnWidths)
					? args.columnWidths
							.filter(
								(c): c is { column: string; width: number } =>
									Boolean(c && typeof c === 'object' && typeof (c as { column?: unknown }).column === 'string')
							)
							.map((c) => ({ column: c.column, width: Number(c.width) || 18 }))
					: [];

				const anonId = uid('anon_exp');
				const anonQuery: ExportQueryDefinition = {
					id: anonId,
					name: filename,
					connectionId,
					database: typeof args.database === 'string' && args.database.trim() ? args.database.trim() : undefined,
					sql,
					params: Object.keys(paramMap).map((name) => ({
						name,
						label: name,
						type: 'text',
						defaultValue: '',
						required: false
					})),
					columnWidths,
					sheetField,
					sheetName,
					format,
					timeoutMs,
					limit,
					defaultFilename: filename
				};

				const result = await runLiveExport(workspace, {
					queries: [anonQuery],
					bundle: [{ queryId: anonId, sheetName }],
					paramValuesByQuery: { [anonId]: paramMap },
					format,
					timeoutMs,
					limit,
					filename
				});

				const outputDir = typeof args.outputDir === 'string' ? args.outputDir : undefined;
				return deliverExportResult(result, filename, format, config, outputDir);
			}

			case 'db_save_query': {
				const allowedWsIds = new Set(getService(ep, 'database')?.workspaceIds ?? []);
				const workspaceId =
					typeof args.workspaceId === 'string' && args.workspaceId.trim()
						? args.workspaceId.trim()
						: undefined;
				if (workspaceId && !allowedWsIds.has(workspaceId)) {
					throw new Error(`Database workspace "${workspaceId}" is not allowed on this entrypoint.`);
				}
				const connectionId = String(args.connectionId ?? '');
				requireAllowedDb(connectionId);
				const saved = await upsertSavedQuery(
					{
						id: typeof args.id === 'string' && args.id.trim() ? args.id.trim() : uid('sq'),
						...(workspaceId ? { workspaceId } : {}),
						name: String(args.name ?? 'Saved query'),
						connectionId,
						database: String(args.database ?? ''),
						sql: String(args.sql ?? ''),
						...(typeof args.format === 'string' ? { format: args.format as ExportFormat } : {}),
						...(typeof args.sheetName === 'string' ? { sheetName: args.sheetName } : {}),
						...(typeof args.sheetField === 'string' ? { sheetField: args.sheetField } : {}),
						...(typeof args.defaultFilename === 'string'
							? { defaultFilename: args.defaultFilename }
							: {}),
						...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
						...(typeof args.timeoutMs === 'number' ? { timeoutMs: args.timeoutMs } : {}),
						updatedAt: new Date().toISOString()
					},
					workspace.settings.dataDir
				);
				return okJson({ ok: true, savedQuery: saved });
			}

			case 'db_create_custom_from': {
				const connectionId = String(args.connectionId ?? '');
				requireAllowedDb(connectionId);
				const saved = await saveCustomFrom(
					{
						id: uid('cf'),
						name: String(args.name ?? 'custom_from'),
						connectionId,
						database: String(args.database ?? ''),
						baseTable: typeof args.baseTable === 'string' ? args.baseTable : '',
						filePath: '',
						sql: String(args.sql ?? ''),
						description: typeof args.description === 'string' ? args.description : '',
						updatedAt: new Date().toISOString()
					},
					workspace.settings.dataDir
				);
				return okJson({ ok: true, customFrom: saved });
			}

			case 'db_migration_diff': {
				const srcConnId = String(args.sourceConnectionId ?? '');
				const tgtConnId = String(args.targetConnectionId ?? '');
				requireAllowedDb(srcConnId);
				requireAllowedDb(tgtConnId);
				const diff = await compareMigrationSchemas(workspace, {
					sourceConnectionId: srcConnId,
					sourceDatabase: typeof args.sourceDatabase === 'string' ? args.sourceDatabase : undefined,
					sourceTable: String(args.sourceTable ?? ''),
					targetConnectionId: tgtConnId,
					targetDatabase: typeof args.targetDatabase === 'string' ? args.targetDatabase : undefined,
					targetTable: typeof args.targetTable === 'string' ? args.targetTable : undefined,
					refresh: Boolean(args.refresh)
				});
				return okJson(diff);
			}

			case 'db_run_import': {
				const existingPreset =
					typeof args.presetId === 'string' && args.presetId.trim()
						? (workspace.importerPresets ?? []).find((p) => p.id === args.presetId)
						: undefined;
				if (args.presetId && !existingPreset) {
					throw new Error(`Importer preset "${args.presetId}" not found.`);
				}

				const connectionId = String(args.connectionId ?? existingPreset?.connectionId ?? '');
				const conn = requireAllowedDb(connectionId);
				const database = String(args.database ?? existingPreset?.database ?? conn.database ?? '');
				const targetTable = String(args.targetTable ?? existingPreset?.targetTable ?? '');
				const rows = Array.isArray(args.rows) ? (args.rows as Record<string, unknown>[]) : [];

				let mappings: ImporterColumnMapping[] = Array.isArray(args.mappings)
					? (args.mappings as ImporterColumnMapping[])
					: existingPreset?.mappings ?? [];

				if (mappings.length === 0 && rows.length > 0) {
					mappings = Object.keys(rows[0]).map((col, idx) => ({
						id: `m_${idx}`,
						sourceField: col,
						sourceType: 'string',
						targetColumn: col,
						outputName: col,
						ignore: false,
						transform: 'none'
					}));
				}

				const writeMode = (args.writeMode ?? existingPreset?.writeMode ?? 'insert') as ImporterWriteMode;
				const duplicatePolicy = (args.duplicatePolicy ?? existingPreset?.duplicatePolicy ?? 'skip') as ImporterDuplicatePolicy;
				const keyColumns = Array.isArray(args.keyColumns)
					? (args.keyColumns as string[])
					: existingPreset?.keyColumns ?? [];
				const batchSize = typeof args.batchSize === 'number' ? args.batchSize : existingPreset?.batchSize ?? 500;
				const stopOnError = typeof args.stopOnError === 'boolean' ? args.stopOnError : existingPreset?.stopOnError ?? false;

				let savedPreset: ImporterPreset | undefined;
				if (typeof args.savePresetName === 'string' && args.savePresetName.trim()) {
					savedPreset = {
						id: uid('imp'),
						name: args.savePresetName.trim(),
						connectionId,
						database,
						targetTable,
						mappings,
						writeMode,
						duplicatePolicy,
						keyColumns,
						batchSize,
						stopOnError
					};
					await saveImporterPreset(savedPreset, workspace.settings.dataDir);
				}

				if (rows.length === 0) {
					return okJson({ ok: true, savedPreset, note: 'Preset saved (no rows provided to execute).' });
				}

				const result = await executeDataImport(workspace, {
					defaultConnectionId: connectionId,
					defaultDatabase: database,
					datasetRuns: [
						{
							datasetName: savedPreset?.name || existingPreset?.name || 'mcp-import',
							connectionId,
							database,
							targetTable,
							mappings,
							rows
						}
					],
					writeMode,
					duplicatePolicy,
					keyColumns,
					batchSize,
					stopOnError
				});
				return okJson({ ...result, ...(savedPreset ? { savedPreset } : {}) });
			}

			case 'ssh_list_connections': {
				const servers = allSsh
					.filter((c) => allowedSshIds.has(c.id))
					.map((c) => ({
						id: c.id,
						name: c.name,
						host: c.host,
						port: c.port,
						user: c.user,
						via: c.via || undefined
					}));
				return okJson({
					servers,
					activeSessions: mcpSshSessions.listSessions(allowedSshIds)
				});
			}

			case 'ssh_exec': {
				const connId = String(args.connectionId ?? '');
				if (!allowedSshIds.has(connId)) {
					throw new Error(`SSH server "${connId}" is not allowed on this entrypoint.`);
				}
				const ssh = allSsh.find((c) => c.id === connId);
				if (!ssh) throw new Error(`SSH server "${connId}" not found.`);
				const out = await mcpSshSessions.exec({
					ssh,
					allSsh,
					command: String(args.command ?? ''),
					sessionId: typeof args.sessionId === 'string' ? args.sessionId : undefined,
					cwd: typeof args.cwd === 'string' ? args.cwd : undefined,
					limits: config.sshLimits
				});
				return okJson(out);
			}

			case 'ssh_close_session': {
				const closed = mcpSshSessions.closeSession(String(args.sessionId ?? ''));
				return okJson({ ok: true, closed });
			}

			case 'sync_list_workspaces': {
				const sshById = new Map(allSsh.map((c) => [c.id, c]));
				const list = workspace.syncWorkspaces
					.filter((w) => allowedSyncIds.has(w.id))
					.map((w) => ({
						id: w.id,
						name: w.name,
						masterTargetId: w.masterTargetId,
						targets: w.targets.map((t) => {
							const ssh = sshById.get(t.connectionId);
							return {
								id: t.id,
								label: t.label,
								connectionId: t.connectionId,
								serverName: ssh?.name,
								host: ssh?.host,
								port: ssh?.port,
								workingDir: t.workingDir,
								enabled: t.enabled,
								isMaster: t.id === w.masterTargetId
							};
						})
					}));
				return okJson({ workspaces: list });
			}

			case 'sync_list_targets': {
				const sshById = new Map(allSsh.map((c) => [c.id, c]));
				const filterWsId = typeof args.syncWorkspaceId === 'string' ? args.syncWorkspaceId.trim() : '';
				if (filterWsId && !allowedSyncIds.has(filterWsId)) {
					throw new Error(`Sync workspace "${filterWsId}" is not allowed on this entrypoint.`);
				}
				const workspaces = workspace.syncWorkspaces.filter((w) =>
					filterWsId ? w.id === filterWsId : allowedSyncIds.has(w.id)
				);
				if (filterWsId && workspaces.length === 0) {
					throw new Error(`Sync workspace "${filterWsId}" not found.`);
				}
				const targets = workspaces.flatMap((w) =>
					w.targets.map((t) => {
						const isLocal = t.type === 'local';
						const ssh = isLocal ? undefined : sshById.get(t.connectionId);
						return {
							syncWorkspaceId: w.id,
							syncWorkspaceName: w.name,
							id: t.id,
							type: isLocal ? 'local' : 'ssh',
							label: t.label,
							connectionId: isLocal ? '' : t.connectionId,
							serverName: ssh?.name,
							host: ssh?.host,
							port: ssh?.port,
							workingDir: t.workingDir,
							enabled: t.enabled,
							isMaster: t.id === w.masterTargetId
						};
					})
				);
				return okJson({ targets });
			}

			case 'sync_list_directory': {
				const swId = String(args.syncWorkspaceId ?? '');
				if (!allowedSyncIds.has(swId)) {
					throw new Error(`Sync workspace "${swId}" is not allowed on this entrypoint.`);
				}
				const sw = workspace.syncWorkspaces.find((w) => w.id === swId);
				if (!sw) throw new Error(`Sync workspace "${swId}" not found.`);
				const masterId = String(args.masterTargetId || sw.masterTargetId || sw.targets[0]?.id || '');
				const dir = typeof args.dir === 'string' ? args.dir : '';
				const res = await sftpSyncDriver.compare(sw, masterId, '', dir, dir, allSsh);
				return okJson({
					dir: res.resolvedDir ?? dir,
					entries: res.masterEntries
				});
			}

			case 'sync_read_file': {
				const swId = String(args.syncWorkspaceId ?? '');
				if (!allowedSyncIds.has(swId)) {
					throw new Error(`Sync workspace "${swId}" is not allowed on this entrypoint.`);
				}
				const sw = workspace.syncWorkspaces.find((w) => w.id === swId);
				if (!sw) throw new Error(`Sync workspace "${swId}" not found.`);
				const relPath = String(args.relativePath ?? '');
				const masterId = String(args.masterTargetId || sw.masterTargetId || sw.targets[0]?.id || '');
				const requestedTargets = Array.isArray(args.targetIds)
					? (args.targetIds as string[])
					: sw.targets.filter((t) => t.id !== masterId).map((t) => t.id);

				const filesByTarget: Record<string, { label: string; exists: boolean; content?: string }> = {};
				const parentDir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';

				for (const tid of requestedTargets.length > 0 ? requestedTargets : ['']) {
					const cmp = await sftpSyncDriver.compare(sw, masterId, tid, parentDir, relPath, allSsh);
					if (!filesByTarget[masterId]) {
						const mTarget = sw.targets.find((t) => t.id === masterId);
						filesByTarget[masterId] = {
							label: mTarget?.label || mTarget?.workingDir || masterId,
							exists: true,
							content: cmp.masterFileContent
						};
					}
					if (tid && tid !== masterId) {
						const tObj = sw.targets.find((t) => t.id === tid);
						filesByTarget[tid] = {
							label: tObj?.label || tObj?.workingDir || tid,
							exists: cmp.targetExists,
							content: cmp.targetFileContent
						};
					}
				}
				return okJson({ relativePath: relPath, masterTargetId: masterId, filesByTarget });
			}

			case 'sync_push': {
				const swId = String(args.syncWorkspaceId ?? '');
				if (!allowedSyncIds.has(swId)) {
					throw new Error(`Sync workspace "${swId}" is not allowed on this entrypoint.`);
				}
				const sw = workspace.syncWorkspaces.find((w) => w.id === swId);
				if (!sw) throw new Error(`Sync workspace "${swId}" not found.`);
				const relPath = String(args.relativePath ?? '');
				const masterId = String(args.masterTargetId || sw.masterTargetId || sw.targets[0]?.id || '');
				const targetIds = Array.isArray(args.targetIds) ? (args.targetIds as string[]) : [];

				const effectiveSw: SyncWorkspace = {
					...sw,
					masterTargetId: masterId,
					targets: sw.targets.map((t) =>
						t.id === masterId ? t : { ...t, enabled: targetIds.includes(t.id) }
					)
				};

				const customMaster =
					typeof args.customContent === 'string'
						? {
								relativePath: relPath,
								content: args.customContent,
								includeMaster: Boolean(args.includeMaster)
							}
						: undefined;

				const res = await sftpSyncDriver.sync(
					effectiveSw,
					masterId,
					[relPath],
					allSsh,
					undefined,
					customMaster
				);
				return okJson(res);
			}

			case 'api_list': {
				const apis = workspace.apis
					.filter((a) => allowedApiIds.has(a.id))
					.map((a) => ({
						id: a.id,
						slug: a.slug,
						name: a.name,
						protocol: a.protocol,
						base: a.base,
						endpoints: a.endpoints.map((e, idx) => ({
							index: idx,
							id: e.id,
							method: e.method,
							path: e.path,
							name: e.name,
							params: e.params
						})),
						credentials: workspace.credentials
							.filter((c) => c.api === a.id)
							.map((c) => ({ id: c.id, name: c.name, source: c.source })),
						scenarios: workspace.scenarios
							.filter((s) => s.api === a.id)
							.map((s) => ({ id: s.id, name: s.name, stepCount: s.steps.length }))
					}));
				return okJson({ apis });
			}

			case 'api_call': {
				const apiId = String(args.apiId ?? '');
				if (!allowedApiIds.has(apiId)) {
					throw new Error(`API "${apiId}" is not allowed on this entrypoint.`);
				}
				const api = workspace.apis.find((a) => a.id === apiId);
				if (!api) throw new Error(`API "${apiId}" not found.`);
				const epIdx = Number(args.endpointIndex ?? 0);
				const endpoint = api.endpoints[epIdx];
				if (!endpoint) throw new Error(`Endpoint index ${epIdx} not found on API "${api.name}".`);
				if (ep.readOnly && endpoint.method !== 'GET') {
					throw new Error(`This entrypoint is read-only. Cannot call ${endpoint.method} endpoint.`);
				}
				const defaultCred = workspace.credentials.find((c) => c.api === apiId);
				const res = await executeApiRequest({
					apiId,
					endpointIndex: epIdx,
					credentialId: String(args.credentialId || defaultCred?.id || ''),
					credentialTag: typeof args.credentialTag === 'string' ? args.credentialTag : undefined,
					inputs: (args.inputs as Record<string, string>) ?? undefined,
					body: typeof args.body === 'string' ? args.body : undefined
				});
				return okJson(res);
			}

			case 'api_run_scenario': {
				const scenarioId = String(args.scenarioId ?? '');
				const sc = workspace.scenarios.find((s) => s.id === scenarioId);
				if (!sc || !allowedApiIds.has(sc.api)) {
					throw new Error(`Scenario "${scenarioId}" not found or not allowed on this entrypoint.`);
				}
				const res = await executeScenario(scenarioId, {
					stopAfterStepIndex: typeof args.stopAfterStepIndex === 'number' ? args.stopAfterStepIndex : undefined
				});
				return okJson(res);
			}

			case 'api_create_scenario': {
				const apiId = String(args.apiId ?? '');
				if (!allowedApiIds.has(apiId)) {
					throw new Error(`API "${apiId}" is not allowed on this entrypoint.`);
				}
				const api = workspace.apis.find((a) => a.id === apiId);
				if (!api) throw new Error(`API "${apiId}" not found.`);
				const scenario: ScenarioDefinition = {
					id: uid('sc'),
					api: apiId,
					name: String(args.name ?? 'New Scenario'),
					credentialId: String(args.credentialId ?? ''),
					steps: Array.isArray(args.steps) ? (args.steps as ScenarioDefinition['steps']) : []
				};
				await saveScenario(api.id, scenario, workspace.settings.dataDir);
				return okJson({ ok: true, scenario });
			}

			default:
				return {
					isError: true,
					content: [{ type: 'text', text: `Unknown tool "${toolName}".` }]
				};
		}
	} catch (err) {
		return {
			isError: true,
			content: [
				{
					type: 'text',
					text: err instanceof Error ? err.message : String(err || 'Tool execution failed')
				}
			]
		};
	}
}
