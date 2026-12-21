import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { paraglideMiddleware } from '$lib/paraglide/server';
import { mcpRuntime } from '$lib/server/mcp/runtime';
import { readAppConfigSync } from '$lib/server/workspace/config';
import { findThemeById } from '$lib/server/workspace/themes';
import { DEFAULT_CSS_THEME_IDS } from '$lib/utils/themes';

const SESSION_TOKEN = process.env.APP_SESSION_TOKEN;
const COOKIE_NAME = '__tauri_session';
const SYSTEM_THEME_INIT_SCRIPT =
	'<script>if(window.matchMedia("(prefers-color-scheme: light)").matches){document.documentElement.dataset.theme="light";}</script>';

export const init: ServerInit = async () => {
	await mcpRuntime.initFromDisk();
};

export const handle: Handle = async ({ event, resolve }) => {
	// 1. Tauri session auth (when APP_SESSION_TOKEN is set by desktop wrapper)
	if (SESSION_TOKEN) {
		if (event.url.pathname === '/__tauri_auth') {
			const providedToken = event.url.searchParams.get('token');
			if (providedToken === SESSION_TOKEN) {
				return new Response(
					'<!doctype html><script>window.location.replace("/");</script>',
					{
						status: 200,
						headers: {
							'Content-Type': 'text/html',
							'Set-Cookie': `${COOKIE_NAME}=${SESSION_TOKEN}; Path=/; HttpOnly; SameSite=Lax`
						}
					}
				);
			}
			return new Response('Unauthorized', { status: 401 });
		}

		const cookieToken = event.cookies.get(COOKIE_NAME);
		const headerToken = event.request.headers.get('x-tauri-token');
		if (cookieToken !== SESSION_TOKEN && headerToken !== SESSION_TOKEN) {
			return new Response('Forbidden: Invalid Desktop Session', { status: 403 });
		}
	}

	const appConfig = readAppConfigSync();

	// 2. Paraglide locale resolution (cookie -> saved config.json locale -> baseLocale)
	let localeReq = event.request;
	if (!event.cookies.get('PARAGLIDE_LOCALE')) {
		const savedLocale = appConfig.locale;
		if (savedLocale) {
			const headers = new Headers(event.request.headers);
			const existingCookie = headers.get('cookie');
			headers.set(
				'cookie',
				existingCookie
					? `${existingCookie}; PARAGLIDE_LOCALE=${savedLocale}`
					: `PARAGLIDE_LOCALE=${savedLocale}`
			);
			localeReq = new Request(event.request.url, {
				method: event.request.method,
				headers
			});
		}
	}

	// 3. Server-side theme attributes to prevent flash of wrong theme before hydration
	let themeAttrs = 'data-theme="dark"';
	let themeInit = '';
	if (!event.url.pathname.startsWith('/api/')) {
		if (appConfig.customTheme) {
			const activeTheme = await findThemeById(appConfig.customTheme);
			if (activeTheme) {
				themeAttrs = DEFAULT_CSS_THEME_IDS.has(activeTheme.id)
					? `data-theme="${activeTheme.base}"`
					: `data-theme="${activeTheme.base}" data-custom-theme="${activeTheme.id}"`;
			} else if (appConfig.theme === 'light') {
				themeAttrs = 'data-theme="light"';
			} else if (appConfig.theme === 'system') {
				themeInit = SYSTEM_THEME_INIT_SCRIPT;
			}
		} else if (appConfig.theme === 'light') {
			themeAttrs = 'data-theme="light"';
		} else if (appConfig.theme === 'system') {
			themeInit = SYSTEM_THEME_INIT_SCRIPT;
		}
	}

	return paraglideMiddleware(localeReq, ({ locale }) =>
		resolve(event, {
			transformPageChunk: ({ html }) =>
				html
					.replace('%paraglide.lang%', locale)
					.replace('%astrolabe.theme_attrs%', themeAttrs)
					.replace('%astrolabe.theme_init%', themeInit)
		})
	);
};
