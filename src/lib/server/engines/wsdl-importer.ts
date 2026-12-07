import { XMLParser } from 'fast-xml-parser';
import * as soap from 'soap';
import type { IExOptions, IHeaders, IOptions } from 'soap/lib/types';
import type {
	ApiDefinition,
	CredentialDefinition,
	EndpointDefinition,
	KeyValuePair,
	SshConnection
} from '$lib/types/workspace';
import {
	assertSafeRemoteHttpUrl,
	fetchTextViaOptionalTunnel
} from '../tunnel/fetch-via-tunnel';
import { loadWorkspace, saveApi, saveApiCredentials } from '../workspace/fs-store';

export interface ImportWsdlInput {
	wsdlUrl?: string;
	rawWsdl?: string;
	apiName?: string;
	sshConnectionId?: string;
	basicUser?: string;
	basicPass?: string;
}

export interface ImportWsdlResult {
	api: ApiDefinition;
	credentials: CredentialDefinition[];
	operationsCount: number;
}

function slugify(name: string): string {
	return (
		name
			.toLowerCase()
			.trim()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/(^-|-$)/g, '') || 'soap-service'
	);
}

function uid(): string {
	return Math.random().toString(36).slice(2, 7);
}

function buildXmlSnippetFromSchema(
	opName: string,
	inputDesc: unknown,
	targetNamespace = '',
	depth = 0
): { xml: string; leafFields: KeyValuePair[] } {
	const leafFields: KeyValuePair[] = [];
	const indent = '  '.repeat(depth);
	const nsAttr = targetNamespace ? ` xmlns="${targetNamespace}"` : '';

	if (!inputDesc || typeof inputDesc !== 'object') {
		return {
			xml: `${indent}<${opName}${nsAttr}>\n${indent}  <!-- parameters -->\n${indent}</${opName}>`,
			leafFields
		};
	}

	const defaultValueForXsdType = (val: unknown): string => {
		if (typeof val !== 'string') return String(val ?? '');
		const lower = val.toLowerCase();
		if (
			lower.includes('int') ||
			lower.includes('long') ||
			lower.includes('short') ||
			lower.includes('byte') ||
			lower.includes('decimal') ||
			lower.includes('float') ||
			lower.includes('double')
		) {
			return '0';
		}
		if (lower.includes('bool')) {
			return 'true';
		}
		return '';
	};

	const renderObj = (
		node: Record<string, unknown>,
		curDepth: number
	): string[] => {
		const lines: string[] = [];
		const pad = '  '.repeat(curDepth);

		for (const [rawKey, val] of Object.entries(node)) {
			if (rawKey === 'targetNSAlias' || rawKey === 'targetNamespace') continue;
			const tag = rawKey.replace(/\[\]$/, '');

			if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
				lines.push(`${pad}<${tag}>`);
				lines.push(...renderObj(val as Record<string, unknown>, curDepth + 1));
				lines.push(`${pad}</${tag}>`);
			} else {
				const placeholder = `{${tag}}`;
				if (!leafFields.some((f) => f.key === tag) && leafFields.length < 16) {
					leafFields.push({ key: tag, value: defaultValueForXsdType(val) });
				}
				lines.push(`${pad}<${tag}>${placeholder}</${tag}>`);
			}
		}
		return lines;
	};

	const innerLines = renderObj(inputDesc as Record<string, unknown>, depth + 1);
	const xml = [
		`${indent}<${opName}${nsAttr}>`,
		...(innerLines.length ? innerLines : [`${indent}  <!-- no input elements -->`]),
		`${indent}</${opName}>`
	].join('\n');

	return { xml, leafFields };
}

const MAX_WSDL_REMOTE_REFS = 64;

function mergeRequestHeaders(
	baseHeaders: Record<string, string>,
	extraHeaders?: IHeaders
): Record<string, string> {
	const merged: Record<string, string> = {};
	const byLower = new Map<string, string>();

	const applyEntry = (rawKey: string, val: unknown) => {
		if (val === undefined || val === null) return;
		const key = rawKey.trim();
		if (!key) return;
		const lower = key.toLowerCase();
		const prevKey = byLower.get(lower);
		if (prevKey && prevKey !== key) {
			delete merged[prevKey];
		}
		byLower.set(lower, key);
		merged[key] = String(val);
	};

	for (const [k, v] of Object.entries(baseHeaders)) {
		applyEntry(k, v);
	}
	if (extraHeaders) {
		for (const [k, v] of Object.entries(extraHeaders)) {
			applyEntry(k, v);
		}
	}
	return merged;
}

