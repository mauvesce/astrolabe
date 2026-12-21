import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import * as i18n from '$lib/paraglide/messages';
import path from 'node:path';
import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2';
import type { ActiveSshSessionInfo, SshConnection } from '$lib/types/workspace';
import type { ActiveTunnel, TunnelProvider } from '../drivers/types';

function expandHomePath(p: string): string {
	if (!p) return p;
	if (p.startsWith('~/')) {
		return path.join(os.homedir(), p.slice(2));
	}
	return p;
}

function singleConfigSignature(ssh: SshConnection): string {
	const authMethod = ssh.authMethod === 'password' ? 'password' : 'key';
	return `${ssh.host}|${ssh.port || '22'}|${ssh.user}|${authMethod}|${ssh.privateKeyPath || ''}|${ssh.passphrase || ''}|${ssh.password || ''}|${ssh.via || ''}`;
}

async function buildConnectConfig(ssh: SshConnection, timeoutMs = 12000): Promise<ConnectConfig> {
	const config: ConnectConfig = {
		host: ssh.host,
		port: Number(ssh.port) || 22,
		username: ssh.user,
		readyTimeout: timeoutMs,
		keepaliveInterval: 15000,
		keepaliveCountMax: 3
	};
	const authMethod = ssh.authMethod === 'password' ? 'password' : 'key';
	if (authMethod === 'password') {
		config.password = ssh.password ?? '';
	} else if (ssh.privateKeyPath?.trim()) {
		config.privateKey = await fs.readFile(expandHomePath(ssh.privateKeyPath.trim()), 'utf-8');
		if (ssh.passphrase) {
			config.passphrase = ssh.passphrase;
		}
	} else if (process.env.SSH_AUTH_SOCK) {
		config.agent = process.env.SSH_AUTH_SOCK;
	}
	return config;
}

export function resolveSshJumpChain(
	ssh: SshConnection,
	sshConnections?: SshConnection[]
): SshConnection[] {
	const pool = getPoolRegistry();
	const sshMap = new Map<string, SshConnection>(pool.knownConnections);
	if (sshConnections) {
		for (const conn of sshConnections) {
			sshMap.set(conn.id, conn);
			pool.knownConnections.set(conn.id, conn);
		}
	}
	sshMap.set(ssh.id, ssh);
	pool.knownConnections.set(ssh.id, ssh);

	const chain: SshConnection[] = [];
	const visited = new Set<string>();
	let current: SshConnection | undefined = ssh;

	while (current) {
		if (visited.has(current.id)) {
			const cycle = [...chain.map((c) => c.name || c.id), current.name || current.id].join(' -> ');
			throw new Error(i18n.srv_ssh_jump_cycle_detected({ cycle }));
		}
		if (visited.size >= 10) {
			throw new Error(i18n.srv_ssh_jump_max_depth());
		}
		visited.add(current.id);
		chain.push(current);

		const viaId = current.via?.trim();
		if (!viaId) break;

		const parent = sshMap.get(viaId);
		if (!parent) {
			throw new Error(
				`Jump host SSH connection "${viaId}" referenced by "${current.name || current.id}" was not found.`
			);
		}
		current = parent;
	}

	return chain.reverse();
}

function chainSignature(chain: SshConnection[]): string {
	return chain.map(singleConfigSignature).join(' => ');
}

