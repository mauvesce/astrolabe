import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	deleteApi,
	deleteEndpoint,
	duplicateApi,
	duplicateEndpoint,
	loadWorkspace,
	saveApi,
	saveEndpoint
} from '$lib/server/workspace/fs-store';
import type { ApiDefinition, EndpointDefinition } from '$lib/types/workspace';

export const PUT: RequestHandler = async ({ params, request }) => {
	const apiPayload = (await request.json()) as ApiDefinition;
	const workspace = await loadWorkspace();
	const existing = workspace.apis.find((a) => a.id === params.apiId);
	const merged: ApiDefinition = {
		...apiPayload,
		id: params.apiId,
		slug: existing?.slug || apiPayload.slug || params.apiId
	};
	await saveApi(merged, workspace.settings.dataDir);
	return json({ ok: true, api: merged });
};

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		const body = (await request.json()) as {
			action?: 'duplicate-api' | 'save-endpoint' | 'duplicate-endpoint' | 'delete-endpoint';
			newName?: string;
			endpoint?: EndpointDefinition;
			endpointId?: string;
		};
		const workspace = await loadWorkspace();

		if (body.action === 'duplicate-api') {
			const api = await duplicateApi(params.apiId, body.newName, workspace.settings.dataDir);
			return json({ ok: true, api });
		}
		if (body.action === 'save-endpoint' && body.endpoint) {
			const api = await saveEndpoint(params.apiId, body.endpoint, workspace.settings.dataDir);
			return json({ ok: true, api });
		}
		if (body.action === 'duplicate-endpoint' && body.endpointId) {
			const result = await duplicateEndpoint(
				params.apiId,
				body.endpointId,
				workspace.settings.dataDir
			);
			return json({ ok: true, ...result });
		}
		if (body.action === 'delete-endpoint' && body.endpointId) {
			const api = await deleteEndpoint(
				params.apiId,
				body.endpointId,
				workspace.settings.dataDir
			);
			return json({ ok: true, api });
		}

		return json({ error: 'Unsupported action' }, { status: 400 });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'API operation failed' },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ params }) => {
	const workspace = await loadWorkspace();
	await deleteApi(params.apiId, workspace.settings.dataDir);
	return json({ ok: true });
};
