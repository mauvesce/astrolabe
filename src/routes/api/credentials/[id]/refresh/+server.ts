import { json } from '@sveltejs/kit';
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
			{ error: err instanceof Error ? err.message : 'Failed to refresh credential' },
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
			{ error: err instanceof Error ? err.message : 'Failed to invalidate credential' },
			{ status: 400 }
		);
	}
};
