import type {
	ApiDefinition,
	CredentialDefinition,
	EndpointDefinition,
	KeyValuePair
} from '$lib/types/workspace';

function shellQuote(value: string): string {
	return `'${value.replace(/'/g, "'\\''")}'`;
}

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

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function wrapSoapEnvelope(innerOrFullXml: string, targetNamespace?: string, headerXml = ''): string {
	let trimmed = innerOrFullXml.trim();
	if (/<\s*(?:[A-Za-z0-9_-]+:)?Envelope[\s>]/i.test(trimmed)) {
		return trimmed;
	}
	if (targetNamespace && trimmed.startsWith('<')) {
		trimmed = trimmed.replace(
			/^((?:<\?xml[^>]*\?>\s*)*)<([A-Za-z_][A-Za-z0-9_.-]*)(\s[^>]*)?>/,
			(match, prolog: string, tagName: string, attrs = '') => {
				if (/\bxmlns(?::[A-Za-z0-9_-]+)?\s*=/.test(attrs)) {
					return match;
				}
				return `${prolog || ''}<${tagName} xmlns="${targetNamespace}"${attrs}>`;
			}
		);
	}
	const cleanBody = trimmed.replace(/^<\?xml[^>]*\?>\s*/i, '');
	const headerBlock = headerXml
		? `\n  <soapenv:Header>\n    ${headerXml}\n  </soapenv:Header>`
		: '';
	return `<?xml version="1.0" encoding="utf-8"?>\n<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">${headerBlock}\n  <soapenv:Body>\n${cleanBody}\n  </soapenv:Body>\n</soapenv:Envelope>`;
}

export interface BuildCurlOptions {
	api: ApiDefinition;
	endpoint: EndpointDefinition;
	credential?: CredentialDefinition | null;
	credValues?: Record<string, string>;
	params?: KeyValuePair[];
	headers?: KeyValuePair[];
	body?: string;
}

