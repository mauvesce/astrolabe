import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { executeApiRequest, type ExecuteRequestInput } from '$lib/server/engines/request-runner';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as ExecuteRequestInput;
		const response = await executeApiRequest(payload);
		return json(response);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_exec_req_failed() },
			{ status: 400 }
		);
	}
};