async function connectSshClient(
	ssh: SshConnection,
	timeoutMs = 12000,
	jumpClient?: Client
): Promise<{ client: Client; jumpStream?: ClientChannel }> {
	if (!ssh.host?.trim()) {
		throw new Error(i18n.srv_ssh_no_host({ name: ssh.name }));
	}
	const connectConfig = await buildConnectConfig(ssh, timeoutMs);
	const targetPort = Number(ssh.port) || 22;

	let jumpStream: ClientChannel | undefined;
	if (jumpClient) {
		jumpStream = await new Promise<ClientChannel>((resolve, reject) => {
			const timer = setTimeout(() => {
				reject(
					new Error(
						`SSH jump forward to ${ssh.host}:${targetPort} timed out.`
					)
				);
			}, timeoutMs);

			jumpClient.forwardOut('127.0.0.1', 0, ssh.host, targetPort, (err, stream) => {
				clearTimeout(timer);
				if (err) {
					reject(err);
					return;
				}
				resolve(stream);
			});
		});
		connectConfig.sock = jumpStream;
	}

	const client = new Client();

	try {
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				client.end();
				reject(new Error(`SSH connection to ${ssh.host}:${targetPort} timed out.`));
			}, timeoutMs);

			client
				.once('ready', () => {
					clearTimeout(timer);
					resolve();
				})
				.once('error', (err) => {
					clearTimeout(timer);
					reject(err);
				})
				.connect(connectConfig);
		});
	} catch (err) {
		if (jumpStream) {
			try {
				jumpStream.destroy();
			} catch {
				// ignore stream cleanup error
			}
		}
		throw err;
	}

	return { client, jumpStream };
}

interface PooledSshClient {
	connectionId: string;
	ssh: SshConnection;
	viaConnectionId?: string;
	signature: string;
	client: Client;
	jumpStream?: ClientChannel;
	sftp?: SFTPWrapper;
	sftpOpening?: Promise<SFTPWrapper>;
	alive: boolean;
	connectedAt: string;
	lastUsedAt: string;
	useCount: number;
}

interface PooledTunnel {
	key: string;
	connectionId: string;
	targetHost: string;
	targetPort: number;
	localHost: string;
	localPort: number;
	client: Client;
	server: net.Server;
	sockets: Set<net.Socket>;
	createdAt: string;
	lastUsedAt: string;
}

interface SshPoolRegistry {
	clients: Map<string, PooledSshClient>;
	connecting: Map<string, Promise<PooledSshClient>>;
	tunnels: Map<string, PooledTunnel>;
	tunnelsOpening: Map<string, Promise<PooledTunnel>>;
	knownConnections: Map<string, SshConnection>;
}

const globalRegistry = globalThis as unknown as {
	__apiBenchSshPool?: SshPoolRegistry;
};

function getPoolRegistry(): SshPoolRegistry {
	if (!globalRegistry.__apiBenchSshPool) {
		globalRegistry.__apiBenchSshPool = {
			clients: new Map<string, PooledSshClient>(),
			connecting: new Map<string, Promise<PooledSshClient>>(),
			tunnels: new Map<string, PooledTunnel>(),
			tunnelsOpening: new Map<string, Promise<PooledTunnel>>(),
			knownConnections: new Map<string, SshConnection>()
		};
	}
	if (!globalRegistry.__apiBenchSshPool.tunnelsOpening) {
		globalRegistry.__apiBenchSshPool.tunnelsOpening = new Map<string, Promise<PooledTunnel>>();
	}
	return globalRegistry.__apiBenchSshPool;
}

function isConnectionLostError(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	const msg = err.message.toLowerCase();
	return (
		msg.includes('not connected') ||
		msg.includes('econnreset') ||
		msg.includes('epipe') ||
		msg.includes('closed') ||
		msg.includes('channel open failure') ||
		msg.includes('no response from server')
	);
}

function isSftpChannelLostError(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	const msg = err.message.toLowerCase();
	return isConnectionLostError(err) || msg.includes('sftp') || msg.includes('ended');
}

/**
 * Persistent SSH Tunnel provider backed by `ssh2`.
 * Reuses active SSH sessions (including multi-hop jump chains via `ssh.via`)
 * and local port-forwarding listeners across requests, SQL queries, syncs,
 * scenarios, and commands, reconnecting automatically if dropped.
 */
export class Ssh2TunnelProvider implements TunnelProvider {
	private async destroyPooledTunnel(entry: PooledTunnel): Promise<void> {
		const pool = getPoolRegistry();
		if (pool.tunnels.get(entry.key) === entry) {
			pool.tunnels.delete(entry.key);
		}
		for (const socket of entry.sockets) {
			socket.destroy();
		}
		entry.sockets.clear();
		await new Promise<void>((resolve) => {
			try {
				entry.server.close(() => resolve());
			} catch {
				resolve();
			}
		});
	}

