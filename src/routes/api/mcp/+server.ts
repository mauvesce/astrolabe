import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import type { McpConfig } from '$lib/types/workspace';
import { loadMcpConfig, saveMcpConfig } from '$lib/server/mcp/store';
import { mcpRuntime } from '$lib/server/mcp/runtime';

export const GET: RequestHandler = async () => {
	const config = await loadMcpConfig();
	const status = await mcpRuntime.reconcile();
	return json({
		ok: true,
		config,
		status
	});
};

export const PUT: RequestHandler = async ({ request }) => {
	try {
		const next = (await request.json()) as McpConfig;
		const saved = await saveMcpConfig(next);
		const status = await mcpRuntime.reconcile();
		return json({
			ok: true,
			config: saved,
			status
		});
	} catch (err) {
		return json(
			{
				ok: false,
				error: err instanceof Error ? err.message : i18n.api_err_mcp_invalid_config()
			},
			{ status: 400 }
		);
	}
};
