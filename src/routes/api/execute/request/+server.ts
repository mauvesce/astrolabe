import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { executeApiRequest, type ExecuteRequestInput } from '$lib/server/engines/request-runner';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as ExecuteRequestInput;
		const response = await executeApiRequest(payload);
		return json(response);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Request execution failed' },
			{ status: 400 }
		);
	}
};