	private async destroyPooledClient(
		entry: PooledSshClient,
		visited: Set<string> = new Set()
	): Promise<void> {
		if (visited.has(entry.connectionId)) return;
		visited.add(entry.connectionId);

		entry.alive = false;
		if (entry.sftp) {
			try {
				entry.sftp.end();
			} catch {
				// ignore sftp close error
			}
			entry.sftp = undefined;
		}
		entry.sftpOpening = undefined;

		const pool = getPoolRegistry();
		if (pool.clients.get(entry.connectionId) === entry) {
			pool.clients.delete(entry.connectionId);
		}

		// Tear down any pooled sessions that jump through this connection
		const dependentClients = [...pool.clients.values()].filter(
			(c) => c.viaConnectionId === entry.connectionId
		);
		await Promise.all(dependentClients.map((c) => this.destroyPooledClient(c, visited)));

		const associatedTunnels = [...pool.tunnels.values()].filter(
			(t) => t.connectionId === entry.connectionId && t.client === entry.client
		);
		await Promise.all(associatedTunnels.map((t) => this.destroyPooledTunnel(t)));

		try {
			entry.client.end();
		} catch {
			// ignore close error
		}
		try {
			entry.client.destroy();
		} catch {
			// ignore destroy error
		}
		if (entry.jumpStream) {
			try {
				entry.jumpStream.destroy();
			} catch {
				// ignore stream close error
			}
			entry.jumpStream = undefined;
		}
	}

	private async getOrConnectClient(
		ssh: SshConnection,
		timeoutMs = 12000,
		sshConnections?: SshConnection[]
	): Promise<PooledSshClient> {
		const pool = getPoolRegistry();
		const chain = resolveSshJumpChain(ssh, sshConnections);
		const sig = chainSignature(chain);
		const parentSsh = chain.length > 1 ? chain[chain.length - 2] : undefined;
		const existing = pool.clients.get(ssh.id);

		if (existing && existing.alive) {
			const parentOk = !parentSsh || Boolean(pool.clients.get(parentSsh.id)?.alive);
			if (existing.signature === sig && parentOk) {
				existing.ssh = { ...ssh };
				existing.lastUsedAt = new Date().toISOString();
				existing.useCount += 1;
				return existing;
			}
			// SSH config, jump parent, or jump health changed -> drop old session and reconnect
			await this.destroyPooledClient(existing);
		}

		const inFlight = pool.connecting.get(ssh.id);
		if (inFlight) {
			return inFlight;
		}

		const connectPromise = (async (): Promise<PooledSshClient> => {
			let connected: { client: Client; jumpStream?: ClientChannel };
			if (parentSsh) {
				const parentPooled = await this.getOrConnectClient(parentSsh, timeoutMs, chain);
				try {
					connected = await connectSshClient(ssh, timeoutMs, parentPooled.client);
				} catch (err) {
					if (isConnectionLostError(err)) {
						await this.destroyPooledClient(parentPooled);
						const retryParent = await this.getOrConnectClient(parentSsh, timeoutMs, chain);
						connected = await connectSshClient(ssh, timeoutMs, retryParent.client);
					} else {
						throw err;
					}
				}
			} else {
				connected = await connectSshClient(ssh, timeoutMs);
			}

			const { client, jumpStream } = connected;
			const now = new Date().toISOString();
			const entry: PooledSshClient = {
				connectionId: ssh.id,
				ssh: { ...ssh },
				viaConnectionId: parentSsh?.id,
				signature: sig,
				client,
				jumpStream,
				alive: true,
				connectedAt: now,
				lastUsedAt: now,
				useCount: 1
			};

			const handleDisconnect = () => {
				if (!entry.alive) return;
				void this.destroyPooledClient(entry);
			};

			client.once('close', handleDisconnect);
			client.once('end', handleDisconnect);
			client.on('error', handleDisconnect);

			pool.clients.set(ssh.id, entry);
			return entry;
		})();

		pool.connecting.set(ssh.id, connectPromise);
		try {
			return await connectPromise;
		} finally {
			if (pool.connecting.get(ssh.id) === connectPromise) {
				pool.connecting.delete(ssh.id);
			}
		}
	}

