import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { previewCredentialQuery } from '$lib/server/engines/query-runner';
import {
	deleteQueryFile,
	duplicateQueryFile,
	loadWorkspace,
	saveQuery
} from '$lib/server/workspace/fs-store';
import type { QueryDefinition } from '$lib/types/workspace';

export const PUT: RequestHandler = async ({ request }) => {
	const query = (await request.json()) as QueryDefinition;
	const workspace = await loadWorkspace();
	await saveQuery(query, workspace.settings.dataDir);
	return json({ ok: true, query });
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			action?: 'duplicate' | 'preview';
			id?: string;
			queryId?: string;
			apiId?: string;
			params?: Record<string, string>;
			tag?: string;
		};
		if (body.action === 'preview' && body.queryId) {
			const preview = await previewCredentialQuery(
				body.queryId,
				body.apiId || '',
				body.params || {},
				body.tag
			);
			return json({ ok: true, ...preview });
		}
		if (!body.id) {
			return json({ error: i18n.api_err_queries_id_req() }, { status: 400 });
		}
		const workspace = await loadWorkspace();
		const query = await duplicateQueryFile(body.id, workspace.settings.dataDir);
		return json({ ok: true, query });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_queries_op_failed() },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { id } = (await request.json()) as { id: string };
	const workspace = await loadWorkspace();
	await deleteQueryFile(id, workspace.settings.dataDir);
	return json({ ok: true });
};
