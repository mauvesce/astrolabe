import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { importOpenApi, type ImportOpenApiInput } from '$lib/server/engines/openapi-importer';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as ImportOpenApiInput;
		const result = await importOpenApi(payload);
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_import_openapi() },
			{ status: 400 }
		);
	}
};