	async openTunnel(
		ssh: SshConnection,
		targetHost: string,
		targetPort: number,
		sshConnections?: SshConnection[]
	): Promise<ActiveTunnel> {
		const pool = getPoolRegistry();
		const pooled = await this.getOrConnectClient(ssh, 12000, sshConnections);
		const tunnelKey = `${ssh.id}::${targetHost}:${targetPort}`;

		const existingTunnel = pool.tunnels.get(tunnelKey);
		if (existingTunnel) {
			if (existingTunnel.client === pooled.client && pooled.alive && existingTunnel.server.listening) {
				existingTunnel.lastUsedAt = new Date().toISOString();
				return {
					connectionId: ssh.id,
					localHost: existingTunnel.localHost,
					localPort: existingTunnel.localPort,
					close: async () => {
						// Persistent tunnel stays connected until disconnected or killed.
					}
				};
			}
			await this.destroyPooledTunnel(existingTunnel);
		}

		const inFlight = pool.tunnelsOpening.get(tunnelKey);
		if (inFlight) {
			const entry = await inFlight;
			entry.lastUsedAt = new Date().toISOString();
			return {
				connectionId: ssh.id,
				localHost: entry.localHost,
				localPort: entry.localPort,
				close: async () => {
					// Persistent tunnel remains open across requests until disconnected or killed.
				}
			};
		}

		const openPromise = (async (): Promise<PooledTunnel> => {
			const sockets = new Set<net.Socket>();
			const server = net.createServer((socket) => {
				sockets.add(socket);
				socket.once('close', () => sockets.delete(socket));

				if (!pooled.alive) {
					socket.destroy(new Error('SSH connection closed'));
					return;
				}

				pooled.lastUsedAt = new Date().toISOString();
				pooled.client.forwardOut(
					socket.remoteAddress || '127.0.0.1',
					socket.remotePort || 0,
					targetHost,
					targetPort,
					(err, stream) => {
						if (err) {
							if (isConnectionLostError(err)) {
								void this.destroyPooledClient(pooled);
							}
							socket.destroy(err);
							return;
						}
						socket.pipe(stream).pipe(socket);
						socket.on('error', () => stream.destroy());
						stream.on('error', () => socket.destroy());
					}
				);
			});

			await new Promise<void>((resolve, reject) => {
				server.once('error', reject);
				server.listen(0, '127.0.0.1', () => {
					server.off('error', reject);
					resolve();
				});
			});

			const address = server.address();
			if (!address || typeof address === 'string') {
				server.close();
				throw new Error(i18n.srv_ssh_bind_port_failed());
			}

			const now = new Date().toISOString();
			const tunnelEntry: PooledTunnel = {
				key: tunnelKey,
				connectionId: ssh.id,
				targetHost,
				targetPort,
				localHost: '127.0.0.1',
				localPort: address.port,
				client: pooled.client,
				server,
				sockets,
				createdAt: now,
				lastUsedAt: now
			};

			pool.tunnels.set(tunnelKey, tunnelEntry);
			return tunnelEntry;
		})();

		pool.tunnelsOpening.set(tunnelKey, openPromise);
		let tunnelEntry: PooledTunnel;
		try {
			tunnelEntry = await openPromise;
		} finally {
			if (pool.tunnelsOpening.get(tunnelKey) === openPromise) {
				pool.tunnelsOpening.delete(tunnelKey);
			}
		}

		return {
			connectionId: ssh.id,
			localHost: tunnelEntry.localHost,
			localPort: tunnelEntry.localPort,
			close: async () => {
				// Persistent tunnel remains open across requests until disconnected or killed.
			}
		};
	}

