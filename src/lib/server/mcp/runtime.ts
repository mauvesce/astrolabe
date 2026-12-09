import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { APP_VERSION } from '$lib/app-version';
import {
	loadMcpConfigInternal,
	normalizeEntrypointPath,
	verifyEntrypointToken,
	type StoredMcpConfig,
	type StoredMcpEntrypoint
} from './store';
import { mcpSshSessions } from './ssh-sessions';
import { callToolForEntrypoint, listToolsForEntrypoint } from './tools';

const PROTOCOL_VERSION = '2025-03-26';

interface JsonRpcRequest {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
}

interface SseClient {
	id: string;
	entrypointId: string;
	res: ServerResponse;
}

export interface McpRuntimeStatus {
	running: boolean;
	port: number | null;
	transport: 'streamable-http' | 'sse';
	error?: string;
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		const MAX_BYTES = 8 * 1024 * 1024;
		req.on('data', (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BYTES) {
				reject(new Error('Request body too large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			const raw = Buffer.concat(chunks).toString('utf-8').trim();
			if (!raw) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(raw));
			} catch {
				reject(new Error('Invalid JSON body'));
			}
		});
		req.on('error', reject);
	});
}

function extractBearerToken(req: IncomingMessage): string {
	const auth = req.headers.authorization || '';
	const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
	return match ? match[1].trim() : '';
}

function writeJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-cache',
		...(extraHeaders ?? {})
	});
	res.end(payload);
}

const GLOBAL_RUNTIME_KEY = Symbol.for('astrolabe.mcpRuntime');
const GLOBAL_HOOKS_KEY = Symbol.for('astrolabe.mcpRuntime.hooksRegistered');

type GlobalWithMcp = typeof globalThis & {
	[GLOBAL_RUNTIME_KEY]?: McpServerRuntime;
	[GLOBAL_HOOKS_KEY]?: boolean;
};

/**
 * Singleton localhost HTTP server for MCP (runs inside the same SvelteKit / Tauri sidecar process).
 * Supports both Streamable HTTP and SSE transports, per-entrypoint path isolation, and Bearer API key auth.
 */
class McpServerRuntime {
	private server: http.Server | null = null;
	private listeningPort: number | null = null;
	private currentConfig: StoredMcpConfig | null = null;
	private lastError: string | undefined = undefined;
	private sseClients = new Map<string, SseClient>();
	private sockets = new Set<Socket>();
	private opQueue: Promise<unknown> = Promise.resolve();
	private previousInstance: McpServerRuntime | null = null;

	constructor(previous?: McpServerRuntime) {
		this.previousInstance = previous ?? null;
	}

	private registerShutdownHooks() {
		const g = globalThis as GlobalWithMcp;
		if (g[GLOBAL_HOOKS_KEY]) return;
		g[GLOBAL_HOOKS_KEY] = true;
		const cleanup = () => {
			void g[GLOBAL_RUNTIME_KEY]?.stop();
		};
		process.once('beforeExit', cleanup);
		process.once('exit', () => {
			g[GLOBAL_RUNTIME_KEY]?.forceCloseSync();
		});
		process.once('SIGTERM', cleanup);
		process.once('SIGINT', cleanup);
		process.stdin?.once('end', cleanup);
	}

