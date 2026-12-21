import path from 'node:path';
import { pathToFileURL } from 'node:url';
import util from 'node:util';
import * as i18n from '$lib/paraglide/messages';
import type {
	CommandExecutionResult,
	CommandLogEntry,
	CommandProgressItem,
	CommandProgressStatus,
	CommandStreamEvent,
	CredentialDefinition,
	ImporterColumnMapping,
	ImporterDuplicatePolicy,
	ImporterInspectResponse,
	ImporterPreset,
	ImporterPreviewResponse,
	ImporterRunResult,
	ImporterWriteMode,
	SshConnection
} from '$lib/types/workspace';
import {
	executeDataImport,
	getImporterTableColumns,
	inspectImportSource,
	validateImportDataset,
	type ExecuteImportDatasetRun,
	type ImporterFileInput
} from '../db/importer-engine';
import { openDbSession, type DbSession } from '../drivers/db-session';
import { getProtocolAdapter } from '../protocols';
import { sshTunnelProvider } from '../tunnel/ssh';
import { resolveWorkspaceRoot } from '../workspace/config';
import { loadWorkspace } from '../workspace/fs-store';
import { resolveCredentialValues } from './query-runner';

export interface CommandDbClient {
	query: (
		sql: string,
		params?: Record<string, unknown> | Array<Record<string, unknown>>
	) => Promise<unknown[]>;
	execute: (
		sql: string,
		params?: Record<string, unknown> | Array<Record<string, unknown>>
	) => Promise<{ affectedRows: number; rowCount: number }>;
	batchInsert: (table: string, rows: Record<string, unknown>[]) => Promise<{ affectedRows: number }>;
	upsert: (
		table: string,
		keyColumn: string,
		rows: Record<string, unknown>[]
	) => Promise<{ affectedRows: number }>;
}

export interface CommandSshClient {
	exec: (command: string) => Promise<{ stdout: string; stderr: string; code: number }>;
	status: () => Promise<{ connected: boolean; host: string; user: string; latencyMs?: number; message?: string }>;
}

export interface CommandApiClient {
	call: (endpointNameOrPath: string, inputs?: Record<string, string>, body?: string) => Promise<unknown>;
}

export interface CommandImportRunOptions {
	connectionId?: string;
	database?: string;
	table: string;
	rows?: Record<string, unknown>[];
	content?: string | Buffer;
	filePath?: string;
	filename?: string;
	datasetName?: string;
	mappings?: ImporterColumnMapping[];
	columnMap?: Record<string, string>;
	writeMode?: ImporterWriteMode;
	duplicatePolicy?: ImporterDuplicatePolicy;
	keyColumns?: string[];
	batchSize?: number;
	stopOnError?: boolean;
}

export interface CommandImportClient {
	run: (options: CommandImportRunOptions) => Promise<ImporterRunResult>;
	runPreset: (
		presetIdOrName: string,
		input: {
			rows?: Record<string, unknown>[];
			content?: string | Buffer;
			filePath?: string;
			filename?: string;
			connectionId?: string;
			database?: string;
			datasetRuns?: Array<{ datasetName: string; rows: Record<string, unknown>[] }>;
		}
	) => Promise<ImporterRunResult>;
	validate: (options: CommandImportRunOptions) => Promise<ImporterPreviewResponse>;
	inspect: (input: {
		content?: string | Buffer;
		filePath?: string;
		filename: string;
		connectionId?: string;
		database?: string;
		targetTable?: string;
	}) => Promise<ImporterInspectResponse>;
}

export interface CommandProgressOptions {
	id?: string;
	total?: number | null;
	current?: number;
	detail?: string;
}

export interface CommandProgressPatch {
	label?: string;
	current?: number;
	total?: number | null;
	detail?: string;
	status?: CommandProgressStatus;
}

