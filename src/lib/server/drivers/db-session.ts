import * as i18n from '$lib/paraglide/messages';
import { getSqlEngineProfile } from '$lib/utils/sql-engines';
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
	return getSqlEngineProfile(engine).defaultPort ?? 5432;
}

export interface DbSession {
	connection: DbConnection;
	driver: SqlDriver;
	handle: SqlConnectionHandle;
	tunnel: ActiveTunnel | null;
	ephemeral: boolean;
	close: (options?: { discard?: boolean }) => Promise<void>;
}

interface ManagedSession {
	connection: DbConnection;
	driver: SqlDriver;
	handle: SqlConnectionHandle;
	tunnel: ActiveTunnel | null;
	ephemeral: boolean;
	alive: boolean;
	rawClose: () => Promise<void>;
}

interface ManagedDbEntry {
	key: string;
	connectionId: string;
	signature: string;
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
	primarySession: ManagedSession | null;
	primaryBusy: boolean;
	primaryConnecting: boolean;
	ephemeralSessions: Set<ManagedSession>;
	closed: boolean;
}

interface DbPoolRegistry {
	entries: Map<string, ManagedDbEntry>;
}

const globalRegistry = globalThis as unknown as {
	__apiBenchDbPool?: DbPoolRegistry;
};

function getDbPoolRegistry(): DbPoolRegistry {
	if (!globalRegistry.__apiBenchDbPool) {
		globalRegistry.__apiBenchDbPool = {
			entries: new Map<string, ManagedDbEntry>()
		};
	}
	return globalRegistry.__apiBenchDbPool;
}

function makeDbKey(connectionId: string, database: string): string {
	return `${connectionId}::${database}`;
}

function dbConfigSignature(conn: DbConnection): string {
	const port = conn.port || String(defaultPortForEngine(conn.engine));
	return `${conn.engine}|${conn.host}|${port}|${conn.user}|${conn.password}|${conn.database}|${conn.filePath || ''}|${conn.via || ''}`;
}

function isSessionAlive(session: ManagedSession): boolean {
	if (!session.alive) return false;
	if (session.tunnel && !sshTunnelProvider.isTunnelAlive(session.tunnel)) {
		session.alive = false;
		return false;
	}
	if (session.driver.engine === 'postgres') {
		const client = session.handle.client as
			| {
					_ending?: boolean;
					_ended?: boolean;
					connection?: { stream?: { destroyed?: boolean } };
			  }
			| undefined;
		if (client?._ending || client?._ended || client?.connection?.stream?.destroyed) {
			session.alive = false;
			return false;
		}
	} else if (session.driver.engine === 'mysql') {
		const conn = session.handle.client as
			| {
					connection?: {
						_closing?: boolean;
						_fatalError?: unknown;
						stream?: { destroyed?: boolean };
					};
			  }
			| undefined;
		if (
			conn?.connection?._closing ||
			conn?.connection?._fatalError ||
			conn?.connection?.stream?.destroyed
		) {
			session.alive = false;
			return false;
		}
	} else if (session.driver.engine === 'sqlite') {
		const client = session.handle.client as { closed?: boolean } | undefined;
		if (client?.closed) {
			session.alive = false;
			return false;
		}
	}
	return true;
}

export function isDbConnectionLostError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const e = err as { code?: unknown; message?: unknown; fatal?: unknown };
	if (e.fatal === true) return true;
	const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
	if (
		code === 'ECONNRESET' ||
		code === 'EPIPE' ||
		code === 'ETIMEDOUT' ||
		code === 'ECONNREFUSED' ||
		code === 'EHOSTUNREACH' ||
		code === 'ENOTFOUND' ||
		code === 'ERR_SOCKET_CLOSED' ||
		code === 'PROTOCOL_CONNECTION_LOST' ||
		code === 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR' ||
		code === 'PROTOCOL_ENQUEUE_AFTER_QUIT' ||
		code === 'PROTOCOL_PACKETS_OUT_OF_ORDER' ||
		code === 'PROTOCOL_SEQUENCE_TIMEOUT' ||
		code === 'ER_SERVER_SHUTDOWN' ||
		code === '57P01' ||
		code === '57P02' ||
		code === '57P03' ||
		code.startsWith('08')
	) {
		return true;
	}
	const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
	return (
		msg.includes('connection terminated') ||
		msg.includes('connection closed') ||
		msg.includes('client has encountered a connection error') ||
		msg.includes('not queryable') ||
		msg.includes('connection is in closed state') ||
		msg.includes('server closed the connection') ||
		msg.includes('broken pipe') ||
		msg.includes('socket hang up') ||
		msg.includes('ssh connection closed') ||
		msg.includes('query read timeout') ||
		msg.includes('econnreset') ||
		msg.includes('epipe')
	);
}