	private enqueue<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.opQueue.then(fn, fn);
		this.opQueue = next.then(
			() => undefined,
			() => undefined
		);
		return next;
	}

	getStatus(): McpRuntimeStatus {
		return {
			running: Boolean(this.server && this.listeningPort !== null),
			port: this.listeningPort,
			transport: this.currentConfig?.transport ?? 'streamable-http',
			...(this.lastError ? { error: this.lastError } : {})
		};
	}

	async initFromDisk(): Promise<void> {
		try {
			const cfg = await loadMcpConfigInternal();
			await this.reconcile(cfg);
		} catch (err) {
			this.lastError = err instanceof Error ? err.message : 'Failed to initialize MCP server';
		}
	}

	reconcile(overrideConfig?: StoredMcpConfig): Promise<McpRuntimeStatus> {
		return this.enqueue(async () => {
			this.registerShutdownHooks();

			// If Vite HMR reloaded this module, stop the previous instance before binding
			if (this.previousInstance) {
				const prev = this.previousInstance;
				this.previousInstance = null;
				await prev.stop();
			}

			const cfg = overrideConfig ?? (await loadMcpConfigInternal());
			this.currentConfig = cfg;
			this.lastError = undefined;

			if (!cfg.enabled) {
				await this.stopInternal();
				return this.getStatus();
			}

			const targetPort = Number(cfg.port);
			if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
				await this.stopInternal();
				this.lastError = `Invalid MCP port "${cfg.port}".`;
				return this.getStatus();
			}

			if (this.server && this.listeningPort === targetPort) {
				return this.getStatus();
			}

			await this.stopInternal();

			const server = http.createServer((req, res) => {
				void this.handleHttpRequest(req, res);
			});

			server.on('connection', (socket: Socket) => {
				this.sockets.add(socket);
				socket.once('close', () => {
					this.sockets.delete(socket);
				});
			});

			await new Promise<void>((resolve) => {
				server.once('error', (err: Error) => {
					this.lastError = err.message;
					this.server = null;
					this.listeningPort = null;
					resolve();
				});
				server.listen(targetPort, '127.0.0.1', () => {
					// Never keep Node/Bun alive if the main SvelteKit/sidecar server exits
					server.unref();
					this.server = server;
					this.listeningPort = targetPort;
					this.lastError = undefined;
					resolve();
				});
			});

			return this.getStatus();
		});
	}

	stop(): Promise<void> {
		return this.enqueue(async () => {
			if (this.previousInstance) {
				const prev = this.previousInstance;
				this.previousInstance = null;
				await prev.stop();
			}
			await this.stopInternal();
		});
	}

	private forceCloseSync() {
		for (const client of this.sseClients.values()) {
			try {
				client.res.end();
			} catch {
				// ignore
			}
		}
		this.sseClients.clear();
		for (const socket of this.sockets) {
			try {
				socket.destroy();
			} catch {
				// ignore
			}
		}
		this.sockets.clear();
		mcpSshSessions.closeAll();
		if (this.server) {
			const closing = this.server;
			this.server = null;
			this.listeningPort = null;
			try {
				closing.closeAllConnections?.();
				closing.close();
			} catch {
				// ignore
			}
		}
	}

	private async stopInternal(): Promise<void> {
		for (const client of this.sseClients.values()) {
			try {
				client.res.end();
			} catch {
				// ignore
			}
		}
		this.sseClients.clear();
		mcpSshSessions.closeAll();

		if (!this.server) {
			this.listeningPort = null;
			return;
		}
		const closing = this.server;
		this.server = null;
		this.listeningPort = null;

		await new Promise<void>((resolve) => {
			let settled = false;
			const done = () => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				resolve();
			};
			const timer = setTimeout(done, 1000);
			timer.unref?.();

			closing.close(done);
			closing.closeAllConnections?.();
			for (const socket of this.sockets) {
				try {
					socket.destroy();
				} catch {
					// ignore
				}
			}
			this.sockets.clear();
		});
	}

	private matchEntrypoint(pathname: string): StoredMcpEntrypoint | undefined {
		const norm = normalizeEntrypointPath(pathname);
		return this.currentConfig?.entrypoints.find(
			(ep) => ep.enabled && normalizeEntrypointPath(ep.path) === norm
		);
	}

	private async handleJsonRpc(
		cfg: StoredMcpConfig,
		ep: StoredMcpEntrypoint,
		msg: JsonRpcRequest
	): Promise<Record<string, unknown> | null> {
		const id = msg.id ?? null;
		const method = msg.method || '';

		// Notifications have no id and expect no JSON-RPC response
		if (method.startsWith('notifications/') && msg.id === undefined) {
			return null;
		}

		if (method === 'initialize') {
			return {
				jsonrpc: '2.0',
				id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: {
						tools: { listChanged: false }
					},
					serverInfo: {
						name: cfg.handshake.serverName,
						version: APP_VERSION,
						...(cfg.handshake.description ? { description: cfg.handshake.description } : {})
					}
				}
			};
		}

		if (method === 'ping') {
			return { jsonrpc: '2.0', id, result: {} };
		}

		if (method === 'tools/list') {
			return {
				jsonrpc: '2.0',
				id,
				result: {
					tools: listToolsForEntrypoint(ep)
				}
			};
		}

		if (method === 'tools/call') {
			const params = msg.params ?? {};
			const toolName = typeof params.name === 'string' ? params.name : '';
			const toolArgs =
				params.arguments && typeof params.arguments === 'object'
					? (params.arguments as Record<string, unknown>)
					: {};
			const result = await callToolForEntrypoint(cfg, ep, toolName, toolArgs);
			return {
				jsonrpc: '2.0',
				id,
				result
			};
		}

		return {
			jsonrpc: '2.0',
			id,
			error: {
				code: -32601,
				message: `Method not found: ${method}`
			}
		};
	}

	private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
		// CORS for local MCP inspectors/clients
		res.setHeader('Access-Control-Allow-Origin', '*');
		res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Session-Id');
		res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');

		if (req.method === 'OPTIONS') {
			res.writeHead(204);
			res.end();
			return;
		}

		const cfg = this.currentConfig;
		if (!cfg || !cfg.enabled) {
			writeJson(res, 503, { error: 'MCP sharing is disabled.' });
			return;
		}

		const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${this.listeningPort ?? 4310}`);
		const ep = this.matchEntrypoint(parsedUrl.pathname);
		if (!ep) {
			writeJson(res, 404, { error: `No enabled MCP entrypoint for "${parsedUrl.pathname}".` });
			return;
		}

		const token = extractBearerToken(req);
		if (!verifyEntrypointToken(ep, token)) {
			writeJson(res, 401, { error: 'Unauthorized: invalid or revoked MCP API key.' });
			return;
		}

		// Legacy SSE transport: GET opens event stream, POST ?sessionId=... sends messages
		if (req.method === 'GET' && cfg.transport === 'sse') {
			const sessionId = crypto.randomBytes(12).toString('hex');
			res.writeHead(200, {
				'Content-Type': 'text/event-stream; charset=utf-8',
				'Cache-Control': 'no-cache',
				Connection: 'keep-alive'
			});
			const postEndpoint = `${normalizeEntrypointPath(ep.path)}?sessionId=${sessionId}`;
			res.write(`event: endpoint\ndata: ${postEndpoint}\n\n`);
			this.sseClients.set(sessionId, { id: sessionId, entrypointId: ep.id, res });
			req.on('close', () => {
				this.sseClients.delete(sessionId);
			});
			return;
		}

		if (req.method === 'DELETE') {
			const sessionId =
				(req.headers['mcp-session-id'] as string | undefined) ||
				parsedUrl.searchParams.get('sessionId') ||
				'';
			if (sessionId) {
				const client = this.sseClients.get(sessionId);
				if (client) {
					client.res.end();
					this.sseClients.delete(sessionId);
				}
			}
			res.writeHead(204);
			res.end();
			return;
		}

		if (req.method !== 'POST') {
			writeJson(res, 405, { error: 'Method not allowed.' });
			return;
		}

		let payload: unknown;
		try {
			payload = await readJsonBody(req);
		} catch (err) {
			writeJson(res, 400, {
				jsonrpc: '2.0',
				id: null,
				error: { code: -32700, message: err instanceof Error ? err.message : 'Parse error' }
			});
			return;
		}

		const sseSessionId = parsedUrl.searchParams.get('sessionId') || '';
		const sseClient = sseSessionId ? this.sseClients.get(sseSessionId) : undefined;

		const messages = Array.isArray(payload) ? (payload as JsonRpcRequest[]) : [payload as JsonRpcRequest];
		const responses: Record<string, unknown>[] = [];
		for (const msg of messages) {
			const out = await this.handleJsonRpc(cfg, ep, msg);
			if (out) responses.push(out);
		}

		if (sseClient) {
			for (const out of responses) {
				sseClient.res.write(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
			}
			res.writeHead(202);
			res.end();
			return;
		}

		if (responses.length === 0) {
			res.writeHead(202);
			res.end();
			return;
		}

		const sessionHeader =
			(req.headers['mcp-session-id'] as string | undefined) || crypto.randomBytes(12).toString('hex');
		writeJson(
			res,
			200,
			Array.isArray(payload) ? responses : responses[0],
			{ 'Mcp-Session-Id': sessionHeader }
		);
	}
}

const globalMcp = globalThis as GlobalWithMcp;
const previousMcpRuntime = globalMcp[GLOBAL_RUNTIME_KEY];
export const mcpRuntime = new McpServerRuntime(previousMcpRuntime);
globalMcp[GLOBAL_RUNTIME_KEY] = mcpRuntime;
