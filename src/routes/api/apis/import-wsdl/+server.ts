import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { importSoapWsdl, type ImportWsdlInput } from '$lib/server/engines/wsdl-importer';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as ImportWsdlInput;
		const result = await importSoapWsdl(payload);
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Failed to import WSDL' },
			{ status: 400 }
		);
	}
};