export function buildCurlCommand({
	api,
	endpoint,
	credential,
	credValues = {},
	params,
	headers: headersOverride,
	body
}: BuildCurlOptions): string {
	const effectiveParams = params ?? endpoint.params;
	const inputMap: Record<string, string> = {};
	for (const p of effectiveParams) {
		if (p.key) inputMap[p.key] = p.value;
	}

	const authRules =
		credential?.authMode === 'custom' ? (credential.auth ?? []) : (api.auth ?? []);

	const headers: Record<string, string> = {};
	for (const h of api.headers ?? []) {
		if (h.key.trim()) {
			setHeaderCaseInsensitive(
				headers,
				h.key.trim(),
				interpolatePlaceholders(h.value, credValues, inputMap)
			);
		}
	}
	for (const h of headersOverride ?? endpoint.headers ?? []) {
		if (h.key.trim()) {
			setHeaderCaseInsensitive(
				headers,
				h.key.trim(),
				interpolatePlaceholders(h.value, credValues, inputMap)
			);
		}
	}

	const rawBody = body ?? endpoint.body ?? '';
	let resolvedBody = rawBody ? interpolatePlaceholders(rawBody, credValues, inputMap) : '';

	if (api.protocol === 'soap' || endpoint.method === 'SOAP') {
		const url = interpolatePlaceholders(api.base, credValues, inputMap);
		const operationName = endpoint.path.replace(/^\/+/, '').trim() || endpoint.name;
		const soapAction = endpoint.soapAction
			? interpolatePlaceholders(endpoint.soapAction, credValues, inputMap)
			: operationName;

		if (!getHeaderCaseInsensitive(headers, 'content-type')) {
			setHeaderCaseInsensitive(headers, 'Content-Type', 'text/xml; charset=utf-8');
		}
		if (soapAction && !getHeaderCaseInsensitive(headers, 'soapaction')) {
			setHeaderCaseInsensitive(
				headers,
				'SOAPAction',
				soapAction.startsWith('"') ? soapAction : `"${soapAction}"`
			);
		}

		const headerAuthFragments: string[] = [];
		for (const rule of authRules) {
			const val = resolveAuthRuleValue(rule.value, credValues, inputMap);
			if (val === null) continue;
			if (rule.in === 'header') setHeaderCaseInsensitive(headers, rule.name, val);
			else if (rule.in === 'body') headerAuthFragments.push(`<${rule.name}>${escapeXml(val)}</${rule.name}>`);
		}

		let envelope: string;
		if (resolvedBody.trim().startsWith('<')) {
			envelope = wrapSoapEnvelope(resolvedBody, api.targetNamespace, headerAuthFragments.join(''));
		} else {
			const fieldsXml = Object.entries(inputMap)
				.map(([k, v]) => `    <${k}>${escapeXml(v)}</${k}>`)
				.join('\n');
			const opXml = `<${operationName}>\n${fieldsXml}\n  </${operationName}>`;
			envelope = wrapSoapEnvelope(opXml, api.targetNamespace, headerAuthFragments.join(''));
		}

		const parts = ['curl', '-X', 'POST', shellQuote(url)];
		for (const [k, v] of Object.entries(headers)) {
			parts.push('-H', shellQuote(`${k}: ${v}`));
		}
		parts.push('--data-raw', shellQuote(envelope));
		return parts.join(' \\\n  ');
	}

	// REST request
	const base = interpolatePlaceholders(api.base, credValues, inputMap).replace(/\/+$/, '');
	const rawPath = endpoint.path.startsWith('/') ? endpoint.path : `/${endpoint.path}`;
	const path = rawPath.replace(/\{([A-Za-z0-9_.-]+)\}/g, (m, k: string) => {
		const val = inputMap[k] ?? credValues[k];
		return val !== undefined && val !== '' ? encodeURIComponent(val) : m;
	});

	const queryParts: string[] = [];
	for (const p of effectiveParams) {
		if (p.key && !endpoint.path.includes(`{${p.key}}`) && p.value !== '') {
			queryParts.push(`${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`);
		}
	}
	for (const rule of authRules) {
		const val = resolveAuthRuleValue(rule.value, credValues, inputMap);
		if (val === null) continue;
		if (rule.in === 'query') {
			queryParts.push(`${encodeURIComponent(rule.name)}=${encodeURIComponent(val)}`);
		} else if (rule.in === 'header') {
			setHeaderCaseInsensitive(headers, rule.name, val);
		} else if (rule.in === 'body') {
			const trimmed = resolvedBody.trim();
			if (!trimmed) {
				resolvedBody = JSON.stringify({ [rule.name]: val }, null, 2);
			} else if (trimmed.startsWith('{')) {
				try {
					const parsed = JSON.parse(trimmed) as Record<string, unknown>;
					if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
						parsed[rule.name] = val;
						resolvedBody = JSON.stringify(parsed, null, 2);
					}
				} catch {
					// keep original body
				}
			}
		}
	}

	if (
		!getHeaderCaseInsensitive(headers, 'authorization') &&
		credValues.username &&
		credValues.password !== undefined
	) {
		const encoded =
			typeof btoa === 'function'
				? btoa(`${credValues.username}:${credValues.password}`)
				: `${credValues.username}:${credValues.password}`;
		setHeaderCaseInsensitive(headers, 'Authorization', `Basic ${encoded}`);
	}

	const method = endpoint.method;
	if (resolvedBody && method !== 'GET' && !getHeaderCaseInsensitive(headers, 'content-type')) {
		setHeaderCaseInsensitive(
			headers,
			'Content-Type',
			resolvedBody.trim().startsWith('<')
				? 'application/xml; charset=utf-8'
				: 'application/json; charset=utf-8'
		);
	}

	const fullBasePath = `${base}${path}`;
	const url =
		queryParts.length > 0
			? `${fullBasePath}${fullBasePath.includes('?') ? '&' : '?'}${queryParts.join('&')}`
			: fullBasePath;

	const parts = ['curl', '-X', method, shellQuote(url)];
	for (const [k, v] of Object.entries(headers)) {
		parts.push('-H', shellQuote(`${k}: ${v}`));
	}
	if (resolvedBody && method !== 'GET') {
		parts.push('--data-raw', shellQuote(resolvedBody));
	}
	return parts.join(' \\\n  ');
}
