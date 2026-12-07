import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { importOpenApi, type ImportOpenApiInput } from '$lib/server/engines/openapi-importer';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as ImportOpenApiInput;
		const result = await importOpenApi(payload);
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Failed to import OpenAPI specification' },
			{ status: 400 }
		);
	}
};
