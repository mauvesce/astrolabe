import http from 'node:http';
import https from 'node:https';
import * as i18n from '$lib/paraglide/messages';
import type { ActiveTunnel } from '../drivers/types';

export interface HttpExecutionOptions {
	url: string;
	method: string;
	headers?: Record<string, string>;
	body?: string;
	tunnel?: ActiveTunnel | null;
	timeoutMs?: number;
	redirect?: 'follow' | 'manual';
}

export interface HttpExecutionResponse {
	status: number;
	statusText?: string;
	ms: number;
	sizeBytes: number;
	headers: Record<string, string>;
	rawText: string;
}

function normalizeHeaders(raw: http.IncomingHttpHeaders | Headers): Record<string, string> {
	const out: Record<string, string> = {};
	if (raw instanceof Headers) {
		raw.forEach((v, k) => {
			out[k.toLowerCase()] = v;
		});
		return out;
	}
	for (const [k, v] of Object.entries(raw)) {
		if (v === undefined) continue;
		out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
	}
	return out;
}

export async function performHttpRequest(
	options: HttpExecutionOptions
): Promise<HttpExecutionResponse> {
	const startedAt = Date.now();
	const timeoutMs = options.timeoutMs ?? 20000;
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(options.url);
	} catch {
		throw new Error(i18n.srv_http_invalid_url({ url: options.url }));
	}

	if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
		throw new Error(i18n.srv_http_unsupported_protocol({ protocol: parsedUrl.protocol }));
	}

	const method = options.method.toUpperCase();
	const headers = { ...(options.headers ?? {}) };
	const hasBody = options.body !== undefined && options.body !== '' && method !== 'GET' && method !== 'HEAD';

	if (!options.tunnel) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const res = await fetch(parsedUrl.toString(), {
				method,
				headers,
				body: hasBody ? options.body : undefined,
				redirect: options.redirect ?? 'follow',
				signal: controller.signal
			});
			const rawText = await res.text();
			return {
				status: res.status,
				statusText: res.statusText || http.STATUS_CODES[res.status] || undefined,
				ms: Date.now() - startedAt,
				sizeBytes: Buffer.byteLength(rawText, 'utf-8'),
				headers: normalizeHeaders(res.headers),
				rawText
			};
		} finally {
			clearTimeout(timer);
		}
	}

	const isHttps = parsedUrl.protocol === 'https:';
	const reqFn = isHttps ? https.request : http.request;
	const requestHeaders: Record<string, string> = {
		Host: parsedUrl.host,
		...headers
	};
	if (hasBody && options.body !== undefined && !requestHeaders['Content-Length'] && !requestHeaders['content-length']) {
		requestHeaders['Content-Length'] = String(Buffer.byteLength(options.body, 'utf-8'));
	}

	return new Promise<HttpExecutionResponse>((resolve, reject) => {
		const req = reqFn(
			{
				host: options.tunnel!.localHost,
				port: options.tunnel!.localPort,
				path: `${parsedUrl.pathname}${parsedUrl.search}`,
				method,
				headers: requestHeaders,
				...(isHttps ? { servername: parsedUrl.hostname } : {})
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on('data', (chunk: Buffer) => chunks.push(chunk));
				res.on('end', () => {
					const rawText = Buffer.concat(chunks).toString('utf-8');
					const status = res.statusCode ?? 0;
					resolve({
						status,
						statusText: res.statusMessage || http.STATUS_CODES[status] || undefined,
						ms: Date.now() - startedAt,
						sizeBytes: Buffer.byteLength(rawText, 'utf-8'),
						headers: normalizeHeaders(res.headers),
						rawText
					});
				});
			}
		);

		req.setTimeout(timeoutMs, () => {
			req.destroy(new Error(`HTTP request timed out after ${timeoutMs}ms through SSH tunnel.`));
		});
		req.on('error', reject);
		if (hasBody && options.body !== undefined) {
			req.write(options.body, 'utf-8');
		}
		req.end();
	});
}