class WsdlImportHttpClient extends soap.HttpClient {
	private sshConn?: SshConnection;
	private sshConnections: SshConnection[];
	private defaultHeaders: Record<string, string>;
	private inFlightCache = new Map<string, Promise<string>>();
	private requestCount = 0;
	lastRemoteFetchError: Error | null = null;

	constructor(
		sshConn: SshConnection | undefined,
		sshConnections: SshConnection[],
		defaultHeaders: Record<string, string>
	) {
		super();
		this.sshConn = sshConn;
		this.sshConnections = sshConnections;
		this.defaultHeaders = defaultHeaders;
	}

	override request(
		rurl: string,
		_data: unknown,
		callback: (error: unknown, res?: unknown, body?: unknown) => unknown,
		exheaders?: IHeaders,
		_exoptions?: IExOptions
	): ReturnType<soap.HttpClient['request']> {
		let safeUrl: string;
		try {
			safeUrl = assertSafeRemoteHttpUrl(rurl).toString();
		} catch (err) {
			const validationErr = err instanceof Error ? err : new Error(String(err));
			this.lastRemoteFetchError = validationErr;
			callback(validationErr);
			return undefined as unknown as ReturnType<soap.HttpClient['request']>;
		}

		const headers = mergeRequestHeaders(this.defaultHeaders, exheaders);
		let pending = this.inFlightCache.get(safeUrl);
		if (!pending) {
			this.requestCount += 1;
			if (this.requestCount > MAX_WSDL_REMOTE_REFS) {
				const limitErr = new Error(
					`Exceeded maximum remote WSDL/XSD reference limit (${MAX_WSDL_REMOTE_REFS}).`
				);
				this.lastRemoteFetchError = limitErr;
				callback(limitErr);
				return undefined as unknown as ReturnType<soap.HttpClient['request']>;
			}
			pending = fetchTextViaOptionalTunnel(
				safeUrl,
				this.sshConn,
				headers,
				this.sshConnections
			);
			this.inFlightCache.set(safeUrl, pending);
		}

		pending
			.then((xmlText) => {
				callback(
					null,
					{
						status: 200,
						statusCode: 200,
						headers: { 'content-type': 'text/xml; charset=utf-8' },
						data: xmlText
					},
					xmlText
				);
			})
			.catch((err) => {
				const msg = err instanceof Error ? err.message : String(err);
				const fetchErr = new Error(
					`Failed to fetch referenced WSDL/XSD (${safeUrl}): ${msg}`
				);
				this.lastRemoteFetchError = fetchErr;
				callback(fetchErr);
			});

		return undefined as unknown as ReturnType<soap.HttpClient['request']>;
	}
}

function parseWsdlWithSoapLib(
	wsdlXml: string,
	wsdlUrl: string,
	sshConn: SshConnection | undefined,
	sshConnections: SshConnection[],
	fetchHeaders: Record<string, string>
): Promise<{
	serviceName: string;
	endpointLocation: string;
	targetNamespace: string;
	operations: Array<{
		name: string;
		soapAction: string;
		inputDesc: unknown;
	}>;
}> {
	return new Promise((resolve, reject) => {
		const httpClient = new WsdlImportHttpClient(sshConn, sshConnections, fetchHeaders);
		const wsdlCache: Record<string, soap.WSDL> = {};
		const effectiveUri = wsdlUrl || 'urn:inline-wsdl';
		const wsdlOptions: IOptions & { WSDL_CACHE?: Record<string, soap.WSDL> } = {
			httpClient,
			wsdl_headers: fetchHeaders,
			WSDL_CACHE: wsdlCache,
			wsdl_options: {
				overrideImportLocation: (
					resolvedPath: string,
					parentUri: string,
					rawLocation: string
				): string => {
					if (!/^https?:/i.test(rawLocation) && !/^https?:/i.test(parentUri)) {
						if (/^[a-z][a-z0-9+.-]*:/i.test(rawLocation)) {
							assertSafeRemoteHttpUrl(rawLocation);
						}
						const relErr = new Error(
							`Cannot resolve relative WSDL/XSD reference "${rawLocation}" without a base WSDL URL.`
						);
						httpClient.lastRemoteFetchError = relErr;
						throw relErr;
					}
					try {
						return assertSafeRemoteHttpUrl(resolvedPath).toString();
					} catch (err) {
						const safeErr = err instanceof Error ? err : new Error(String(err));
						httpClient.lastRemoteFetchError = safeErr;
						throw safeErr;
					}
				}
			}
		};

		const wsdl = new soap.WSDL(wsdlXml, effectiveUri, wsdlOptions);
		if (wsdlUrl) {
			wsdlCache[wsdlUrl] = wsdl;
		}
		wsdl.onReady((err) => {
			if (err) {
				reject(httpClient.lastRemoteFetchError ?? err);
				return;
			}
			try {
				const servicesDesc = wsdl.describeServices() as Record<
					string,
					Record<string, Record<string, { input?: unknown }>>
				>;
				const serviceNames = Object.keys(servicesDesc);
				const serviceName = serviceNames[0] || '';
				const targetNamespace = String(wsdl.definitions?.$targetNamespace || '');
				let endpointLocation = '';
				const operations: Array<{ name: string; soapAction: string; inputDesc: unknown }> = [];

				const svcDefs = wsdl.definitions?.services;
				if (svcDefs && serviceName && svcDefs[serviceName]?.ports) {
					const firstPortKey = Object.keys(svcDefs[serviceName].ports)[0];
					const firstPort = firstPortKey ? svcDefs[serviceName].ports[firstPortKey] : undefined;
					endpointLocation = firstPort?.location || '';

					const bindingMethods = firstPort?.binding?.methods;
					const portDesc = firstPortKey ? servicesDesc[serviceName]?.[firstPortKey] : undefined;
					if (portDesc) {
						for (const [opName, opSchema] of Object.entries(portDesc)) {
							const soapAction =
								(bindingMethods?.[opName] as { soapAction?: string } | undefined)?.soapAction ||
								opName;
							operations.push({
								name: opName,
								soapAction,
								inputDesc: opSchema?.input ?? null
							});
						}
					}
				}

				resolve({ serviceName, endpointLocation, targetNamespace, operations });
			} catch (parseErr) {
				reject(parseErr);
			}
		});
	});
}