export interface CommandProgressHandle {
	readonly id: string;
	update: (
		currentOrPatch: number | CommandProgressPatch,
		detailOrOptions?: string | Omit<CommandProgressPatch, 'current'>
	) => void;
	set: (patch: CommandProgressPatch) => void;
	increment: (delta?: number, detail?: string) => void;
	complete: (detail?: string) => void;
	fail: (detail?: string) => void;
	remove: () => void;
}

export interface CommandProgressFactory {
	(label: string, options?: CommandProgressOptions): CommandProgressHandle;
	create: (label: string, options?: CommandProgressOptions) => CommandProgressHandle;
}

export interface CommandExecutionOptions {
	onEvent?: (event: CommandStreamEvent) => void;
	signal?: AbortSignal;
}

export interface CommandContext {
	args: Record<string, unknown>;
	shared: Record<string, (...args: unknown[]) => unknown>;
	db: (connectionId: string) => CommandDbClient;
	ssh: (connectionId: string) => CommandSshClient;
	api: (slugOrId: string, credentialId?: string) => CommandApiClient;
	import: CommandImportClient;
	log: (...parts: unknown[]) => void;
	progress: CommandProgressFactory;
	signal: AbortSignal;
}

function getWorkspaceRoot(customDir?: string): string {
	return resolveWorkspaceRoot(customDir);
}

function sanitizeForJson(value: unknown, seen = new WeakSet<object>()): unknown {
	if (value === null || value === undefined) return value;
	if (typeof value === 'bigint') return value.toString();
	if (value instanceof Error) {
		return { name: value.name, message: value.message, stack: value.stack };
	}
	if (typeof value !== 'object') return value;
	if (seen.has(value)) return '[Circular]';
	seen.add(value);
	if (Array.isArray(value)) {
		return value.map((v) => sanitizeForJson(v, seen));
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		out[k] = sanitizeForJson(v, seen);
	}
	return out;
}

/**
 * Dynamically imports all `.mjs` helpers from `./workspace/shared/` with cache-busting
 * so code edits take effect immediately without restarting the server.
 */
async function loadSharedHelpers(
	workspaceRoot: string,
	filenames: string[]
): Promise<Record<string, (...args: unknown[]) => unknown>> {
	const shared: Record<string, (...args: unknown[]) => unknown> = {};
	const sharedDir = path.join(workspaceRoot, 'shared');
	const cacheBust = `?t=${Date.now()}`;

	for (const file of filenames) {
		const fullPath = path.join(sharedDir, path.basename(file));
		const mod = (await import(pathToFileURL(fullPath).href + cacheBust)) as Record<string, unknown>;
		for (const [exportName, exportVal] of Object.entries(mod)) {
			if (exportName === 'default' && exportVal && typeof exportVal === 'object') {
				Object.assign(shared, exportVal as Record<string, (...args: unknown[]) => unknown>);
			} else if (typeof exportVal === 'function') {
				shared[exportName] = exportVal as (...args: unknown[]) => unknown;
			}
		}
	}
	return shared;
}

function toCommandFileInput(input: {
	content?: string | Buffer;
	filePath?: string;
	filename: string;
}): ImporterFileInput {
	if (input.filePath) {
		return {
			filename: input.filename || input.filePath,
			filePath: input.filePath
		};
	}
	const buf =
		Buffer.isBuffer(input.content)
			? input.content
			: Buffer.from(String(input.content ?? ''), 'utf-8');
	return {
		filename: input.filename,
		sizeBytes: buf.length,
		buffer: buf
	};
}

