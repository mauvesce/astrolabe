import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	invalidateCredentialCache,
	refreshCredentialFromQuery
} from '$lib/server/engines/query-runner';

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		const body = (await request.json().catch(() => ({}))) as { tag?: string };
		const result = await refreshCredentialFromQuery(params.id, undefined, body.tag);
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_refresh_cred() },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ params }) => {
	try {
		await invalidateCredentialCache(params.id);
		return json({ ok: true });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_invalidate_cred() },
			{ status: 400 }
		);
	}
};
