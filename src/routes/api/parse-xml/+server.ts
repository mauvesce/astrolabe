import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { RequestHandler } from './$types';

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	removeNSPrefix: true,
	trimValues: true
});

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { raw } = (await request.json()) as { raw: string };
		const validation = XMLValidator.validate(raw);
		if (validation !== true) {
			return json(
				{ error: validation.err?.msg || i18n.api_err_xml_invalid() },
				{ status: 400 }
			);
		}
		const data = parser.parse(raw);
		return json({ data });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_xml_parse() },
			{ status: 400 }
		);
	}
};