	isTunnelAlive(tunnel: ActiveTunnel | null): boolean {
		if (!tunnel) return true;
		const pool = getPoolRegistry();
		const clientEntry = pool.clients.get(tunnel.connectionId);
		if (!clientEntry || !clientEntry.alive) return false;
		for (const entry of pool.tunnels.values()) {
			if (
				entry.connectionId === tunnel.connectionId &&
				entry.localPort === tunnel.localPort &&
				entry.client === clientEntry.client &&
				entry.server.listening
			) {
				return true;
			}
		}
		return false;
	}

	private async getOrConnectSftp(
		ssh: SshConnection,
		timeoutMs = 12000,
		sshConnections?: SshConnection[]
	): Promise<{ pooled: PooledSshClient; sftp: SFTPWrapper }> {
		const pooled = await this.getOrConnectClient(ssh, timeoutMs, sshConnections);
		if (pooled.sftp && pooled.alive) {
			pooled.lastUsedAt = new Date().toISOString();
			return { pooled, sftp: pooled.sftp };
		}

		if (pooled.sftpOpening) {
			const sftp = await pooled.sftpOpening;
			return { pooled, sftp };
		}

		const openPromise = new Promise<SFTPWrapper>((resolve, reject) => {
			const timer = setTimeout(() => {
				reject(new Error(`SFTP session timed out for ${ssh.host}:${ssh.port || 22}`));
			}, timeoutMs);

			pooled.client.sftp((err, sftp) => {
				clearTimeout(timer);
				if (err) {
					reject(err);
					return;
				}
				const clearSftp = () => {
					if (pooled.sftp === sftp) {
						pooled.sftp = undefined;
					}
				};
				sftp.once('close', clearSftp);
				sftp.once('end', clearSftp);
				sftp.on('error', clearSftp);
				pooled.sftp = sftp;
				resolve(sftp);
			});
		});

		pooled.sftpOpening = openPromise;
		try {
			const sftp = await openPromise;
			return { pooled, sftp };
		} finally {
			if (pooled.sftpOpening === openPromise) {
				pooled.sftpOpening = undefined;
			}
		}
	}

	async withSftp<T>(
		ssh: SshConnection,
		fn: (sftp: SFTPWrapper) => Promise<T>,
		timeoutMs = 12000,
		sshConnections?: SshConnection[]
	): Promise<T> {
		let firstAttempt: { pooled: PooledSshClient; sftp: SFTPWrapper } | null = null;
		try {
			firstAttempt = await this.getOrConnectSftp(ssh, timeoutMs, sshConnections);
			return await fn(firstAttempt.sftp);
		} catch (err) {
			if (isSftpChannelLostError(err)) {
				if (!firstAttempt || !firstAttempt.pooled.alive || isConnectionLostError(err)) {
					await this.killConnection(ssh.id);
				} else {
					try {
						firstAttempt.sftp.end();
					} catch {
						// ignore
					}
					firstAttempt.pooled.sftp = undefined;
				}
				const retryAttempt = await this.getOrConnectSftp(ssh, timeoutMs, sshConnections);
				return await fn(retryAttempt.sftp);
			}
			throw err;
		}
	}

