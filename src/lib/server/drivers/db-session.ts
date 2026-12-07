import type {
	ActiveDbSessionInfo,
	DbConnection,
	SshConnection,
	WorkspaceData
} from '$lib/types/workspace';
import { sshTunnelProvider } from '../tunnel/ssh';
import { getSqlDriver } from './index';
import type { ActiveTunnel, SqlConnectionHandle, SqlDriver } from './types';

function defaultPortForEngine(engine: DbConnection['engine']): number {
	if (engine === 'mysql') return 3306;
	if (engine === 'mssql') return 1433;
	return 5432;
}

export interface DbSession {
	connection: DbConnection;
	driver: SqlDriver;
	handle: SqlConnectionHandle;
	tunnel: ActiveTunnel | null;
	close: () => Promise<void>;
}

interface ManagedDbEntry {
	key: string;
	connectionId: string;
	name: string;
	engine: DbConnection['engine'];
	host: string;
	port: string;
	user: string;
	database: string;
	via?: string;
	connectedAt: string;
	lastUsedAt: string;
	useCount: number;
	idleSession: DbSession | null;
	activeSessions: Set<DbSession>;
	closed: boolean;
}

const managedDbConnections = new Map<string, ManagedDbEntry>();

function makeDbKey(connectionId: string, database: string): string {
	return `${connectionId}::${database}`;
}

function attachSocketCloseCleanup(entry: ManagedDbEntry, session: DbSession): void {
	const client = session.handle.client as
		| { on?: (event: string, listener: (...args: unknown[]) => void) => void }
		| undefined;
	if (!client?.on) return;
	const onDrop = () => {
		if (entry.idleSession === session) {
			entry.idleSession = null;
		}
		entry.activeSessions.delete(session);
		if (!entry.idleSession && entry.activeSessions.size === 0) {
			managedDbConnections.delete(entry.key);
		}
	};
	client.on('end', onDrop);
	client.on('error', onDrop);
}

async function createRawDbSession(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): Promise<{ session: DbSession; effectiveConn: DbConnection; effectiveDb: string }> {
	const dbConn = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === connectionId
	);
	if (!dbConn) {
		throw new Error(`Database connection "${connectionId}" not found.`);
	}

	const effectiveDb = databaseOverride?.trim() || dbConn.database;
	const effectiveConn: DbConnection =
		effectiveDb === dbConn.database ? dbConn : { ...dbConn, database: effectiveDb };

	let tunnel: ActiveTunnel | null = null;
	if (effectiveConn.via) {
		const sshConnections = workspace.connections.filter(
			(c): c is SshConnection => c.type === 'ssh'
		);
		const ssh = sshConnections.find((c) => c.id === effectiveConn.via);
		if (!ssh) {
			throw new Error(
				`SSH tunnel connection "${effectiveConn.via}" referenced by "${effectiveConn.name}" not found.`
			);
		}
		const targetPort = Number(effectiveConn.port) || defaultPortForEngine(effectiveConn.engine);
		tunnel = await sshTunnelProvider.openTunnel(ssh, effectiveConn.host, targetPort, sshConnections);
	}

	const driver = getSqlDriver(effectiveConn.engine);
	try {
		const handle = await driver.connect(effectiveConn, tunnel);
		let closed = false;
		const session: DbSession = {
			connection: effectiveConn,
			driver,
			handle,
			tunnel,
			close: async () => {
				if (closed) return;
				closed = true;
				await driver.close(handle).catch(() => {});
				if (tunnel) {
					await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
				}
			}
		};
		return { session, effectiveConn, effectiveDb };
	} catch (err) {
		if (tunnel) {
			await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
		}
		throw err;
	}
}

function getOrCreateEntry(effectiveConn: DbConnection, effectiveDb: string): ManagedDbEntry {
	const key = makeDbKey(effectiveConn.id, effectiveDb);
	const existing = managedDbConnections.get(key);
	const now = new Date().toISOString();
	if (existing && !existing.closed) {
		existing.name = effectiveConn.name;
		existing.engine = effectiveConn.engine;
		existing.host = effectiveConn.host;
		existing.port = effectiveConn.port || String(defaultPortForEngine(effectiveConn.engine));
		existing.user = effectiveConn.user;
		existing.via = effectiveConn.via;
		existing.lastUsedAt = now;
		return existing;
	}
	const entry: ManagedDbEntry = {
		key,
		connectionId: effectiveConn.id,
		name: effectiveConn.name,
		engine: effectiveConn.engine,
		host: effectiveConn.host,
		port: effectiveConn.port || String(defaultPortForEngine(effectiveConn.engine)),
		user: effectiveConn.user,
		database: effectiveDb,
		via: effectiveConn.via,
		connectedAt: now,
		lastUsedAt: now,
		useCount: 0,
		idleSession: null,
		activeSessions: new Set(),
		closed: false
	};
	managedDbConnections.set(key, entry);
	return entry;
}

