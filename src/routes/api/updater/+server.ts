import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	checkForUpdates,
	downloadUpdate,
	getUpdaterState,
	installUpdateNow
} from '$lib/server/updater/updater-engine';

export const GET: RequestHandler = async () => {
	return json({ ok: true, state: getUpdaterState() });
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => null)) as { action?: string } | null;
		const action = String(body?.action || '').trim();

		if (action === 'check') {
			const state = await checkForUpdates();
			return json({ ok: true, state });
		}

		if (action === 'download') {
			void downloadUpdate();
			await new Promise((r) => setTimeout(r, 20));
			return json({ ok: true, state: getUpdaterState() });
		}

		if (action === 'install_now') {
			const state = await installUpdateNow();
			return json({ ok: true, state });
		}

		return json(
			{ ok: false, error: i18n.api_err_updater_unknown_action({ action }) },
			{ status: 400 }
		);
	} catch (err) {
		return json(
			{
				ok: false,
				error: err instanceof Error ? err.message : i18n.api_err_updater_req_failed(),
				state: getUpdaterState()
			},
			{ status: 500 }
		);
	}
};