function parseWsdlWithFastXmlFallback(wsdlXml: string): {
	serviceName: string;
	endpointLocation: string;
	targetNamespace: string;
	operations: Array<{ name: string; soapAction: string; inputDesc: unknown }>;
} {
	const parser = new XMLParser({
		ignoreAttributes: false,
		attributeNamePrefix: '@_',
		removeNSPrefix: true,
		isArray: (name) => ['service', 'port', 'portType', 'binding', 'operation'].includes(name)
	});
	const doc = parser.parse(wsdlXml) as Record<string, unknown>;
	const defs = (doc.definitions ?? doc) as Record<string, unknown>;
	const targetNamespace = String(defs['@_targetNamespace'] || '');

	const services = (defs.service as Array<Record<string, unknown>> | undefined) ?? [];
	const firstService = services[0];
	const serviceName = String(firstService?.['@_name'] || '');

	let endpointLocation = '';
	const ports = (firstService?.port as Array<Record<string, unknown>> | undefined) ?? [];
	const addr = ports[0]?.address as Record<string, unknown> | undefined;
	if (addr?.['@_location']) {
		endpointLocation = String(addr['@_location']);
	}

	const actionByOp = new Map<string, string>();
	const bindings = (defs.binding as Array<Record<string, unknown>> | undefined) ?? [];
	for (const b of bindings) {
		const ops = (b.operation as Array<Record<string, unknown>> | undefined) ?? [];
		for (const op of ops) {
			const name = String(op['@_name'] || '');
			const soapOp = op.operation as Record<string, unknown> | undefined;
			if (name && soapOp?.['@_soapAction']) {
				actionByOp.set(name, String(soapOp['@_soapAction']));
			}
		}
	}

	const operations: Array<{ name: string; soapAction: string; inputDesc: unknown }> = [];
	const seen = new Set<string>();
	const portTypes = (defs.portType as Array<Record<string, unknown>> | undefined) ?? [];
	for (const pt of portTypes) {
		const ops = (pt.operation as Array<Record<string, unknown>> | undefined) ?? [];
		for (const op of ops) {
			const name = String(op['@_name'] || '');
			if (!name || seen.has(name)) continue;
			seen.add(name);
			operations.push({
				name,
				soapAction: actionByOp.get(name) || name,
				inputDesc: null
			});
		}
	}

	return { serviceName, endpointLocation, targetNamespace, operations };
}

