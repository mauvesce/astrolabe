import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	deleteCredential,
	duplicateCredential,
	loadWorkspace,
	saveApiCredentials
} from '$lib/server/workspace/fs-store';
import type { CredentialDefinition } from '$lib/types/workspace';

export const PUT: RequestHandler = async ({ request }) => {
	const { apiId, credentials } = (await request.json()) as {
		apiId: string;
		credentials: CredentialDefinition[];
	};
	const workspace = await loadWorkspace();
	const api = workspace.apis.find((a) => a.id === apiId);
	if (!api) {
		return json({ error: `API "${apiId}" not found` }, { status: 404 });
	}
	await saveApiCredentials(api.slug, credentials, workspace.settings.dataDir);
	return json({ ok: true });
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { apiId, credentialId } = (await request.json()) as {
			apiId: string;
			credentialId: string;
		};
		const workspace = await loadWorkspace();
		const credential = await duplicateCredential(
			apiId,
			credentialId,
			workspace.settings.dataDir
		);
		return json({ ok: true, credential });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Failed to duplicate credential' },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	try {
		const { apiId, credentialId } = (await request.json()) as {
			apiId: string;
			credentialId: string;
		};
		const workspace = await loadWorkspace();
		await deleteCredential(apiId, credentialId, workspace.settings.dataDir);
		return json({ ok: true });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Failed to delete credential' },
			{ status: 400 }
		);
	}
};