export async function openDbSession(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): Promise<DbSession> {
	const { session, effectiveConn, effectiveDb } = await createRawDbSession(
		workspace,
		connectionId,
		databaseOverride
	);
	const entry = getOrCreateEntry(effectiveConn, effectiveDb);
	entry.useCount += 1;
	entry.lastUsedAt = new Date().toISOString();
	entry.activeSessions.add(session);
	attachSocketCloseCleanup(entry, session);

	const rawClose = session.close;
	session.close = async () => {
		entry.activeSessions.delete(session);
		if (entry.idleSession === session) {
			entry.idleSession = null;
		}
		await rawClose();
		if (!entry.idleSession && entry.activeSessions.size === 0) {
			managedDbConnections.delete(entry.key);
		}
	};

	return session;
}

export async function withDbConnection<T>(
	workspace: WorkspaceData,
	connectionId: string,
	fn: (session: DbSession) => Promise<T>,
	databaseOverride?: string
): Promise<T> {
	const dbConn = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === connectionId
	);
	if (!dbConn) {
		throw new Error(`Database connection "${connectionId}" not found.`);
	}
	const effectiveDb = databaseOverride?.trim() || dbConn.database;
	const effectiveConn: DbConnection =
		effectiveDb === dbConn.database ? dbConn : { ...dbConn, database: effectiveDb };
	const entry = getOrCreateEntry(effectiveConn, effectiveDb);

	let session: DbSession | null = null;
	if (entry.idleSession) {
		session = entry.idleSession;
		entry.idleSession = null;
	} else {
		const created = await createRawDbSession(workspace, connectionId, databaseOverride);
		session = created.session;
		attachSocketCloseCleanup(entry, session);
	}

	entry.useCount += 1;
	entry.lastUsedAt = new Date().toISOString();
	entry.activeSessions.add(session);

	let succeeded = false;
	try {
		const result = await fn(session);
		succeeded = true;
		return result;
	} finally {
		entry.activeSessions.delete(session);
		if (succeeded && !entry.closed && entry.idleSession === null) {
			entry.idleSession = session;
		} else {
			await session.close();
			if (!entry.idleSession && entry.activeSessions.size === 0) {
				managedDbConnections.delete(entry.key);
			}
		}
	}
}

export function listActiveDbConnections(): ActiveDbSessionInfo[] {
	const list: ActiveDbSessionInfo[] = [];
	for (const entry of managedDbConnections.values()) {
		if (entry.closed || (!entry.idleSession && entry.activeSessions.size === 0)) continue;
		list.push({
			key: entry.key,
			connectionId: entry.connectionId,
			name: entry.name,
			engine: entry.engine,
			host: entry.host,
			port: entry.port,
			user: entry.user,
			database: entry.database,
			via: entry.via,
			connectedAt: entry.connectedAt,
			lastUsedAt: entry.lastUsedAt,
			useCount: entry.useCount,
			inUseCount: entry.activeSessions.size
		});
	}
	return list.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}

export async function closeDbConnection(connectionId: string, database?: string): Promise<void> {
	const targets: ManagedDbEntry[] = [];
	if (database?.trim()) {
		const entry = managedDbConnections.get(makeDbKey(connectionId, database.trim()));
		if (entry) targets.push(entry);
	} else {
		for (const entry of managedDbConnections.values()) {
			if (entry.connectionId === connectionId) {
				targets.push(entry);
			}
		}
	}

	for (const entry of targets) {
		entry.closed = true;
		managedDbConnections.delete(entry.key);
		const toClose: DbSession[] = [];
		if (entry.idleSession) {
			toClose.push(entry.idleSession);
			entry.idleSession = null;
		}
		for (const s of entry.activeSessions) {
			toClose.push(s);
		}
		entry.activeSessions.clear();
		await Promise.all(toClose.map((s) => s.close().catch(() => {})));
	}
}

export async function closeAllDbConnections(): Promise<void> {
	const entries = Array.from(managedDbConnections.values());
	managedDbConnections.clear();
	await Promise.all(
		entries.map(async (entry) => {
			entry.closed = true;
			const toClose: DbSession[] = [];
			if (entry.idleSession) {
				toClose.push(entry.idleSession);
				entry.idleSession = null;
			}
			for (const s of entry.activeSessions) {
				toClose.push(s);
			}
			entry.activeSessions.clear();
			await Promise.all(toClose.map((s) => s.close().catch(() => {})));
		})
	);
}

export async function connectDbConnection(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
	const startedAt = Date.now();
	try {
		await withDbConnection(
			workspace,
			connectionId,
			async (session) => {
				await session.driver.query(session.handle, 'SELECT 1 AS ok');
			},
			databaseOverride
		);
		const latencyMs = Date.now() - startedAt;
		const dbConn = workspace.connections.find(
			(c): c is DbConnection => c.type === 'db' && c.id === connectionId
		);
		const dbLabel = databaseOverride?.trim() || dbConn?.database || connectionId;
		return {
			ok: true,
			latencyMs,
			message: `Connected to ${dbConn?.name || connectionId} (${dbLabel}) in ${latencyMs}ms.`
		};
	} catch (err) {
		return {
			ok: false,
			latencyMs: Date.now() - startedAt,
			message: err instanceof Error ? err.message : 'Database connection failed.'
		};
	}
}

export async function reconnectDbConnection(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
	await closeDbConnection(connectionId, databaseOverride);
	return connectDbConnection(workspace, connectionId, databaseOverride);
}