function cleanupEntryIfEmpty(entry: ManagedDbEntry): void {
	const pool = getDbPoolRegistry();
	if (
		!entry.primarySession &&
		!entry.primaryConnecting &&
		entry.ephemeralSessions.size === 0 &&
		pool.entries.get(entry.key) === entry
	) {
		pool.entries.delete(entry.key);
	}
}

function attachSocketCloseCleanup(entry: ManagedDbEntry, session: ManagedSession): void {
	const client = session.handle.client as
		| { on?: (event: string, listener: (...args: unknown[]) => void) => void }
		| undefined;
	if (!client?.on) return;
	const onDrop = () => {
		session.alive = false;
		if (entry.primarySession === session && !entry.primaryBusy) {
			entry.primarySession = null;
			cleanupEntryIfEmpty(entry);
		}
	};
	client.on('end', onDrop);
	client.on('error', onDrop);
}

async function resolveTunnelForConnection(
	workspace: WorkspaceData,
	effectiveConn: DbConnection,
	reuseTunnel?: ActiveTunnel | null
): Promise<ActiveTunnel | null> {
	if (!getSqlEngineProfile(effectiveConn.engine).capabilities.requiresNetwork) return null;
	if (!effectiveConn.via) return null;
	if (reuseTunnel && sshTunnelProvider.isTunnelAlive(reuseTunnel)) {
		return reuseTunnel;
	}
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
	return sshTunnelProvider.openTunnel(ssh, effectiveConn.host, targetPort, sshConnections);
}

async function createRawDbSession(
	workspace: WorkspaceData,
	effectiveConn: DbConnection,
	options: { ephemeral: boolean; reuseTunnel?: ActiveTunnel | null }
): Promise<ManagedSession> {
	const tunnel = await resolveTunnelForConnection(workspace, effectiveConn, options.reuseTunnel);
	const driver = getSqlDriver(effectiveConn.engine);
	try {
		const handle = await driver.connect(effectiveConn, tunnel);
		let closed = false;
		const session: ManagedSession = {
			connection: effectiveConn,
			driver,
			handle,
			tunnel,
			ephemeral: options.ephemeral,
			alive: true,
			rawClose: async () => {
				if (closed) return;
				closed = true;
				session.alive = false;
				await driver.close(handle).catch(() => {});
				// Never tear down the pooled SSH tunnel when closing a DB handle.
				if (tunnel) {
					await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
				}
			}
		};
		return session;
	} catch (err) {
		if (tunnel) {
			await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
		}
		throw err;
	}
}

async function closeEntry(entry: ManagedDbEntry): Promise<void> {
	const pool = getDbPoolRegistry();
	entry.closed = true;
	if (pool.entries.get(entry.key) === entry) {
		pool.entries.delete(entry.key);
	}
	const toClose: ManagedSession[] = [];
	if (entry.primarySession) {
		toClose.push(entry.primarySession);
		entry.primarySession = null;
	}
	entry.primaryBusy = false;
	entry.primaryConnecting = false;
	for (const s of entry.ephemeralSessions) {
		toClose.push(s);
	}
	entry.ephemeralSessions.clear();
	await Promise.all(toClose.map((s) => s.rawClose().catch(() => {})));
}

