import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loadWorkspace } from '$lib/server/workspace/fs-store';
import { readUiState, updateUiState } from '$lib/server/workspace/state-store';
import type { WorkspaceUiState } from '$lib/types/workspace';

export const GET: RequestHandler = async () => {
	try {
		const workspace = await loadWorkspace();
		const state = await readUiState(workspace.settings.dataDir);
		return json({ ok: true, state });
	} catch (err) {
		return json(
			{ ok: false, error: err instanceof Error ? err.message : 'Failed to read UI state' },
			{ status: 500 }
		);
	}
};

export const PATCH: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => null)) as Partial<WorkspaceUiState> | null;
		if (!body || typeof body !== 'object') {
			return json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
		}
		const workspace = await loadWorkspace();
		const state = await updateUiState(body, workspace.settings.dataDir);
		return json({ ok: true, state });
	} catch (err) {
		return json(
			{ ok: false, error: err instanceof Error ? err.message : 'Failed to save UI state' },
			{ status: 500 }
		);
	}
};