async function resolveCommandMappings(
	workspace: Awaited<ReturnType<typeof loadWorkspace>>,
	options: CommandImportRunOptions,
	fileInput?: ImporterFileInput
): Promise<ImporterColumnMapping[]> {
	if (Array.isArray(options.mappings) && options.mappings.length > 0) {
		return options.mappings;
	}
	if (options.columnMap && Object.keys(options.columnMap).length > 0) {
		return Object.entries(options.columnMap).map(([sourceField, targetColumn], idx) => ({
			id: `cmd_map_${idx}_${sourceField}`,
			sourceField,
			sourceType: 'unknown',
			targetColumn,
			outputName: targetColumn,
			ignore: !targetColumn,
			transform: 'none',
			required: false
		}));
	}

	const targetCols = await getImporterTableColumns(workspace, {
		connectionId: options.connectionId,
		database: options.database,
		targetTable: options.table
	});
	const sourceFields = new Set<string>();
	if (Array.isArray(options.rows)) {
		for (const row of options.rows.slice(0, 25)) {
			for (const k of Object.keys(row)) sourceFields.add(k);
		}
	} else if (fileInput) {
		const inspected = await inspectImportSource(workspace, fileInput, {
			connectionId: options.connectionId,
			database: options.database,
			targetTable: options.table
		});
		const ds =
			inspected.datasets.find((d) => d.name === options.datasetName) ?? inspected.datasets[0];
		for (const c of ds?.columns ?? []) sourceFields.add(c.name);
	}

	return Array.from(sourceFields).map((sourceField, idx) => {
		const match =
			targetCols.find((tc) => tc.name.toLowerCase() === sourceField.toLowerCase()) ??
			targetCols.find(
				(tc) =>
					tc.name.toLowerCase().replace(/_/g, '') ===
					sourceField.toLowerCase().replace(/[^a-z0-9]/g, '')
			);
		return {
			id: `cmd_auto_${idx}_${sourceField}`,
			sourceField,
			sourceType: 'unknown',
			targetColumn: match?.name || '',
			outputName: match?.name || sourceField,
			ignore: !match,
			transform: 'none',
			required: match ? !match.nullable : false
		};
	});
}

/**
 * Executes a Command Mode `.mjs` script from `./workspace/commands/` with a live
 * CommandContext providing DB helpers, SSH clients, API clients, and shared helpers.
 */
