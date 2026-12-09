import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
	McpApiKey,
	McpConfig,
	McpEntrypoint,
	McpExportDelivery,
	McpServiceExposure,
	McpServiceId,
	McpTransport
} from '$lib/types/workspace';
import { getAppConfigDir } from '../workspace/config';

export interface StoredMcpApiKey extends McpApiKey {
	keyHash?: string;
}

export interface StoredMcpEntrypoint extends Omit<McpEntrypoint, 'keys'> {
	keys: StoredMcpApiKey[];
}

export interface StoredMcpConfig extends Omit<McpConfig, 'entrypoints'> {
	entrypoints: StoredMcpEntrypoint[];
}

const VALID_SERVICE_IDS: McpServiceId[] = ['database', 'ssh', 'sync', 'api'];

function getMcpConfigFilePath(): string {
	return path.join(getAppConfigDir(), 'mcp.json');
}

export function hashApiKey(secret: string): string {
	return crypto.createHash('sha256').update(secret, 'utf-8').digest('hex');
}

export function normalizeEntrypointPath(raw: string): string {
	const cleaned = (raw || '/mcp').trim().replace(/\/+/g, '/');
	const withLeading = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
	return withLeading.length > 1 ? withLeading.replace(/\/+$/, '') : withLeading;
}

function defaultMcpConfig(): StoredMcpConfig {
	return {
		enabled: false,
		transport: 'streamable-http',
		port: '4310',
		handshake: {
			serverName: 'astrolabe-bench',
			version: '0.1.0',
			description: 'Astrolabe workspace tools exposed via Model Context Protocol.'
		},
		sshLimits: {
			idleTimeoutMinutes: 10,
			maxConcurrentSessions: 3
		},
		exportSettings: {
			delivery: 'temp-path',
			outputDir: ''
		},
		entrypoints: []
	};
}

function normalizeServices(raw?: Partial<McpServiceExposure>[]): McpServiceExposure[] {
	const byId = new Map<McpServiceId, McpServiceExposure>();
	for (const item of raw ?? []) {
		if (item.serviceId && VALID_SERVICE_IDS.includes(item.serviceId)) {
			byId.set(item.serviceId, {
				serviceId: item.serviceId,
				enabled: Boolean(item.enabled),
				workspaceIds: Array.isArray(item.workspaceIds)
					? Array.from(new Set(item.workspaceIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)))
					: []
			});
		}
	}
	return VALID_SERVICE_IDS.map(
		(serviceId) => byId.get(serviceId) ?? { serviceId, enabled: false, workspaceIds: [] }
	);
}

function normalizeConfig(raw: Partial<StoredMcpConfig> | null | undefined): StoredMcpConfig {
	const base = defaultMcpConfig();
	if (!raw || typeof raw !== 'object') return base;

	const transport: McpTransport = raw.transport === 'sse' ? 'sse' : 'streamable-http';
	const delivery: McpExportDelivery =
		raw.exportSettings?.delivery === 'output-dir' || raw.exportSettings?.delivery === 'inline-base64'
			? raw.exportSettings.delivery
			: 'temp-path';

	const idle = Number(raw.sshLimits?.idleTimeoutMinutes);
	const maxSessions = Number(raw.sshLimits?.maxConcurrentSessions);

	const entrypoints: StoredMcpEntrypoint[] = Array.isArray(raw.entrypoints)
		? raw.entrypoints
				.filter((ep): ep is StoredMcpEntrypoint => Boolean(ep && typeof ep.id === 'string' && ep.id.trim()))
				.map((ep) => ({
					id: ep.id.trim(),
					name: typeof ep.name === 'string' ? ep.name : 'Entrypoint',
					enabled: Boolean(ep.enabled),
					readOnly: Boolean(ep.readOnly),
					path: normalizeEntrypointPath(typeof ep.path === 'string' ? ep.path : '/mcp'),
					services: normalizeServices(ep.services),
					keys: Array.isArray(ep.keys)
						? ep.keys
								.filter((k): k is StoredMcpApiKey => Boolean(k && typeof k.id === 'string'))
								.map((k) => ({
									id: k.id,
									label: typeof k.label === 'string' ? k.label : 'API Key',
									prefix: typeof k.prefix === 'string' ? k.prefix : 'ast_mcp_••••',
									createdAt: typeof k.createdAt === 'string' ? k.createdAt : new Date().toISOString(),
									revokedAt: typeof k.revokedAt === 'string' ? k.revokedAt : null,
									...(typeof k.keyHash === 'string' && k.keyHash ? { keyHash: k.keyHash } : {})
								}))
						: []
				}))
		: [];

	return {
		enabled: Boolean(raw.enabled),
		transport,
		port: typeof raw.port === 'string' && raw.port.trim() ? raw.port.trim() : base.port,
		handshake: {
			serverName:
				typeof raw.handshake?.serverName === 'string' && raw.handshake.serverName.trim()
					? raw.handshake.serverName.trim()
					: base.handshake.serverName,
			version:
				typeof raw.handshake?.version === 'string' && raw.handshake.version.trim()
					? raw.handshake.version.trim()
					: base.handshake.version,
			description:
				typeof raw.handshake?.description === 'string'
					? raw.handshake.description
					: base.handshake.description
		},
		sshLimits: {
			idleTimeoutMinutes: Number.isFinite(idle) && idle >= 1 ? Math.min(120, Math.round(idle)) : 10,
			maxConcurrentSessions:
				Number.isFinite(maxSessions) && maxSessions >= 1 ? Math.min(20, Math.round(maxSessions)) : 3
		},
		exportSettings: {
			delivery,
			outputDir: typeof raw.exportSettings?.outputDir === 'string' ? raw.exportSettings.outputDir.trim() : ''
		},
		entrypoints
	};
}

