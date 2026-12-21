import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { loadWorkspace, saveSettings } from '$lib/server/workspace/fs-store';
import type { WorkspaceSettings } from '$lib/types/workspace';

export const GET: RequestHandler = async ({ url }) => {
	const dir = url.searchParams.get('dir') || undefined;
	const data = await loadWorkspace(dir);
	return json(data);
};

export const PUT: RequestHandler = async ({ request }) => {
	try {
		const settings = (await request.json()) as WorkspaceSettings;
		const saved = await saveSettings(settings);
		const workspace = await loadWorkspace(saved.dataDir || undefined);
		return json({ ok: true, settings: saved, workspace });
	} catch (err) {
		return json(
			{ ok: false, error: err instanceof Error ? err.message : i18n.api_err_ws_save_settings() },
			{ status: 400 }
		);
	}
};
