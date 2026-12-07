import { XMLParser } from 'fast-xml-parser';
import type { ResponsePayload } from '$lib/types/workspace';
import type { ProtocolAdapter, ProtocolExecutionContext } from '../drivers/types';
import { performHttpRequest } from '../tunnel/http-transport';

const xmlParser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	removeNSPrefix: true,
	trimValues: true
});

function setHeaderCaseInsensitive(headers: Record<string, string>, name: string, value: string): void {
	const target = name.toLowerCase();
	for (const existingKey of Object.keys(headers)) {
		if (existingKey.toLowerCase() === target && existingKey !== name) {
			delete headers[existingKey];
		}
	}
	headers[name] = value;
}

function getHeaderCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
	const target = name.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === target) return v;
	}
	return undefined;
}

function interpolatePlaceholders(
	template: string,
	credValues: Record<string, string>,
	inputValues: Record<string, string>
): string {
	return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, key: string) => {
		if (Object.prototype.hasOwnProperty.call(credValues, key) && credValues[key] !== '') {
			return credValues[key];
		}
		if (Object.prototype.hasOwnProperty.call(inputValues, key) && inputValues[key] !== '') {
			return inputValues[key];
		}
		return match;
	});
}

function resolveAuthRuleValue(
	template: string,
	credValues: Record<string, string>,
	inputValues: Record<string, string>
): string | null {
	let missing = false;
	const resolved = template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, key: string) => {
		if (Object.prototype.hasOwnProperty.call(credValues, key) && credValues[key] !== '') {
			return credValues[key];
		}
		if (Object.prototype.hasOwnProperty.call(inputValues, key) && inputValues[key] !== '') {
			return inputValues[key];
		}
		missing = true;
		return match;
	});
	return missing ? null : resolved;
}

function injectBodyAuth(
	body: string | undefined,
	authName: string,
	authValue: string
): string {
	const trimmed = (body ?? '').trim();
	if (!trimmed) {
		return JSON.stringify({ [authName]: authValue }, null, 2);
	}
	if (trimmed.startsWith('{')) {
		try {
			const parsed = JSON.parse(trimmed) as Record<string, unknown>;
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				parsed[authName] = authValue;
				return JSON.stringify(parsed, null, 2);
			}
		} catch {
			// Fall back to returning original body if not valid JSON
		}
	}
	return body ?? '';
}

export class RestProtocolAdapter implements ProtocolAdapter {
	readonly protocol = 'rest' as const;

	buildRequestUrl(ctx: ProtocolExecutionContext): string {
		const base = interpolatePlaceholders(ctx.api.base, ctx.resolvedCredentials, ctx.inputs).replace(
			/\/+$/,
			''
		);
		const rawPath = ctx.endpoint.path.startsWith('/') ? ctx.endpoint.path : `/${ctx.endpoint.path}`;
		const path = rawPath.replace(/\{([A-Za-z0-9_.-]+)\}/g, (m, k: string) => {
			const val = ctx.inputs[k] ?? ctx.resolvedCredentials[k];
			return val !== undefined && val !== '' ? encodeURIComponent(val) : m;
		});

		const queryParts: string[] = [];
		for (const p of ctx.endpoint.params) {
			if (p.key && !ctx.endpoint.path.includes(`{${p.key}}`)) {
				const value = ctx.inputs[p.key] ?? p.value ?? '';
				if (value !== '') {
					queryParts.push(`${encodeURIComponent(p.key)}=${encodeURIComponent(value)}`);
				}
			}
		}

		const authRules =
			ctx.credential?.authMode === 'custom'
				? (ctx.credential.auth ?? [])
				: (ctx.api.auth ?? []);

		for (const rule of authRules) {
			if (rule.in === 'query') {
				const resolvedVal = resolveAuthRuleValue(
					rule.value,
					ctx.resolvedCredentials,
					ctx.inputs
				);
				if (resolvedVal !== null) {
					queryParts.push(`${encodeURIComponent(rule.name)}=${encodeURIComponent(resolvedVal)}`);
				}
			}
		}

		const fullBasePath = `${base}${path}`;
		if (queryParts.length === 0) return fullBasePath;
		const separator = fullBasePath.includes('?') ? '&' : '?';
		return `${fullBasePath}${separator}${queryParts.join('&')}`;
	}

