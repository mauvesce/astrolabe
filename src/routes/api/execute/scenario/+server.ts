import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { executeScenario } from '$lib/server/engines/scenario-runner';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { scenarioId, stopAfterStepIndex } = (await request.json()) as {
			scenarioId: string;
			stopAfterStepIndex?: number;
		};
		const result = await executeScenario(scenarioId, { stopAfterStepIndex });
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_exec_scen_failed() },
			{ status: 400 }
		);
	}
};
