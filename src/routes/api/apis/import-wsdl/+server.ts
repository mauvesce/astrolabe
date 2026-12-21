import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { importSoapWsdl, type ImportWsdlInput } from '$lib/server/engines/wsdl-importer';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as ImportWsdlInput;
		const result = await importSoapWsdl(payload);
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_import_wsdl() },
			{ status: 400 }
		);
	}
};
