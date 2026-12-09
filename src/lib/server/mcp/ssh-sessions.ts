import crypto from 'node:crypto';
import type { McpSshLimits, SshConnection } from '$lib/types/workspace';
import { sshTunnelProvider } from '../tunnel/ssh';

interface ActiveShellSession {
	id: string;
	connectionId: string;
	cwd: string;
	createdAt: number;
	lastUsedAt: number;
}

const PWD_MARKER = '__ASTROLABE_MCP_PWD__=';

function shellQuote(arg: string): string {
	return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Lightweight SSH shell session manager reusing `sshTunnelProvider.execCommand()`.
 * Tracks per-session working directory (`cwd`), enforces idle TTL and max concurrent sessions.
 */
class McpSshSessionManager {
	private sessions = new Map<string, ActiveShellSession>();
	private reaper: ReturnType<typeof setInterval> | null = null;

	private ensureReaper(idleMinutes: number) {
		if (this.reaper) return;
		this.reaper = setInterval(() => {
			this.evictIdle(idleMinutes);
		}, 30_000);
		if (typeof this.reaper.unref === 'function') {
			this.reaper.unref();
		}
	}

	evictIdle(idleMinutes: number): void {
		const ttlMs = Math.max(1, idleMinutes) * 60_000;
		const now = Date.now();
		for (const [id, session] of this.sessions) {
			if (now - session.lastUsedAt > ttlMs) {
				this.sessions.delete(id);
			}
		}
	}

	async exec(params: {
		ssh: SshConnection;
		allSsh: SshConnection[];
		command: string;
		sessionId?: string;
		cwd?: string;
		limits: McpSshLimits;
	}): Promise<{
		sessionId: string;
		connectionId: string;
		cwd: string;
		stdout: string;
		stderr: string;
		exitCode: number;
	}> {
		const { ssh, allSsh, command, limits } = params;
		this.ensureReaper(limits.idleTimeoutMinutes);
		this.evictIdle(limits.idleTimeoutMinutes);

		let session: ActiveShellSession | undefined;
		if (params.sessionId) {
			session = this.sessions.get(params.sessionId);
			if (!session) {
				throw new Error(`SSH session "${params.sessionId}" not found or expired.`);
			}
			if (session.connectionId !== ssh.id) {
				throw new Error(`SSH session "${params.sessionId}" belongs to a different server.`);
			}
		} else {
			if (this.sessions.size >= limits.maxConcurrentSessions) {
				throw new Error(
					`Maximum concurrent SSH sessions (${limits.maxConcurrentSessions}) reached. Close an existing session first.`
				);
			}
			const now = Date.now();
			session = {
				id: `sh_${crypto.randomBytes(6).toString('hex')}`,
				connectionId: ssh.id,
				cwd: params.cwd?.trim() || '',
				createdAt: now,
				lastUsedAt: now
			};
			this.sessions.set(session.id, session);
		}

		const targetCwd = params.cwd?.trim() || session.cwd;
		const prefix = targetCwd ? `cd ${shellQuote(targetCwd)} && ` : '';
		const wrapped = `${prefix}( ${command} ); __ec=$?; printf '\\n${PWD_MARKER}%s\\n' "$(pwd)"; exit $__ec`;

		const result = await sshTunnelProvider.execCommand(ssh, wrapped, allSsh);
		session.lastUsedAt = Date.now();

		let stdout = result.stdout;
		const markerIdx = stdout.lastIndexOf(PWD_MARKER);
		if (markerIdx !== -1) {
			const afterMarker = stdout.slice(markerIdx + PWD_MARKER.length).trim();
			const firstLine = afterMarker.split(/\r?\n/)[0]?.trim();
			if (firstLine) {
				session.cwd = firstLine;
			}
			stdout = stdout.slice(0, markerIdx).replace(/\r?\n$/, '');
		}

		return {
			sessionId: session.id,
			connectionId: session.connectionId,
			cwd: session.cwd || '~',
			stdout,
			stderr: result.stderr,
			exitCode: result.code
		};
	}

	closeSession(sessionId: string): boolean {
		return this.sessions.delete(sessionId);
	}

	listSessions(allowedConnectionIds: Set<string>): Array<{
		sessionId: string;
		connectionId: string;
		cwd: string;
		lastUsedAt: string;
	}> {
		const out: Array<{ sessionId: string; connectionId: string; cwd: string; lastUsedAt: string }> = [];
		for (const s of this.sessions.values()) {
			if (!allowedConnectionIds.has(s.connectionId)) continue;
			out.push({
				sessionId: s.id,
				connectionId: s.connectionId,
				cwd: s.cwd || '~',
				lastUsedAt: new Date(s.lastUsedAt).toISOString()
			});
		}
		return out;
	}

	closeAll(): void {
		this.sessions.clear();
		if (this.reaper) {
			clearInterval(this.reaper);
			this.reaper = null;
		}
	}
}

export const mcpSshSessions = new McpSshSessionManager();
