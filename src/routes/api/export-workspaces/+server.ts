import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { ExportWorkspace } from '$lib/types/workspace';
import {
	deleteExportWorkspaceFile,
	loadWorkspace,
	saveExportWorkspace
} from '$lib/server/workspace/fs-store';

export const PUT: RequestHandler = async ({ request }) => {
	const exportWorkspace = (await request.json()) as ExportWorkspace;
	if (!exportWorkspace?.id) {
		return json({ error: 'Export workspace id is required.' }, { status: 400 });
	}
	const workspace = await loadWorkspace();
	await saveExportWorkspace(exportWorkspace, workspace.settings.dataDir);
	return json({ ok: true, exportWorkspace });
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { id } = (await request.json()) as { id?: string };
	if (!id) {
		return json({ error: 'Export workspace id is required.' }, { status: 400 });
	}
	const workspace = await loadWorkspace();
	await deleteExportWorkspaceFile(id, workspace.settings.dataDir);
	return json({ ok: true });
};
