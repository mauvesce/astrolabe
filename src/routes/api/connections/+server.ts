import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { getSqlDriver } from '$lib/server/drivers';
import {
	closeAllDbConnections,
	closeDbConnection,
	closeDbConnectionsBySsh,
	connectDbConnection,
	listActiveDbConnections,
	reconnectDbConnection
} from '$lib/server/drivers/db-session';
import { sshTunnelProvider } from '$lib/server/tunnel/ssh';
import {
	deleteConnectionFile,
	duplicateConnectionFile,
	loadWorkspace,
	saveConnection
} from '$lib/server/workspace/fs-store';
import type { ConnectionDefinition, SshConnection } from '$lib/types/workspace';

export const GET: RequestHandler = async () => {
	return json({
		sessions: sshTunnelProvider.listActiveConnections(),
		dbSessions: listActiveDbConnections()
	});
};

export const PUT: RequestHandler = async ({ request }) => {
	try {
		const { previousId, ...conn } = (await request.json()) as ConnectionDefinition & {
			previousId?: string;
		};
		const workspace = await loadWorkspace();
		await saveConnection(conn as ConnectionDefinition, workspace.settings.dataDir, previousId);
		if (conn.type === 'ssh') {
			await Promise.all([
				sshTunnelProvider.killConnection(previousId || conn.id),
				closeDbConnectionsBySsh(previousId || conn.id)
			]);
		} else if (conn.type === 'db') {
			await closeDbConnection(previousId || conn.id);
		}
		return json({ ok: true, connection: conn });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_save_conn() },
			{ status: 400 }
		);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			action?:
				| 'duplicate'
				| 'test'
				| 'kill'
				| 'kill-tunnel'
				| 'kill-all'
				| 'kill-db'
				| 'connect-db'
				| 'reconnect-db';
			id?: string;
			database?: string;
			targetHost?: string;
			targetPort?: number;
		};

		if (body.action === 'kill-all') {
			await Promise.all([sshTunnelProvider.killAllConnections(), closeAllDbConnections()]);
			return json({
				ok: true,
				sessions: sshTunnelProvider.listActiveConnections(),
				dbSessions: listActiveDbConnections()
			});
		}

		if (body.action === 'kill' && body.id) {
			await Promise.all([
				sshTunnelProvider.killConnection(body.id),
				closeDbConnectionsBySsh(body.id)
			]);
			return json({
				ok: true,
				sessions: sshTunnelProvider.listActiveConnections(),
				dbSessions: listActiveDbConnections()
			});
		}

		if (body.action === 'kill-db' && body.id) {
			await closeDbConnection(body.id, body.database);
			return json({
				ok: true,
				sessions: sshTunnelProvider.listActiveConnections(),
				dbSessions: listActiveDbConnections()
			});
		}

		if (body.action === 'kill-tunnel' && body.id && body.targetHost && body.targetPort) {
			await Promise.all([
				sshTunnelProvider.killTunnel(body.id, body.targetHost, Number(body.targetPort)),
				closeDbConnectionsBySsh(body.id)
			]);
			return json({
				ok: true,
				sessions: sshTunnelProvider.listActiveConnections(),
				dbSessions: listActiveDbConnections()
			});
		}

		if (!body.id) {
			return json({ error: i18n.api_err_conn_id_req() }, { status: 400 });
		}

		const workspace = await loadWorkspace();

		if (body.action === 'connect-db') {
			const result = await connectDbConnection(workspace, body.id, body.database);
			return json({
				...result,
				sessions: sshTunnelProvider.listActiveConnections(),
				dbSessions: listActiveDbConnections()
			});
		}

		if (body.action === 'reconnect-db') {
			const result = await reconnectDbConnection(workspace, body.id, body.database);
			return json({
				...result,
				sessions: sshTunnelProvider.listActiveConnections(),
				dbSessions: listActiveDbConnections()
			});
		}

		if (body.action === 'duplicate') {
			const connection = await duplicateConnectionFile(body.id, workspace.settings.dataDir);
			return json({ ok: true, connection });
		}

		if (body.action === 'test') {
			const conn = workspace.connections.find((c) => c.id === body.id);
			if (!conn) {
				return json(
					{ ok: false, latencyMs: 0, message: i18n.api_err_conn_not_found({ id: String(body.id) }) },
					{ status: 404 }
				);
			}
			const sshConnections = workspace.connections.filter(
				(c): c is SshConnection => c.type === 'ssh'
			);
			if (conn.type === 'ssh') {
				const result = await sshTunnelProvider.testTunnel(conn, sshConnections);
				return json({ ...result, sessions: sshTunnelProvider.listActiveConnections() });
			}
			const driver = getSqlDriver(conn.engine);
			if (!conn.via) {
				return json(await driver.testConnection(conn, null));
			}
			const ssh = sshConnections.find((c) => c.id === conn.via);
			if (!ssh) {
				return json(
					{
						ok: false,
						latencyMs: 0,
						message: i18n.api_err_ssh_tunnel_not_found({ id: String(conn.via) })
					},
					{ status: 400 }
				);
			}
			const defaultPort = conn.engine === 'mysql' ? 3306 : conn.engine === 'mssql' ? 1433 : 5432;
			const tunnel = await sshTunnelProvider.openTunnel(
				ssh,
				conn.host,
				Number(conn.port) || defaultPort,
				sshConnections
			);
			try {
				return json(await driver.testConnection(conn, tunnel));
			} finally {
				await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
			}
		}

		return json({ error: i18n.api_err_unsupported_action() }, { status: 400 });
	} catch (err) {
		return json(
			{
				ok: false,
				latencyMs: 0,
				message: err instanceof Error ? err.message : i18n.api_err_conn_op_failed()
			},
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { id } = (await request.json()) as { id: string };
	const workspace = await loadWorkspace();
	await deleteConnectionFile(id, workspace.settings.dataDir);
	await Promise.all([
		sshTunnelProvider.killConnection(id),
		closeDbConnection(id),
		closeDbConnectionsBySsh(id)
	]);
	return json({
		ok: true,
		sessions: sshTunnelProvider.listActiveConnections(),
		dbSessions: listActiveDbConnections()
	});
};
