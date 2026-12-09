import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { mcpRuntime } from '$lib/server/mcp/runtime';

const SESSION_TOKEN = process.env.APP_SESSION_TOKEN;
const COOKIE_NAME = '__tauri_session';

export const init: ServerInit = async () => {
	await mcpRuntime.initFromDisk();
};

export const handle: Handle = async ({ event, resolve }) => {
	// Skip token check during standard web/dev runs when APP_SESSION_TOKEN isn't set
	if (!SESSION_TOKEN) {
		return resolve(event);
	}

	// 1. Initial handshake route loaded by Tauri WebView on startup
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

	// 2. Verify session cookie (or Authorization header) on every subsequent request
	const cookieToken = event.cookies.get(COOKIE_NAME);
	const headerToken = event.request.headers.get('x-tauri-token');

	if (cookieToken !== SESSION_TOKEN && headerToken !== SESSION_TOKEN) {
		return new Response('Forbidden: Invalid Desktop Session', { status: 403 });
	}

	return resolve(event);
};
