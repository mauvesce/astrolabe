import type { SshConnection } from '$lib/types/workspace';
import { performHttpRequest } from './http-transport';
import { sshTunnelProvider } from './ssh';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

function isMetadataOrLinkLocalHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
	if (host === 'metadata.google.internal' || host === 'metadata') {
		return true;
	}
	if (host.startsWith('169.254.') || host.startsWith('::ffff:169.254.')) {
		return true;
	}
	if (/^fe[89ab][0-9a-f]:/i.test(host)) {
		return true;
	}
	return false;
}

export function assertSafeRemoteHttpUrl(targetUrlString: string): URL {
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(targetUrlString);
	} catch {
		throw new Error('Please enter a valid http:// or https:// URL.');
	}

	if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
		throw new Error('URL must use http:// or https://.');
	}

	if (isMetadataOrLinkLocalHost(parsedUrl.hostname)) {
		throw new Error(`Refusing request to link-local or metadata host "${parsedUrl.hostname}".`);
	}

	return parsedUrl;
}

function stripAuthHeader(headers: Record<string, string>): Record<string, string> {
	const cleaned: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() !== 'authorization') {
			cleaned[k] = v;
		}
	}
	return cleaned;
}

export async function fetchTextViaOptionalTunnel(
	targetUrlString: string,
	ssh: SshConnection | undefined,
	headers: Record<string, string> = {},
	sshConnections?: SshConnection[]
): Promise<string> {
	let currentUrl = assertSafeRemoteHttpUrl(targetUrlString);
	let activeHeaders = { ...headers };

	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const isHttps = currentUrl.protocol === 'https:';
		const targetPort = Number(currentUrl.port) || (isHttps ? 443 : 80);
		const tunnel = ssh
			? await sshTunnelProvider.openTunnel(ssh, currentUrl.hostname, targetPort, sshConnections)
			: null;

		try {
			const res = await performHttpRequest({
				url: currentUrl.toString(),
				method: 'GET',
				headers: activeHeaders,
				tunnel,
				redirect: 'manual'
			});

			const locationHeader = res.headers.location;
			if (REDIRECT_STATUSES.has(res.status) && locationHeader) {
				if (hop === MAX_REDIRECTS) {
					throw new Error('Too many HTTP redirects while fetching resource.');
				}
				const nextUrl = assertSafeRemoteHttpUrl(
					new URL(locationHeader, currentUrl.toString()).toString()
				);
				if (nextUrl.origin !== currentUrl.origin) {
					activeHeaders = stripAuthHeader(activeHeaders);
				}
				currentUrl = nextUrl;
				continue;
			}

			if (res.status < 200 || res.status >= 300) {
				throw new Error(`Fetch failed with HTTP ${res.status}`);
			}
			return res.rawText;
		} finally {
			if (tunnel) {
				await sshTunnelProvider.closeTunnel(tunnel);
			}
		}
	}

	throw new Error('Too many HTTP redirects while fetching resource.');
}