async function getOrCreateEntry(
	effectiveConn: DbConnection,
	effectiveDb: string
): Promise<ManagedDbEntry> {
	const pool = getDbPoolRegistry();
	const key = makeDbKey(effectiveConn.id, effectiveDb);
	const sig = dbConfigSignature(effectiveConn);
	const existing = pool.entries.get(key);
	const now = new Date().toISOString();

	if (existing && !existing.closed) {
		if (existing.signature === sig) {
			existing.name = effectiveConn.name;
			existing.engine = effectiveConn.engine;
			existing.host = effectiveConn.host;
			existing.port = effectiveConn.port || String(defaultPortForEngine(effectiveConn.engine));
			existing.user = effectiveConn.user;
			existing.via = effectiveConn.via;
			existing.lastUsedAt = now;
			return existing;
		}
		// Config changed -> close old entry and create a fresh one
		await closeEntry(existing);
	}

	const entry: ManagedDbEntry = {
		key,
		connectionId: effectiveConn.id,
		signature: sig,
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
		primarySession: null,
		primaryBusy: false,
		primaryConnecting: false,
		ephemeralSessions: new Set(),
		closed: false
	};
	pool.entries.set(key, entry);
	return entry;
}

function resolveEffectiveConnection(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): { effectiveConn: DbConnection; effectiveDb: string } {
	const dbConn = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === connectionId
	);
	if (!dbConn) {
		throw new Error(i18n.srv_db_conn_not_found({ id: connectionId }));
	}
	const effectiveDb = databaseOverride?.trim() || dbConn.database;
	const effectiveConn: DbConnection =
		effectiveDb === dbConn.database ? dbConn : { ...dbConn, database: effectiveDb };
	return { effectiveConn, effectiveDb };
}

async function acquireSession(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): Promise<{ entry: ManagedDbEntry; session: ManagedSession; isPrimary: boolean }> {
	const { effectiveConn, effectiveDb } = resolveEffectiveConnection(
		workspace,
		connectionId,
		databaseOverride
	);
	const entry = await getOrCreateEntry(effectiveConn, effectiveDb);

	// Evict dead idle primary session before deciding how to acquire
	if (entry.primarySession && !entry.primaryBusy && !isSessionAlive(entry.primarySession)) {
		const dead = entry.primarySession;
		entry.primarySession = null;
		await dead.rawClose().catch(() => {});
	}

	// 1. Reuse the single persistent primary connection if idle
	if (entry.primarySession && !entry.primaryBusy) {
		entry.primaryBusy = true;
		entry.useCount += 1;
		entry.lastUsedAt = new Date().toISOString();
		return { entry, session: entry.primarySession, isPrimary: true };
	}

	// 2. Establish the single persistent primary connection if none exists yet
	if (!entry.primarySession && !entry.primaryConnecting) {
		entry.primaryConnecting = true;
		entry.primaryBusy = true;
		try {
			const session = await createRawDbSession(workspace, effectiveConn, { ephemeral: false });
			attachSocketCloseCleanup(entry, session);
			const now = new Date().toISOString();
			entry.primarySession = session;
			entry.connectedAt = now;
			entry.lastUsedAt = now;
			entry.useCount += 1;
			return { entry, session, isPrimary: true };
		} catch (err) {
			entry.primaryBusy = false;
			entry.primaryConnecting = false;
			cleanupEntryIfEmpty(entry);
			throw err;
		} finally {
			entry.primaryConnecting = false;
		}
	}

	// 3. Primary connection is already executing a query (or connecting):
	//    open an ephemeral DB connection while reusing the existing SSH tunnel if any.
	const reuseTunnel = entry.primarySession?.tunnel ?? null;
	const ephemeral = await createRawDbSession(workspace, effectiveConn, {
		ephemeral: true,
		reuseTunnel
	});
	attachSocketCloseCleanup(entry, ephemeral);
	entry.ephemeralSessions.add(ephemeral);
	entry.useCount += 1;
	entry.lastUsedAt = new Date().toISOString();
	return { entry, session: ephemeral, isPrimary: false };
}

async function releaseSession(
	entry: ManagedDbEntry,
	session: ManagedSession,
	isPrimary: boolean,
	discard = false
): Promise<void> {
	if (isPrimary) {
		entry.primaryBusy = false;
		if (discard || entry.closed || !isSessionAlive(session)) {
			if (entry.primarySession === session) {
				entry.primarySession = null;
			}
			await session.rawClose().catch(() => {});
			cleanupEntryIfEmpty(entry);
		}
		return;
	}

	// Ephemeral sessions are always closed on release (keeping the SSH tunnel alive).
	entry.ephemeralSessions.delete(session);
	await session.rawClose().catch(() => {});
	cleanupEntryIfEmpty(entry);
}

