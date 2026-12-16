import { json } from '@sveltejs/kit';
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

		return json({ ok: false, error: `Unknown updater action "${action}".` }, { status: 400 });
	} catch (err) {
		return json(
			{
				ok: false,
				error: err instanceof Error ? err.message : 'Updater request failed',
				state: getUpdaterState()
			},
			{ status: 500 }
		);
	}
};
