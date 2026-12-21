import * as i18n from '$lib/paraglide/messages';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import * as soap from 'soap';
import type { IExOptions, IHeaders } from 'soap/lib/types';
import type { ResponsePayload } from '$lib/types/workspace';
import type { ActiveTunnel, ProtocolAdapter, ProtocolExecutionContext } from '../drivers/types';
import { performHttpRequest } from '../tunnel/http-transport';

const xmlParser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	removeNSPrefix: true,
	trimValues: true
});

const xmlBuilder = new XMLBuilder({
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	format: true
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

function wrapSoapEnvelope(innerOrFullXml: string, headerXml = ''): string {
	const trimmed = innerOrFullXml.trim();
	if (/<\s*(?:[A-Za-z0-9_-]+:)?Envelope[\s>]/i.test(trimmed)) {
		return trimmed;
	}
	const cleanBody = trimmed.replace(/^<\?xml[^>]*\?>\s*/i, '');
	const headerBlock = headerXml ? `\n  <soapenv:Header>\n    ${headerXml}\n  </soapenv:Header>` : '';
	return `<?xml version="1.0" encoding="utf-8"?>\n<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">${headerBlock}\n  <soapenv:Body>\n${cleanBody}\n  </soapenv:Body>\n</soapenv:Envelope>`;
}

function ensureXmlNamespace(innerXml: string, targetNamespace?: string): string {
	const trimmed = innerXml.trim();
	if (!targetNamespace || !trimmed.startsWith('<')) return trimmed;
	if (/<\s*(?:[A-Za-z0-9_-]+:)?Envelope[\s>]/i.test(trimmed)) {
		return trimmed;
	}
	// Inject xmlns on the first non-processing-instruction root tag if missing
	return trimmed.replace(
		/^((?:<\?xml[^>]*\?>\s*)*)<([A-Za-z_][A-Za-z0-9_.-]*)(\s[^>]*)?>/,
		(match, prolog: string, tagName: string, attrs = '') => {
			if (/\bxmlns(?::[A-Za-z0-9_-]+)?\s*=/.test(attrs)) {
				return match;
			}
			return `${prolog || ''}<${tagName} xmlns="${targetNamespace}"${attrs}>`;
		}
	);
}

function inferNamespaceFromSoapAction(soapAction: string, operationName: string): string {
	if (!/^https?:\/\//i.test(soapAction)) return '';
	if (operationName && soapAction.endsWith(`/${operationName}`)) {
		return soapAction.slice(0, soapAction.length - operationName.length);
	}
	const lastSlash = soapAction.lastIndexOf('/');
	return lastSlash > 7 ? soapAction.slice(0, lastSlash + 1) : '';
}

function extractSoapBodyFromInputs(
	operationName: string,
	inputs: Record<string, string>,
	targetNamespace?: string
): string {
	const obj: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(inputs)) {
		obj[k] = v;
	}
	const bodyXml = ensureXmlNamespace(xmlBuilder.build({ [operationName]: obj }), targetNamespace);
	return wrapSoapEnvelope(bodyXml);
}

interface CapturedSoapExchange {
	method: string;
	url: string;
	headers: Record<string, string>;
	body?: string;
	status?: number;
	statusText?: string;
	responseHeaders?: Record<string, string>;
}

/**
 * Custom soap.HttpClient bridging node-soap requests through our SSH-tunnel-aware transport.
 */
class TunnelAwareSoapHttpClient extends soap.HttpClient {
	private tunnel: ActiveTunnel | null;
	lastExchange: CapturedSoapExchange | null = null;

	constructor(tunnel: ActiveTunnel | null = null) {
		super();
		this.tunnel = tunnel;
	}

	override request(
		rurl: string,
		data: unknown,
		callback: (error: unknown, res?: unknown, body?: unknown) => unknown,
		exheaders?: IHeaders,
		_exoptions?: IExOptions
	): any {
		const method = data ? 'POST' : 'GET';
		const headers: Record<string, string> = {};
		if (exheaders) {
			for (const [k, v] of Object.entries(exheaders)) {
				if (v !== undefined) headers[k] = String(v);
			}
		}
		const body = typeof data === 'string' ? data : data ? JSON.stringify(data) : undefined;

		performHttpRequest({
			url: rurl,
			method,
			headers,
			body,
			tunnel: this.tunnel
		})
			.then((res) => {
				this.lastExchange = {
					method,
					url: rurl,
					headers,
					body,
					status: res.status,
					statusText: res.statusText,
					responseHeaders: res.headers
				};
				callback(
					null,
					{
						status: res.status,
						statusCode: res.status,
						headers: res.headers,
						data: res.rawText
					},
					res.rawText
				);
			})
			.catch((err) => {
				this.lastExchange = { method, url: rurl, headers, body };
				callback(err);
			});

		return undefined;
	}
}

export class SoapProtocolAdapter implements ProtocolAdapter {
	readonly protocol = 'soap' as const;

	buildRequestUrl(ctx: ProtocolExecutionContext): string {
		return interpolatePlaceholders(ctx.api.base, ctx.resolvedCredentials, ctx.inputs);
	}

	async executeRequest(ctx: ProtocolExecutionContext): Promise<ResponsePayload> {
		const startedAt = Date.now();
		const endpointUrl = this.buildRequestUrl(ctx);
		const wsdlUrl = ctx.api.wsdl
			? interpolatePlaceholders(ctx.api.wsdl, ctx.resolvedCredentials, ctx.inputs)
			: '';
		const operationName = ctx.endpoint.path.replace(/^\/+/, '').trim() || ctx.endpoint.name;
		const soapAction = ctx.endpoint.soapAction
			? interpolatePlaceholders(ctx.endpoint.soapAction, ctx.resolvedCredentials, ctx.inputs)
			: operationName;
		const resolvedTargetNs =
			ctx.api.targetNamespace || inferNamespaceFromSoapAction(soapAction, operationName);

		const headers: Record<string, string> = {
			'Content-Type': 'text/xml; charset=utf-8',
			Accept: 'text/xml, application/xml, */*'
		};
		if (soapAction) {
			headers.SOAPAction = soapAction.startsWith('"') ? soapAction : `"${soapAction}"`;
		}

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

		const authRules =
			ctx.credential?.authMode === 'custom'
				? (ctx.credential.auth ?? [])
				: (ctx.api.auth ?? []);

		const headerAuthFragments: string[] = [];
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
				headerAuthFragments.push(`<${rule.name}>${resolvedVal}</${rule.name}>`);
			}
		}

		const rawBody = ctx.body
			? interpolatePlaceholders(ctx.body, ctx.resolvedCredentials, ctx.inputs)
			: '';

		// Path 1: Explicit XML payload (or no WSDL URL configured) -> send SOAP Envelope directly
		if (rawBody.trim().startsWith('<') || !wsdlUrl) {
			const envelope = rawBody.trim()
				? wrapSoapEnvelope(
						ensureXmlNamespace(rawBody, resolvedTargetNs),
						headerAuthFragments.join('')
					)
				: extractSoapBodyFromInputs(operationName, ctx.inputs, resolvedTargetNs);

			const res = await performHttpRequest({
				url: endpointUrl,
				method: 'POST',
				headers,
				body: envelope,
				tunnel: ctx.tunnel
			});

			const parsed = xmlParser.parse(res.rawText || '<Empty />');
			return {
				status: res.status,
				statusText: res.statusText,
				ms: res.ms,
				sizeBytes: res.sizeBytes,
				format: 'xml',
				rawText: res.rawText,
				data: parsed,
				headers: res.headers,
				sourceLabel: ctx.tunnel ? `SOAP via SSH (${ctx.tunnel.connectionId})` : 'Live SOAP',
				requestDetails: {
					method: 'POST',
					url: endpointUrl,
					headers,
					body: envelope,
					...(ctx.tunnel ? { via: ctx.tunnel.connectionId } : {})
				}
			};
		}

		// Path 2: Live WSDL client invocation via `soap`
		const httpClient = new TunnelAwareSoapHttpClient(ctx.tunnel ?? null);
		const client = await soap.createClientAsync(
			wsdlUrl,
			{
				httpClient,
				endpoint: endpointUrl,
				wsdl_headers: headers
			},
			endpointUrl
		);

		const username = ctx.resolvedCredentials.username || ctx.resolvedCredentials.user;
		const password = ctx.resolvedCredentials.password || ctx.resolvedCredentials.ws_password;
		const token = ctx.resolvedCredentials.token;

		if (token) {
			client.setSecurity(new soap.BearerSecurity(token));
		} else if (username && password !== undefined) {
			client.setSecurity(new soap.WSSecurity(username, password));
		}

		for (const [k, v] of Object.entries(headers)) {
			if (k.toLowerCase() !== 'content-type') {
				client.addHttpHeader(k, v);
			}
		}

		let args: Record<string, unknown> = { ...ctx.inputs };
		if (rawBody.trim().startsWith('{')) {
			try {
				args = { ...args, ...(JSON.parse(rawBody) as Record<string, unknown>) };
			} catch {
				// ignore malformed JSON args
			}
		}

		const asyncMethodName = `${operationName}Async`;
		const invoker = client[asyncMethodName] as
			| ((reqArgs: Record<string, unknown>) => Promise<[unknown, string, Record<string, unknown>]>)
			| undefined;

		if (typeof invoker !== 'function') {
			throw new Error(i18n.srv_soap_op_not_found({ op: operationName }));
		}

		const [resultObj, rawResponse] = await invoker.call(client, args);
		const rawText = rawResponse || client.lastResponse || '';
		const parsedData = rawText ? xmlParser.parse(rawText) : resultObj;
		const finalBody = rawText || JSON.stringify(resultObj, null, 2);
		const exchange = httpClient.lastExchange;

		return {
			status: exchange?.status ?? 200,
			statusText: exchange?.statusText ?? 'OK',
			ms: Date.now() - startedAt,
			sizeBytes: Buffer.byteLength(finalBody, 'utf-8'),
			format: 'xml',
			rawText: finalBody,
			data: parsedData,
			headers: exchange?.responseHeaders ?? { 'content-type': 'text/xml; charset=utf-8' },
			sourceLabel: ctx.tunnel ? `WSDL SOAP via SSH (${ctx.tunnel.connectionId})` : 'Live WSDL SOAP',
			requestDetails: {
				method: exchange?.method ?? 'POST',
				url: exchange?.url ?? endpointUrl,
				headers: exchange?.headers ?? headers,
				body: exchange?.body ?? client.lastRequest ?? undefined,
				...(ctx.tunnel ? { via: ctx.tunnel.connectionId } : {})
			}
		};
	}
}