/**
 * Leases the single persistent DB session for a (connectionId, database) pair
 * when idle, or opens an ephemeral DB session (reusing the SSH tunnel) if the
 * primary connection is already executing a query.
 *
 * Calling `session.close()` returns the primary session to idle (unless
 * `{ discard: true }` is passed or the connection dropped) and always closes
 * ephemeral sessions.
 */
export async function openDbSession(
	workspace: WorkspaceData,
	connectionId: string,
	databaseOverride?: string
): Promise<DbSession> {
	const { entry, session, isPrimary } = await acquireSession(
		workspace,
		connectionId,
		databaseOverride
	);

	let released = false;
	return {
		connection: session.connection,
		driver: session.driver,
		handle: session.handle,
		tunnel: session.tunnel,
		ephemeral: session.ephemeral,
		close: async (options?: { discard?: boolean }) => {
			if (released) return;
			released = true;
			await releaseSession(entry, session, isPrimary, Boolean(options?.discard));
		}
	};
}

/**
 * Runs `fn` using the single persistent DB connection for `(connectionId, database)`.
 * If that connection is currently busy executing another query, an ephemeral DB
 * connection is opened (reusing the existing SSH tunnel if any) and closed when
 * `fn` completes.
 */
export async function withDbConnection<T>(
	workspace: WorkspaceData,
	connectionId: string,
	fn: (session: DbSession) => Promise<T>,
	databaseOverride?: string
): Promise<T> {
	const { entry, session, isPrimary } = await acquireSession(
		workspace,
		connectionId,
		databaseOverride
	);

	const publicSession: DbSession = {
		connection: session.connection,
		driver: session.driver,
		handle: session.handle,
		tunnel: session.tunnel,
		ephemeral: session.ephemeral,
		close: async () => {
			// Lifecycle is managed by withDbConnection.
		}
	};

	let discard = false;
	try {
		return await fn(publicSession);
	} catch (err) {
		if (isDbConnectionLostError(err)) {
			discard = true;
		}
		throw err;
	} finally {
		await releaseSession(entry, session, isPrimary, discard);
	}
}

export function listActiveDbConnections(): ActiveDbSessionInfo[] {
	const pool = getDbPoolRegistry();
	const list: ActiveDbSessionInfo[] = [];
	for (const entry of pool.entries.values()) {
		if (entry.closed) continue;
		if (entry.primarySession && !entry.primaryBusy && !isSessionAlive(entry.primarySession)) {
			const dead = entry.primarySession;
			entry.primarySession = null;
			void dead.rawClose().catch(() => {});
			cleanupEntryIfEmpty(entry);
		}
		if (!entry.primarySession && entry.ephemeralSessions.size === 0) continue;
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
			inUseCount: (entry.primaryBusy ? 1 : 0) + entry.ephemeralSessions.size
		});
	}
	return list.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}

export async function closeDbConnection(connectionId: string, database?: string): Promise<void> {
	const pool = getDbPoolRegistry();
	const targets: ManagedDbEntry[] = [];
	if (database?.trim()) {
		const entry = pool.entries.get(makeDbKey(connectionId, database.trim()));
		if (entry) targets.push(entry);
	} else {
		for (const entry of pool.entries.values()) {
			if (entry.connectionId === connectionId) {
				targets.push(entry);
			}
		}
	}

	await Promise.all(targets.map((entry) => closeEntry(entry)));
}

export async function closeDbConnectionsBySsh(sshConnectionId: string): Promise<void> {
	const pool = getDbPoolRegistry();
	const targets: ManagedDbEntry[] = [];
	for (const entry of pool.entries.values()) {
		if (
			entry.via === sshConnectionId ||
			entry.primarySession?.tunnel?.connectionId === sshConnectionId
		) {
			targets.push(entry);
		}
	}
	await Promise.all(targets.map((entry) => closeEntry(entry)));
}

export async function closeAllDbConnections(): Promise<void> {
	const pool = getDbPoolRegistry();
	const entries = Array.from(pool.entries.values());
	pool.entries.clear();
	await Promise.all(entries.map((entry) => closeEntry(entry)));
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
			message: i18n.srv_db_connected_in({
				name: dbConn?.name || connectionId,
				db: dbLabel,
				ms: latencyMs
			})
		};
	} catch (err) {
		return {
			ok: false,
			latencyMs: Date.now() - startedAt,
			message: err instanceof Error ? err.message : i18n.srv_db_conn_failed()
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