	async execCommand(
		ssh: SshConnection,
		command: string,
		sshConnections?: SshConnection[]
	): Promise<{ stdout: string; stderr: string; code: number }> {
		const runOnce = async () => {
			const pooled = await this.getOrConnectClient(ssh, 12000, sshConnections);
			return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
				pooled.client.exec(command, (err, stream) => {
					if (err) {
						reject(err);
						return;
					}
					let stdout = '';
					let stderr = '';
					stream
						.on('close', (code: number | null) => {
							resolve({ stdout, stderr, code: code ?? 0 });
						})
						.on('data', (chunk: Buffer) => {
							stdout += chunk.toString('utf-8');
						});
					stream.stderr.on('data', (chunk: Buffer) => {
						stderr += chunk.toString('utf-8');
					});
				});
			});
		};

		try {
			return await runOnce();
		} catch (err) {
			if (isConnectionLostError(err)) {
				await this.killConnection(ssh.id);
				return await runOnce();
			}
			throw err;
		}
	}

	async testTunnel(
		ssh: SshConnection,
		sshConnections?: SshConnection[]
	): Promise<{ ok: boolean; latencyMs: number; message: string }> {
		const startedAt = Date.now();
		try {
			const pool = getPoolRegistry();
			const chain = resolveSshJumpChain(ssh, sshConnections);
			const wasAlreadyConnected = Boolean(pool.clients.get(ssh.id)?.alive);
			await this.getOrConnectClient(ssh, 8000, chain);
			const jumpTrail =
				chain.length > 1
					? ` via ${chain
							.slice(0, -1)
							.map((h) => h.name || h.host)
							.join(' → ')}`
					: '';
			return {
				ok: true,
				latencyMs: Date.now() - startedAt,
				message: wasAlreadyConnected
					? i18n.srv_ssh_active_conn({
							user: ssh.user,
							host: ssh.host,
							port: String(ssh.port || 22),
							trail: jumpTrail
						})
					: i18n.srv_ssh_connected({
							user: ssh.user,
							host: ssh.host,
							port: String(ssh.port || 22),
							trail: jumpTrail
						})
			};
		} catch (err) {
			return {
				ok: false,
				latencyMs: Date.now() - startedAt,
				message: err instanceof Error ? err.message : i18n.srv_ssh_conn_failed()
			};
		}
	}

	async closeTunnel(_tunnel: ActiveTunnel): Promise<void> {
		// No-op for pooled persistent tunnels; explicit teardown goes through killConnection/killTunnel.
	}

	listActiveConnections(): ActiveSshSessionInfo[] {
		const pool = getPoolRegistry();
		const sessions: ActiveSshSessionInfo[] = [];

		for (const clientEntry of pool.clients.values()) {
			if (!clientEntry.alive) continue;
			const tunnels = [...pool.tunnels.values()]
				.filter((t) => t.connectionId === clientEntry.connectionId && t.client === clientEntry.client)
				.map((t) => ({
					key: t.key,
					connectionId: t.connectionId,
					targetHost: t.targetHost,
					targetPort: t.targetPort,
					localHost: t.localHost,
					localPort: t.localPort,
					openSockets: t.sockets.size,
					createdAt: t.createdAt,
					lastUsedAt: t.lastUsedAt
				}));

			sessions.push({
				connectionId: clientEntry.connectionId,
				name: clientEntry.ssh.name,
				host: clientEntry.ssh.host,
				port: clientEntry.ssh.port || '22',
				user: clientEntry.ssh.user,
				...(clientEntry.viaConnectionId ? { via: clientEntry.viaConnectionId } : {}),
				connectedAt: clientEntry.connectedAt,
				lastUsedAt: clientEntry.lastUsedAt,
				useCount: clientEntry.useCount,
				tunnels
			});
		}

		return sessions;
	}

	async killConnection(connectionId: string): Promise<boolean> {
		const pool = getPoolRegistry();
		const entry = pool.clients.get(connectionId);
		const orphanTunnels = [...pool.tunnels.values()].filter((t) => t.connectionId === connectionId);
		if (!entry && orphanTunnels.length === 0) return false;

		if (entry) {
			await this.destroyPooledClient(entry);
		}
		for (const t of orphanTunnels) {
			await this.destroyPooledTunnel(t);
		}
		return true;
	}

	async killTunnel(connectionId: string, targetHost: string, targetPort: number): Promise<boolean> {
		const pool = getPoolRegistry();
		const key = `${connectionId}::${targetHost}:${targetPort}`;
		const entry = pool.tunnels.get(key);
		if (!entry) return false;
		await this.destroyPooledTunnel(entry);
		return true;
	}

	async killAllConnections(): Promise<number> {
		const pool = getPoolRegistry();
		const ids = new Set<string>([
			...pool.clients.keys(),
			...[...pool.tunnels.values()].map((t) => t.connectionId)
		]);
		let count = 0;
		for (const id of ids) {
			if (await this.killConnection(id)) count += 1;
		}
		return count;
	}
}

export const sshTunnelProvider = new Ssh2TunnelProvider();
