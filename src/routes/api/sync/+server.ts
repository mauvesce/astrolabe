import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import type {
	SshConnection,
	SyncCustomMasterPayload,
	SyncFileSnapshot,
	SyncStreamEvent,
	SyncWorkspace
} from '$lib/types/workspace';
import { sftpSyncDriver } from '$lib/server/sync/sftp-driver';
import {
	deleteSyncWorkspaceFile,
	loadWorkspace,
	saveSyncWorkspace
} from '$lib/server/workspace/fs-store';

export const PUT: RequestHandler = async ({ request }) => {
	const syncWorkspace = (await request.json()) as SyncWorkspace;
	if (!syncWorkspace?.id) {
		return json({ error: i18n.api_err_sync_ws_id_req() }, { status: 400 });
	}
	const workspace = await loadWorkspace();
	await saveSyncWorkspace(syncWorkspace, workspace.settings.dataDir);
	return json({ ok: true, syncWorkspace });
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { id } = (await request.json()) as { id?: string };
	if (!id) {
		return json({ error: i18n.api_err_sync_ws_id_req() }, { status: 400 });
	}
	const workspace = await loadWorkspace();
	await deleteSyncWorkspaceFile(id, workspace.settings.dataDir);
	return json({ ok: true });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as {
		action?: 'compare' | 'sync' | 'revert' | 'list-dir';
		stream?: boolean;
		syncWorkspace?: SyncWorkspace;
		syncWorkspaceId?: string;
		masterTargetId?: string;
		compareTargetId?: string;
		currentDir?: string;
		selectedPath?: string;
		selectedPaths?: string[];
		jumpPath?: string;
		customMaster?: SyncCustomMasterPayload;
		targetIds?: string[];
		fileSnapshots?: SyncFileSnapshot[];
	};

	const workspace = await loadWorkspace();
	const sshConnections = workspace.connections.filter(
		(c): c is SshConnection => c.type === 'ssh'
	);
	const syncWorkspace =
		body.syncWorkspace ??
		workspace.syncWorkspaces.find((s) => s.id === body.syncWorkspaceId);

	if (!syncWorkspace) {
		return json({ error: i18n.api_err_sync_ws_not_found() }, { status: 404 });
	}

	const masterTargetId =
		body.masterTargetId ||
		syncWorkspace.masterTargetId ||
		syncWorkspace.targets[0]?.id ||
		'';

	if (body.action === 'list-dir') {
		const listed = await sftpSyncDriver.listDir(
			syncWorkspace,
			masterTargetId,
			body.currentDir ?? '',
			sshConnections
		);
		return json(listed);
	}

	if (body.action === 'revert') {
		try {
			const result = await sftpSyncDriver.revert(
				syncWorkspace,
				Array.isArray(body.targetIds) ? body.targetIds : [],
				Array.isArray(body.fileSnapshots) ? body.fileSnapshots : [],
				sshConnections
			);
			return json(result);
		} catch (err) {
			return json(
				{ error: err instanceof Error ? err.message : i18n.api_err_sync_revert_failed() },
				{ status: 400 }
			);
		}
	}

	if (body.action === 'sync') {
		const targetItems =
			Array.isArray(body.selectedPaths) && body.selectedPaths.length > 0
				? body.selectedPaths
				: (body.selectedPath ?? body.currentDir ?? '');

		if (body.stream) {
			const encoder = new TextEncoder();
			const stream = new ReadableStream<Uint8Array>({
				async start(controller) {
					const emit = (ev: SyncStreamEvent) => {
						controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
					};
					try {
						await sftpSyncDriver.sync(
							syncWorkspace,
							masterTargetId,
							targetItems,
							sshConnections,
							emit,
							body.customMaster
						);
					} catch (err) {
						emit({
							type: 'error',
							error: err instanceof Error ? err.message : i18n.api_err_sync_failed()
						});
					} finally {
						controller.close();
					}
				}
			});

			return new Response(stream, {
				headers: {
					'Content-Type': 'application/x-ndjson; charset=utf-8',
					'Cache-Control': 'no-cache'
				}
			});
		}

		try {
			const result = await sftpSyncDriver.sync(
				syncWorkspace,
				masterTargetId,
				targetItems,
				sshConnections,
				undefined,
				body.customMaster
			);
			return json(result);
		} catch (err) {
			return json(
				{ error: err instanceof Error ? err.message : i18n.api_err_sync_failed() },
				{ status: 400 }
			);
		}
	}

	const compareResult = await sftpSyncDriver.compare(
		syncWorkspace,
		masterTargetId,
		body.compareTargetId || '',
		body.currentDir ?? '',
		body.selectedPath ?? body.currentDir ?? '',
		sshConnections,
		body.jumpPath
	);
	return json(compareResult);
};
