import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { issueMcpApiKey, revokeOrDeleteMcpApiKey } from '$lib/server/mcp/store';
import { mcpRuntime } from '$lib/server/mcp/runtime';

/**
 * Issues and revokes entrypoint-scoped MCP API keys.
 * Keys authenticate requests to a specific entrypoint only; they do not filter services or workspaces.
 */
export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			entrypointId?: string;
			label?: string;
		};
		const entrypointId = body.entrypointId?.trim() || '';
		if (!entrypointId) {
			return json({ ok: false, error: i18n.api_err_mcp_missing_ep_id() }, { status: 400 });
		}
		const { key, secret } = await issueMcpApiKey(entrypointId, body.label ?? '');
		const status = await mcpRuntime.reconcile();
		return json({
			ok: true,
			entrypointId,
			key,
			secret,
			status
		});
	} catch (err) {
		return json(
			{
				ok: false,
				error: err instanceof Error ? err.message : i18n.api_err_mcp_issue_key()
			},
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			entrypointId?: string;
			keyId?: string;
			mode?: 'revoke' | 'delete';
		};
		const entrypointId = body.entrypointId?.trim() || '';
		const keyId = body.keyId?.trim() || '';
		const mode = body.mode === 'delete' ? 'delete' : 'revoke';
		if (!entrypointId || !keyId) {
			return json({ ok: false, error: i18n.api_err_mcp_missing_ep_or_key() }, { status: 400 });
		}
		await revokeOrDeleteMcpApiKey(entrypointId, keyId, mode);
		const status = await mcpRuntime.reconcile();
		return json({
			ok: true,
			entrypointId,
			keyId,
			mode,
			revokedAt: mode === 'revoke' ? new Date().toISOString() : null,
			status
		});
	} catch (err) {
		return json(
			{
				ok: false,
				error: err instanceof Error ? err.message : i18n.api_err_mcp_revoke_key()
			},
			{ status: 400 }
		);
	}
};
