import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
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
			{ ok: false, error: err instanceof Error ? err.message : i18n.api_err_ws_read_ui_state() },
			{ status: 500 }
		);
	}
};

export const PATCH: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => null)) as Partial<WorkspaceUiState> | null;
		if (!body || typeof body !== 'object') {
			return json({ ok: false, error: i18n.api_err_invalid_json() }, { status: 400 });
		}
		const workspace = await loadWorkspace();
		const state = await updateUiState(body, workspace.settings.dataDir);
		return json({ ok: true, state });
	} catch (err) {
		return json(
			{ ok: false, error: err instanceof Error ? err.message : i18n.api_err_ws_save_ui_state() },
			{ status: 500 }
		);
	}
};