	async executeRequest(ctx: ProtocolExecutionContext): Promise<ResponsePayload> {
		const url = this.buildRequestUrl(ctx);
		const headers: Record<string, string> = {
			Accept: 'application/json, application/xml, text/xml, text/plain, */*'
		};

		for (const h of ctx.api.headers ?? []) {
			if (h.key.trim()) {
				setHeaderCaseInsensitive(
					headers,
					h.key.trim(),
					interpolatePlaceholders(h.value, ctx.resolvedCredentials, ctx.inputs)
				);
			}
		}

		for (const h of ctx.headers ?? ctx.endpoint.headers ?? []) {
			if (h.key.trim()) {
				setHeaderCaseInsensitive(
					headers,
					h.key.trim(),
					interpolatePlaceholders(h.value, ctx.resolvedCredentials, ctx.inputs)
				);
			}
		}

		let body = ctx.body
			? interpolatePlaceholders(ctx.body, ctx.resolvedCredentials, ctx.inputs)
			: undefined;

		const authRules =
			ctx.credential?.authMode === 'custom'
				? (ctx.credential.auth ?? [])
				: (ctx.api.auth ?? []);

		for (const rule of authRules) {
			const resolvedVal = resolveAuthRuleValue(
				rule.value,
				ctx.resolvedCredentials,
				ctx.inputs
			);
			if (resolvedVal === null) continue;
			if (rule.in === 'header') {
				setHeaderCaseInsensitive(headers, rule.name, resolvedVal);
			} else if (rule.in === 'body') {
				body = injectBodyAuth(body, rule.name, resolvedVal);
			}
		}

		// Apply HTTP Basic auth automatically when API defines username/password fields and no explicit Authorization header exists
		if (
			!getHeaderCaseInsensitive(headers, 'authorization') &&
			ctx.resolvedCredentials.username &&
			ctx.resolvedCredentials.password !== undefined
		) {
			const token = Buffer.from(
				`${ctx.resolvedCredentials.username}:${ctx.resolvedCredentials.password}`
			).toString('base64');
			setHeaderCaseInsensitive(headers, 'Authorization', `Basic ${token}`);
		}

		const method = ctx.endpoint.method === 'SOAP' ? 'POST' : ctx.endpoint.method;
		if (body && method !== 'GET' && !getHeaderCaseInsensitive(headers, 'content-type')) {
			setHeaderCaseInsensitive(
				headers,
				'Content-Type',
				body.trim().startsWith('<')
					? 'application/xml; charset=utf-8'
					: 'application/json; charset=utf-8'
			);
		}

		const res = await performHttpRequest({
			url,
			method,
			headers,
			body,
			tunnel: ctx.tunnel
		});

		const parsed = this.parseResponseBody(res.rawText, res.headers['content-type'] || '');

		return {
			status: res.status,
			statusText: res.statusText,
			ms: res.ms,
			sizeBytes: res.sizeBytes,
			format: parsed.format,
			rawText: res.rawText,
			data: parsed.data,
			headers: res.headers,
			sourceLabel: ctx.tunnel ? `REST via SSH (${ctx.tunnel.connectionId})` : 'Live REST',
			requestDetails: {
				method,
				url,
				headers,
				...(body && method !== 'GET' ? { body } : {}),
				...(ctx.tunnel ? { via: ctx.tunnel.connectionId } : {})
			}
		};
	}

	parseResponseBody(rawText: string, contentType = ''): { format: 'json' | 'xml'; data: unknown } {
		const trimmed = rawText.trim();
		if (!trimmed) {
			return { format: 'json', data: null };
		}
		if (contentType.toLowerCase().includes('xml') || trimmed.startsWith('<')) {
			return { format: 'xml', data: xmlParser.parse(trimmed) };
		}
		try {
			return { format: 'json', data: JSON.parse(trimmed) };
		} catch {
			return { format: 'json', data: { raw: rawText } };
		}
	}
}
