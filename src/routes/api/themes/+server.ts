import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	deleteCustomTheme,
	getThemesDir,
	listAllThemes,
	saveCustomTheme
} from '$lib/server/workspace/themes';

export const GET: RequestHandler = async () => {
	const themes = await listAllThemes();
	return json({
		themes,
		themesDir: getThemesDir()
	});
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const payload = (await request.json()) as unknown;
		const result = await saveCustomTheme(payload);
		if (!result.ok) {
			return json({ ok: false, error: result.error }, { status: 400 });
		}
		const themes = await listAllThemes();
		return json({
			ok: true,
			theme: result.theme,
			themes,
			themesDir: getThemesDir()
		});
	} catch (err) {
		return json(
			{ ok: false, error: err instanceof Error ? err.message : i18n.api_err_theme_save_failed() },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as { id?: string };
		const id = typeof body?.id === 'string' ? body.id : '';
		const result = await deleteCustomTheme(id);
		if (!result.ok) {
			return json({ ok: false, error: result.error }, { status: 400 });
		}
		const themes = await listAllThemes();
		return json({
			ok: true,
			themes,
			themesDir: getThemesDir()
		});
	} catch (err) {
		return json(
			{ ok: false, error: err instanceof Error ? err.message : i18n.api_err_theme_del_failed() },
			{ status: 400 }
		);
	}
};