export async function executeCommandScript(
	filename: string,
	args: Record<string, unknown> = {},
	options: CommandExecutionOptions = {}
): Promise<CommandExecutionResult> {
	const startedAt = Date.now();
	const workspace = await loadWorkspace();
	const script = workspace.commands.find(
		(c) => c.filename === filename || c.name === filename
	);

	if (!script) {
		return {
			ok: false,
			durationMs: Date.now() - startedAt,
			logs: [],
			progress: [],
			result: null,
			error: i18n.srv_cmd_script_not_found({ filename })
		};
	}

	const workspaceRoot = getWorkspaceRoot(workspace.settings.dataDir);
	const logs: CommandLogEntry[] = [];
	const openSessions = new Map<string, Promise<DbSession>>();
	const emit = options.onEvent;
	const signal = options.signal ?? new AbortController().signal;

	// Managed progress bars with per-bar trailing throttle to avoid flooding NDJSON streams
	const PROGRESS_THROTTLE_MS = 60;
	let progressSeq = 0;
	const progressBars = new Map<string, CommandProgressItem>();
	const lastEmittedAt = new Map<string, number>();
	const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const dirtyBars = new Set<string>();

	const normalizeTotal = (total: number | null | undefined): number | null =>
		typeof total === 'number' && Number.isFinite(total) && total >= 0 ? total : null;

	const normalizeCurrent = (current: number | undefined): number =>
		typeof current === 'number' && Number.isFinite(current) ? current : 0;

	const snapshotBar = (bar: CommandProgressItem): CommandProgressItem => ({ ...bar });

	const emitBarImmediate = (id: string, type: 'progress_create' | 'progress_update') => {
		const timer = pendingTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			pendingTimers.delete(id);
		}
		dirtyBars.delete(id);
		const bar = progressBars.get(id);
		if (!bar) return;
		lastEmittedAt.set(id, Date.now());
		emit?.({ type, bar: snapshotBar(bar) });
	};

	const scheduleBarUpdate = (id: string) => {
		if (!emit) return;
		const now = Date.now();
		const last = lastEmittedAt.get(id) ?? 0;
		const elapsed = now - last;
		if (elapsed >= PROGRESS_THROTTLE_MS) {
			emitBarImmediate(id, 'progress_update');
			return;
		}
		dirtyBars.add(id);
		if (!pendingTimers.has(id)) {
			const delay = Math.max(1, PROGRESS_THROTTLE_MS - elapsed);
			const timer = setTimeout(() => {
				pendingTimers.delete(id);
				if (dirtyBars.has(id) && progressBars.has(id)) {
					emitBarImmediate(id, 'progress_update');
				}
			}, delay);
			pendingTimers.set(id, timer);
		}
	};

	const clearAllProgressTimers = () => {
		for (const timer of pendingTimers.values()) {
			clearTimeout(timer);
		}
		pendingTimers.clear();
	};

	const flushProgressBars = (failRunning: boolean) => {
		clearAllProgressTimers();
		if (failRunning) {
			const nowIso = new Date().toISOString();
			for (const bar of progressBars.values()) {
				if (bar.status === 'running') {
					bar.status = 'error';
					bar.updatedAt = nowIso;
					dirtyBars.add(bar.id);
				}
			}
		}
		for (const id of Array.from(dirtyBars)) {
			if (progressBars.has(id)) {
				emitBarImmediate(id, 'progress_update');
			}
		}
		dirtyBars.clear();
	};

	const createProgressBar = (
		label: string,
		barOptions: CommandProgressOptions = {}
	): CommandProgressHandle => {
		const requestedId = barOptions.id?.trim();
		const id = requestedId && !progressBars.has(requestedId) ? requestedId : `prog_${++progressSeq}`;
		const bar: CommandProgressItem = {
			id,
			label: String(label || `Task ${progressSeq}`),
			current: normalizeCurrent(barOptions.current),
			total: normalizeTotal(barOptions.total),
			detail: barOptions.detail !== undefined ? String(barOptions.detail) : undefined,
			status: 'running',
			updatedAt: new Date().toISOString()
		};
		progressBars.set(id, bar);
		emitBarImmediate(id, 'progress_create');

		const applyPatch = (patch: CommandProgressPatch) => {
			const active = progressBars.get(id);
			if (!active) return;
			const prevStatus = active.status;
			if (patch.label !== undefined) active.label = String(patch.label);
			if (patch.current !== undefined) active.current = normalizeCurrent(patch.current);
			if (patch.total !== undefined) active.total = normalizeTotal(patch.total);
			if (patch.detail !== undefined) active.detail = String(patch.detail);
			if (patch.status !== undefined) active.status = patch.status;
			active.updatedAt = new Date().toISOString();

			if (active.status !== prevStatus && active.status !== 'running') {
				emitBarImmediate(id, 'progress_update');
			} else {
				scheduleBarUpdate(id);
			}
		};

		const handle: CommandProgressHandle = {
			get id() {
				return id;
			},
			update: (currentOrPatch, detailOrOptions) => {
				if (typeof currentOrPatch === 'number') {
					const patch: CommandProgressPatch = { current: currentOrPatch };
					if (typeof detailOrOptions === 'string') {
						patch.detail = detailOrOptions;
					} else if (detailOrOptions && typeof detailOrOptions === 'object') {
						Object.assign(patch, detailOrOptions);
					}
					applyPatch(patch);
				} else if (currentOrPatch && typeof currentOrPatch === 'object') {
					applyPatch(currentOrPatch);
				}
			},
			set: (patch) => {
				if (patch && typeof patch === 'object') {
					applyPatch(patch);
				}
			},
			increment: (delta = 1, detail) => {
				const active = progressBars.get(id);
				if (!active) return;
				const step = typeof delta === 'number' && Number.isFinite(delta) ? delta : 1;
				active.current += step;
				if (detail !== undefined) active.detail = String(detail);
				active.updatedAt = new Date().toISOString();
				scheduleBarUpdate(id);
			},
			complete: (detail) => {
				const active = progressBars.get(id);
				if (!active) return;
				if (active.total !== null && active.current < active.total) {
					active.current = active.total;
				}
				if (detail !== undefined) active.detail = String(detail);
				active.status = 'done';
				active.updatedAt = new Date().toISOString();
				emitBarImmediate(id, 'progress_update');
			},
			fail: (detail) => {
				const active = progressBars.get(id);
				if (!active) return;
				if (detail !== undefined) active.detail = String(detail);
				active.status = 'error';
				active.updatedAt = new Date().toISOString();
				emitBarImmediate(id, 'progress_update');
			},
			remove: () => {
				if (!progressBars.has(id)) return;
				const timer = pendingTimers.get(id);
				if (timer) {
					clearTimeout(timer);
					pendingTimers.delete(id);
				}
				dirtyBars.delete(id);
				lastEmittedAt.delete(id);
				progressBars.delete(id);
				emit?.({ type: 'progress_remove', id });
			}
		};

		return handle;
	};

	const progressFactory = Object.assign(
		(label: string, barOptions?: CommandProgressOptions) => createProgressBar(label, barOptions),
		{ create: createProgressBar }
	) as CommandProgressFactory;

	const pushLog = (level: CommandLogEntry['level'], ...parts: unknown[]) => {
		const message = parts
			.map((p) => (typeof p === 'string' ? p : util.inspect(p, { depth: 4, breakLength: 100 })))
			.join(' ');
		const entry: CommandLogEntry = {
			level,
			message,
			timestamp: new Date().toISOString()
		};
		logs.push(entry);
		emit?.({ type: 'log', entry });
	};

	const getDbSession = (connectionId: string): Promise<DbSession> => {
		let pending = openSessions.get(connectionId);
		if (!pending) {
			pending = openDbSession(workspace, connectionId);
			openSessions.set(connectionId, pending);
		}
		return pending;
	};

	try {
		const shared = await loadSharedHelpers(
			workspaceRoot,
			workspace.sharedHelpers.map((h) => h.filename)
		);

		const ctx: CommandContext = {
			args,
			shared,
			log: (...parts: unknown[]) => pushLog('info', ...parts),
			progress: progressFactory,
			signal,

			db: (connectionId: string): CommandDbClient => ({
				query: async (sql, params) => {
					const session = await getDbSession(connectionId);
					if (Array.isArray(params)) {
						const res = await session.driver.batchExecute(session.handle, sql, params);
						return res.rows;
					}
					const res = await session.driver.query(session.handle, sql, params ?? {});
					return res.rows;
				},
				execute: async (sql, params) => {
					const session = await getDbSession(connectionId);
					const res = Array.isArray(params)
						? await session.driver.batchExecute(session.handle, sql, params)
						: await session.driver.execute(session.handle, sql, params ?? {});
					return {
						affectedRows: res.affectedRows ?? res.rowCount,
						rowCount: res.rowCount
					};
				},
				batchInsert: async (table, rows) => {
					const session = await getDbSession(connectionId);
					const res = await session.driver.batchInsert(session.handle, table, rows);
					return { affectedRows: res.affectedRows ?? res.rowCount };
				},
				upsert: async (table, keyColumn, rows) => {
					const session = await getDbSession(connectionId);
					const res = await session.driver.upsert(session.handle, table, keyColumn, rows);
					return { affectedRows: res.affectedRows ?? res.rowCount };
				}
			}),

			ssh: (connectionId: string): CommandSshClient => {
				const sshConnections = workspace.connections.filter(
					(c): c is SshConnection => c.type === 'ssh'
				);
				const sshConn = sshConnections.find((c) => c.id === connectionId);
				if (!sshConn) {
					throw new Error(i18n.srv_ssh_conn_not_found({ id: connectionId }));
				}
				return {
					exec: async (command: string) =>
						sshTunnelProvider.execCommand(sshConn, command, sshConnections),
					status: async () => {
						const res = await sshTunnelProvider.testTunnel(sshConn, sshConnections);
						return {
							connected: res.ok,
							host: sshConn.host,
							user: sshConn.user,
							latencyMs: res.latencyMs,
							message: res.message
						};
					}
				};
			},

			api: (slugOrId: string, credentialId?: string): CommandApiClient => {
				const apiDef = workspace.apis.find(
					(a) => a.slug === slugOrId || a.id === slugOrId || a.name === slugOrId
				);
				if (!apiDef) {
					throw new Error(i18n.srv_fs_api_not_found({ id: slugOrId }));
				}
				const cred: CredentialDefinition | null = credentialId
					? (workspace.credentials.find((c) => c.id === credentialId) ?? null)
					: (workspace.credentials.find((c) => c.api === apiDef.id) ?? null);

				return {
					call: async (endpointNameOrPath, inputs = {}, body) => {
						const ep =
							apiDef.endpoints.find(
								(e) =>
									e.name.toLowerCase() === endpointNameOrPath.toLowerCase() ||
									e.path === endpointNameOrPath ||
									e.id === endpointNameOrPath
							) ?? apiDef.endpoints[0];
						if (!ep) {
							throw new Error(i18n.srv_cmd_endpoint_not_found({ endpoint: endpointNameOrPath, api: apiDef.name }));
						}

						const resolvedCredentials = await resolveCredentialValues(workspace, apiDef, cred);
						const mergedInputs: Record<string, string> = {};
						for (const p of ep.params) {
							if (p.key) mergedInputs[p.key] = p.value;
						}
						Object.assign(mergedInputs, inputs);

						let tunnel = null;
						if (cred?.via) {
							const sshConnections = workspace.connections.filter(
								(c): c is SshConnection => c.type === 'ssh'
							);
							const ssh = sshConnections.find((c) => c.id === cred.via);
							if (ssh) {
								const baseUrl = (apiDef.base || apiDef.wsdl || '').replace(
									/\{([A-Za-z0-9_.-]+)\}/g,
									(m, k: string) => resolvedCredentials[k] || m
								);
								const parsed = new URL(baseUrl);
								tunnel = await sshTunnelProvider.openTunnel(
									ssh,
									parsed.hostname,
									Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80),
									sshConnections
								);
							}
						}

						try {
							const adapter = getProtocolAdapter(apiDef.protocol);
							return await adapter.executeRequest({
								api: apiDef,
								endpoint: ep,
								credential: cred,
								resolvedCredentials,
								inputs: mergedInputs,
								body: body ?? ep.body,
								tunnel
							});
						} finally {
							if (tunnel) {
								await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
							}
						}
					}
				};
			},

			import: {
				inspect: async (input) => {
					const fileInput = toCommandFileInput(input);
					return await inspectImportSource(workspace, fileInput, {
						connectionId: input.connectionId,
						database: input.database,
						targetTable: input.targetTable
					});
				},
				validate: async (options) => {
					const fileInput =
						options.content !== undefined || options.filePath
							? toCommandFileInput({
									content: options.content,
									filePath: options.filePath,
									filename: options.filename || 'data.json'
								})
							: undefined;
					const resolvedMappings = await resolveCommandMappings(workspace, options, fileInput);
					return await validateImportDataset(workspace, {
						input: fileInput,
						rows: options.rows,
						datasetName: options.datasetName || options.filename || 'dataset',
						connectionId: options.connectionId,
						database: options.database,
						targetTable: options.table,
						mappings: resolvedMappings,
						keyColumns: options.keyColumns
					});
				},
				run: async (options) => {
					const fileInput =
						options.content !== undefined || options.filePath
							? toCommandFileInput({
									content: options.content,
									filePath: options.filePath,
									filename: options.filename || 'data.json'
								})
							: undefined;
					const resolvedMappings = await resolveCommandMappings(workspace, options, fileInput);
					return await executeDataImport(workspace, {
						input: fileInput,
						defaultConnectionId: options.connectionId,
						defaultDatabase: options.database,
						datasetRuns: [
							{
								datasetName: options.datasetName || options.filename || 'dataset',
								connectionId: options.connectionId,
								database: options.database,
								targetTable: options.table,
								mappings: resolvedMappings,
								rows: options.rows
							}
						],
						writeMode: options.writeMode,
						duplicatePolicy: options.duplicatePolicy,
						keyColumns: options.keyColumns,
						batchSize: options.batchSize,
						stopOnError: options.stopOnError
					});
				},
				runPreset: async (presetIdOrName, input) => {
					const preset: ImporterPreset | undefined = (workspace.importerPresets ?? []).find(
						(p) => p.id === presetIdOrName || p.name.toLowerCase() === presetIdOrName.toLowerCase()
					);
					if (!preset) {
						throw new Error(i18n.srv_cmd_preset_not_found({ preset: presetIdOrName }));
					}
					const fileInput =
						input.content !== undefined || input.filePath
							? toCommandFileInput({
									content: input.content,
									filePath: input.filePath,
									filename: input.filename || 'data.json'
								})
							: undefined;

					const presetDatasets =
						preset.datasets && preset.datasets.length > 0
							? preset.datasets.filter((d) => d.include && d.targetTable)
							: [
									{
										datasetName: input.filename || 'dataset',
										include: true,
										targetTable: preset.targetTable,
										mappings: preset.mappings
									}
								];

					const datasetRuns: ExecuteImportDatasetRun[] = presetDatasets.map((ds) => {
						const matchedRows =
							input.datasetRuns?.find(
								(r) => r.datasetName.toLowerCase() === ds.datasetName.toLowerCase()
							)?.rows ?? (presetDatasets.length === 1 ? input.rows : undefined);
						const dsWithDest = ds as typeof ds & { connectionId?: string; database?: string };
						return {
							datasetName: ds.datasetName || input.filename || 'dataset',
							connectionId: input.connectionId || dsWithDest.connectionId || preset.connectionId,
							database: input.database || dsWithDest.database || preset.database,
							targetTable: ds.targetTable,
							mappings: ds.mappings,
							rows: matchedRows
						};
					});

					return await executeDataImport(workspace, {
						input: fileInput,
						defaultConnectionId: input.connectionId || preset.connectionId,
						defaultDatabase: input.database || preset.database,
						datasetRuns,
						writeMode: preset.writeMode,
						duplicatePolicy: preset.duplicatePolicy,
						keyColumns: preset.keyColumns,
						batchSize: preset.batchSize,
						stopOnError: preset.stopOnError
					});
				}
			}
		};

		const scriptPath = path.join(workspaceRoot, 'commands', path.basename(script.filename));
		const mod = (await import(
			pathToFileURL(scriptPath).href + `?t=${Date.now()}`
		)) as Record<string, unknown>;
		const runner =
			typeof mod.default === 'function'
				? (mod.default as (c: CommandContext) => Promise<unknown>)
				: typeof mod.run === 'function'
					? (mod.run as (c: CommandContext) => Promise<unknown>)
					: null;

		if (!runner) {
			throw new Error(
				`Script "${script.filename}" must export a default async function (e.g. export default async function run(ctx) { ... }).`
			);
		}

		const result = await runner(ctx);
		flushProgressBars(false);

		return {
			ok: true,
			durationMs: Date.now() - startedAt,
			logs,
			progress: Array.from(progressBars.values()).map(snapshotBar),
			result: sanitizeForJson(result)
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		pushLog('error', message);
		flushProgressBars(true);
		return {
			ok: false,
			durationMs: Date.now() - startedAt,
			logs,
			progress: Array.from(progressBars.values()).map(snapshotBar),
			result: null,
			error: message
		};
	} finally {
		clearAllProgressTimers();
		for (const pendingSession of openSessions.values()) {
			try {
				const session = await pendingSession;
				await session.close();
			} catch {
				// ignore cleanup failures on failed connections
			}
		}
	}
}
