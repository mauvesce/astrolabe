import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	deleteScenarioFile,
	duplicateScenarioFile,
	loadWorkspace,
	saveScenario
} from '$lib/server/workspace/fs-store';
import type { ScenarioDefinition } from '$lib/types/workspace';

export const PUT: RequestHandler = async ({ request }) => {
	const { apiId, scenario } = (await request.json()) as {
		apiId: string;
		scenario: ScenarioDefinition;
	};
	const workspace = await loadWorkspace();
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) {
		return json({ error: i18n.api_err_api_not_found({ apiId }) }, { status: 404 });
	}
	await saveScenario(api.slug, scenario, workspace.settings.dataDir);
	return json({ ok: true, scenario });
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { apiId, scenarioId } = (await request.json()) as {
			apiId: string;
			scenarioId: string;
		};
		const workspace = await loadWorkspace();
		const api = workspace.apis.find((a) => a.id === apiId);
		if (!api) {
			return json({ error: i18n.api_err_api_not_found({ apiId }) }, { status: 404 });
		}
		const scenario = await duplicateScenarioFile(
			api.slug,
			scenarioId,
			workspace.settings.dataDir
		);
		return json({ ok: true, scenario });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_scen_dup_failed() },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { apiId, scenarioId } = (await request.json()) as { apiId: string; scenarioId: string };
	const workspace = await loadWorkspace();
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) {
		return json({ error: i18n.api_err_api_not_found({ apiId }) }, { status: 404 });
	}
	await deleteScenarioFile(api.slug, scenarioId, workspace.settings.dataDir);
	return json({ ok: true });
};
