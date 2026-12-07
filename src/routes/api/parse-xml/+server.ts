import { json } from '@sveltejs/kit';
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
				{ error: validation.err?.msg || 'Invalid XML syntax' },
				{ status: 400 }
			);
		}
		const data = parser.parse(raw);
		return json({ data });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Failed to parse XML' },
			{ status: 400 }
		);
	}
};
