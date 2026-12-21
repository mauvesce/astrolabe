import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	deleteScriptFile,
	duplicateScriptFile,
	loadWorkspace,
	saveScript
} from '$lib/server/workspace/fs-store';
import type { CommandScript } from '$lib/types/workspace';

export const PUT: RequestHandler = async ({ request }) => {
	const script = (await request.json()) as CommandScript & { previousFilename?: string };
	const workspace = await loadWorkspace();
	await saveScript(script, workspace.settings.dataDir, script.previousFilename);
	return json({ ok: true, script });
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { filename, kind } = (await request.json()) as {
			filename: string;
			kind: 'command' | 'shared';
		};
		const workspace = await loadWorkspace();
		const script = await duplicateScriptFile(filename, kind, workspace.settings.dataDir);
		return json({ ok: true, script });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_dup_script() },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { filename, kind } = (await request.json()) as {
		filename: string;
		kind: 'command' | 'shared';
	};
	const workspace = await loadWorkspace();
	await deleteScriptFile(filename, kind, workspace.settings.dataDir);
	return json({ ok: true });
};