export async function importSoapWsdl(input: ImportWsdlInput): Promise<ImportWsdlResult> {
	const workspace = await loadWorkspace();
	const sshConnections = workspace.connections.filter(
		(c): c is SshConnection => c.type === 'ssh'
	);
	const sshConn = input.sshConnectionId
		? sshConnections.find((c) => c.id === input.sshConnectionId)
		: undefined;

	if (input.sshConnectionId && !sshConn) {
		throw new Error(`SSH connection "${input.sshConnectionId}" not found.`);
	}

	const fetchHeaders: Record<string, string> = {
		Accept: 'text/xml, application/xml, application/wsdl+xml, application/xsd+xml, */*'
	};
	if (input.basicUser) {
		const token = Buffer.from(`${input.basicUser}:${input.basicPass ?? ''}`).toString('base64');
		fetchHeaders.Authorization = `Basic ${token}`;
	}

	let wsdlXml = input.rawWsdl?.trim() || '';
	const wsdlUrl = input.wsdlUrl?.trim() || '';

	if (!wsdlXml) {
		if (!wsdlUrl) {
			throw new Error('Provide either a WSDL URL or raw WSDL XML.');
		}
		wsdlXml = await fetchTextViaOptionalTunnel(
			wsdlUrl,
			sshConn,
			fetchHeaders,
			sshConnections
		);
	}

	if (!wsdlXml.includes('<')) {
		throw new Error('Fetched content does not appear to be valid WSDL XML.');
	}

	let parsed: {
		serviceName: string;
		endpointLocation: string;
		targetNamespace: string;
		operations: Array<{ name: string; soapAction: string; inputDesc: unknown }>;
	};

	try {
		parsed = await parseWsdlWithSoapLib(
			wsdlXml,
			wsdlUrl,
			sshConn,
			sshConnections,
			fetchHeaders
		);
		if (parsed.operations.length === 0) {
			const fallback = parseWsdlWithFastXmlFallback(wsdlXml);
			if (fallback.operations.length > 0) parsed = fallback;
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (
			msg.includes('Failed to fetch referenced WSDL/XSD') ||
			msg.includes('Cannot resolve relative WSDL/XSD reference') ||
			msg.includes('Exceeded maximum remote WSDL/XSD reference limit') ||
			msg.includes('URL must use http:// or https://') ||
			msg.includes('Refusing request to link-local or metadata host')
		) {
			throw err;
		}
		parsed = parseWsdlWithFastXmlFallback(wsdlXml);
	}

	if (parsed.operations.length === 0) {
		throw new Error('No SOAP operations were found in this WSDL.');
	}

	let fallbackBase = 'https://{endpoint_host}/service';
	if (parsed.endpointLocation) {
		fallbackBase = parsed.endpointLocation;
	} else if (wsdlUrl) {
		fallbackBase = wsdlUrl.replace(/\?wsdl$/i, '');
	}

	const hostHint = (() => {
		try {
			return new URL(fallbackBase).hostname;
		} catch {
			return 'soap.example.com';
		}
	})();

	const resolvedName =
		input.apiName?.trim() || parsed.serviceName || `${hostHint} (SOAP)`;
	const baseSlug = slugify(resolvedName);
	let slug = baseSlug;
	let suffix = 2;
	while (workspace.apis.some((a) => a.slug === slug)) {
		slug = `${baseSlug}-${suffix++}`;
	}

	const endpoints: EndpointDefinition[] = parsed.operations.map((op) => {
		const { xml, leafFields } = buildXmlSnippetFromSchema(
			op.name,
			op.inputDesc,
			parsed.targetNamespace
		);
		return {
			id: `soap_${uid()}`,
			method: 'SOAP',
			path: `/${op.name}`,
			name: op.name,
			soapAction: op.soapAction,
			params: leafFields,
			body: xml
		};
	});

	const sampleOp = parsed.operations[0];
	const sampleData = {
		Envelope: {
			Body: {
				[`${sampleOp.name}Response`]: {
					Success: true,
					Service: resolvedName
				}
			}
		}
	};

	const apiDef: ApiDefinition = {
		id: `soap_${uid()}`,
		slug,
		name: resolvedName,
		protocol: 'soap',
		base: fallbackBase,
		wsdl: wsdlUrl || undefined,
		targetNamespace: parsed.targetNamespace || undefined,
		fields: [
			{ key: 'username', label: 'Username', type: 'text' },
			{ key: 'password', label: 'Password', type: 'secret' }
		],
		sample: sampleData,
		sampleXml: `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n  <soap:Body>\n    <${sampleOp.name}Response>\n      <Success>true</Success>\n    </${sampleOp.name}Response>\n  </soap:Body>\n</soap:Envelope>`,
		endpoints
	};

	const starterCred: CredentialDefinition = {
		id: `c_${uid()}`,
		api: apiDef.id,
		name: sshConn ? `Default (via ${sshConn.name})` : 'Default',
		source: 'manual',
		via: sshConn?.id || '',
		values: {
			username: input.basicUser || '',
			password: input.basicPass || ''
		},
		queryConfig: {
			queryId: workspace.queries[0]?.id || '',
			params: {},
			map: {},
			cachedValues: null,
			cachedAt: null
		}
	};

	await saveApi(apiDef, workspace.settings.dataDir);
	await saveApiCredentials(apiDef.slug, [starterCred], workspace.settings.dataDir);

	return {
		api: apiDef,
		credentials: [starterCred],
		operationsCount: endpoints.length
	};
}