export function toPublicMcpConfig(stored: StoredMcpConfig): McpConfig {
	return {
		...stored,
		entrypoints: stored.entrypoints.map((ep) => ({
			...ep,
			keys: ep.keys.map(({ keyHash: _omit, ...pub }) => pub)
		}))
	};
}

export async function loadMcpConfigInternal(): Promise<StoredMcpConfig> {
	try {
		const raw = await fs.readFile(getMcpConfigFilePath(), 'utf-8');
		return normalizeConfig(JSON.parse(raw) as Partial<StoredMcpConfig>);
	} catch {
		return defaultMcpConfig();
	}
}

export async function loadMcpConfig(): Promise<McpConfig> {
	return toPublicMcpConfig(await loadMcpConfigInternal());
}

async function writeMcpConfigFile(stored: StoredMcpConfig): Promise<void> {
	const filePath = getMcpConfigFilePath();
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, JSON.stringify(stored, null, 2) + '\n', 'utf-8');
}

/**
 * Persists UI-submitted MCP config while preserving existing stored `keyHash` values.
 */
export async function saveMcpConfig(next: McpConfig): Promise<McpConfig> {
	const existing = await loadMcpConfigInternal();
	const existingHashByKeyId = new Map<string, string>();
	for (const ep of existing.entrypoints) {
		for (const k of ep.keys) {
			if (k.keyHash) existingHashByKeyId.set(k.id, k.keyHash);
		}
	}

	const merged: StoredMcpConfig = normalizeConfig({
		...next,
		entrypoints: (next.entrypoints ?? []).map((ep) => ({
			...ep,
			keys: (ep.keys ?? []).map((k) => ({
				...k,
				...(existingHashByKeyId.has(k.id) ? { keyHash: existingHashByKeyId.get(k.id) } : {})
			}))
		}))
	});

	await writeMcpConfigFile(merged);
	return toPublicMcpConfig(merged);
}

export async function issueMcpApiKey(
	entrypointId: string,
	label: string
): Promise<{ key: McpApiKey; secret: string }> {
	const stored = await loadMcpConfigInternal();
	const ep = stored.entrypoints.find((e) => e.id === entrypointId);
	if (!ep) {
		throw new Error(`Entrypoint "${entrypointId}" not found.`);
	}

	const rawToken = `ast_mcp_${crypto.randomBytes(20).toString('hex')}`;
	const keyHash = hashApiKey(rawToken);
	const key: StoredMcpApiKey = {
		id: `key_${crypto.randomBytes(6).toString('hex')}`,
		label: label.trim() || `Key ${ep.keys.length + 1}`,
		prefix: `${rawToken.slice(0, 12)}••••${rawToken.slice(-4)}`,
		createdAt: new Date().toISOString(),
		revokedAt: null,
		keyHash
	};

	ep.keys = [key, ...ep.keys];
	await writeMcpConfigFile(stored);
	const { keyHash: _omit, ...publicKey } = key;
	return { key: publicKey, secret: rawToken };
}

export async function revokeOrDeleteMcpApiKey(
	entrypointId: string,
	keyId: string,
	mode: 'revoke' | 'delete'
): Promise<void> {
	const stored = await loadMcpConfigInternal();
	const ep = stored.entrypoints.find((e) => e.id === entrypointId);
	if (!ep) return;

	if (mode === 'delete') {
		ep.keys = ep.keys.filter((k) => k.id !== keyId);
	} else {
		const target = ep.keys.find((k) => k.id === keyId);
		if (target && !target.revokedAt) {
			target.revokedAt = new Date().toISOString();
		}
	}
	await writeMcpConfigFile(stored);
}

export function verifyEntrypointToken(ep: StoredMcpEntrypoint, bearerToken: string): boolean {
	if (!bearerToken) return false;
	const candidateBuf = Buffer.from(hashApiKey(bearerToken), 'hex');
	for (const k of ep.keys) {
		if (k.revokedAt || !k.keyHash) continue;
		try {
			const storedBuf = Buffer.from(k.keyHash, 'hex');
			if (storedBuf.length === candidateBuf.length && crypto.timingSafeEqual(storedBuf, candidateBuf)) {
				return true;
			}
		} catch {
			// skip malformed hash
		}
	}
	return false;
}
