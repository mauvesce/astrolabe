import { dereference, upgrade } from '@scalar/openapi-parser';
import type {
	ApiDefinition,
	ApiField,
	AuthInjection,
	CredentialDefinition,
	EndpointDefinition,
	HttpMethod,
	KeyValuePair,
	SshConnection
} from '$lib/types/workspace';
import { fetchTextViaOptionalTunnel } from '../tunnel/fetch-via-tunnel';
import { loadWorkspace, saveApi, saveApiCredentials } from '../workspace/fs-store';

export interface ImportOpenApiInput {
	specUrl?: string;
	rawSpec?: string;
	apiName?: string;
	sshConnectionId?: string;
	basicUser?: string;
	basicPass?: string;
}

export interface ImportOpenApiResult {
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
			.replace(/(^-|-$)/g, '') || 'openapi-service'
	);
}

function uid(): string {
	return Math.random().toString(36).slice(2, 7);
}

function synthesizeExample(schema: unknown, seen = new Set<object>(), depth = 0): unknown {
	if (!schema || typeof schema !== 'object' || depth > 5) return undefined;
	if (seen.has(schema as object)) return {};
	seen.add(schema as object);

	const s = schema as Record<string, unknown>;
	if (s.example !== undefined) return s.example;
	if (Array.isArray(s.examples) && s.examples.length > 0) return s.examples[0];
	if (s.default !== undefined) return s.default;
	if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];

	if (Array.isArray(s.allOf)) {
		const merged: Record<string, unknown> = {};
		for (const sub of s.allOf) {
			const val = synthesizeExample(sub, seen, depth + 1);
			if (val && typeof val === 'object' && !Array.isArray(val)) {
				Object.assign(merged, val);
			}
		}
		return merged;
	}

	if (Array.isArray(s.oneOf) && s.oneOf.length > 0) {
		return synthesizeExample(s.oneOf[0], seen, depth + 1);
	}
	if (Array.isArray(s.anyOf) && s.anyOf.length > 0) {
		return synthesizeExample(s.anyOf[0], seen, depth + 1);
	}

	const type = Array.isArray(s.type) ? s.type[0] : s.type;
	if (type === 'object' || s.properties) {
		const obj: Record<string, unknown> = {};
		const props = (s.properties as Record<string, unknown> | undefined) ?? {};
		for (const [k, propSchema] of Object.entries(props)) {
			obj[k] = synthesizeExample(propSchema, new Set(seen), depth + 1);
		}
		return obj;
	}

	if (type === 'array' || s.items) {
		const item = synthesizeExample(s.items, new Set(seen), depth + 1);
		return item !== undefined ? [item] : [];
	}

	if (type === 'integer' || type === 'number') return 0;
	if (type === 'boolean') return true;
	if (type === 'string') {
		if (s.format === 'date') return '2026-08-20';
		if (s.format === 'date-time') return '2026-08-20T12:00:00Z';
		if (s.format === 'email') return 'user@example.com';
		if (s.format === 'uuid') return '00000000-0000-0000-0000-000000000000';
		return 'string';
	}
	return null;
}

function extractParamExample(p: Record<string, unknown>): unknown {
	if (p.example !== undefined) return p.example;
	if (Array.isArray(p.examples) && p.examples.length > 0) return p.examples[0];
	if (p.examples && typeof p.examples === 'object') {
		const first = Object.values(p.examples as Record<string, Record<string, unknown>>)[0];
		if (first && typeof first === 'object' && 'value' in first && first.value !== undefined) {
			return first.value;
		}
		if (first !== undefined) return first;
	}
	if (p.schema) return synthesizeExample(p.schema);
	return undefined;
}

function extractBodyExample(op: Record<string, unknown>): string | undefined {
	const reqBody = op.requestBody as Record<string, unknown> | undefined;
	const content = reqBody?.content as Record<string, Record<string, unknown>> | undefined;
	if (!content) return undefined;

	const jsonMedia =
		content['application/json'] ??
		Object.entries(content).find(([k]) => k.includes('json'))?.[1];
	if (!jsonMedia) return undefined;

	if (jsonMedia.example !== undefined) {
		return JSON.stringify(jsonMedia.example, null, 2);
	}
	if (jsonMedia.examples && typeof jsonMedia.examples === 'object') {
		const first = Object.values(jsonMedia.examples as Record<string, Record<string, unknown>>)[0];
		if (first?.value !== undefined) {
			return JSON.stringify(first.value, null, 2);
		}
	}
	if (jsonMedia.schema) {
		const synthesized = synthesizeExample(jsonMedia.schema);
		if (synthesized !== undefined) {
			return JSON.stringify(synthesized, null, 2);
		}
	}
	return undefined;
}

function extractSampleResponse(op: Record<string, unknown>): unknown {
	const responses = op.responses as Record<string, Record<string, unknown>> | undefined;
	if (!responses) return undefined;
	const okResp =
		responses['200'] ??
		responses['201'] ??
		Object.entries(responses).find(([code]) => code.startsWith('2'))?.[1];
	const content = okResp?.content as Record<string, Record<string, unknown>> | undefined;
	if (!content) return undefined;

	const jsonMedia =
		content['application/json'] ??
		Object.entries(content).find(([k]) => k.includes('json'))?.[1];
	if (!jsonMedia) return undefined;

	if (jsonMedia.example !== undefined) return jsonMedia.example;
	if (jsonMedia.examples && typeof jsonMedia.examples === 'object') {
		const first = Object.values(jsonMedia.examples as Record<string, Record<string, unknown>>)[0];
		if (first?.value !== undefined) return first.value;
	}
	if (jsonMedia.schema) return synthesizeExample(jsonMedia.schema);
	return undefined;
}

export async function importOpenApi(input: ImportOpenApiInput): Promise<ImportOpenApiResult> {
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
		Accept: 'application/json, application/yaml, text/yaml, text/plain, */*'
	};
	if (input.basicUser) {
		const token = Buffer.from(`${input.basicUser}:${input.basicPass ?? ''}`).toString('base64');
		fetchHeaders.Authorization = `Basic ${token}`;
	}

	let rawSpec = input.rawSpec?.trim() || '';
	const specUrl = input.specUrl?.trim() || '';

	if (!rawSpec) {
		if (!specUrl) {
			throw new Error('Provide either an OpenAPI URL or paste a JSON/YAML specification.');
		}
		rawSpec = await fetchTextViaOptionalTunnel(specUrl, sshConn, fetchHeaders, sshConnections);
	}

	const upgraded = upgrade(rawSpec);
	if (!upgraded.specification) {
		throw new Error('Could not parse OpenAPI/Swagger specification.');
	}
	const deref = await dereference(upgraded.specification);
	const doc = deref.specification as Record<string, unknown> | undefined;

	if (!doc || !doc.paths || typeof doc.paths !== 'object') {
		const msg = deref.errors?.[0]?.message || 'No API paths were found in this OpenAPI document.';
		throw new Error(msg);
	}

	const info = (doc.info as Record<string, unknown> | undefined) ?? {};
	const servers = (doc.servers as Array<Record<string, unknown>> | undefined) ?? [];
	let baseUrl = String(servers[0]?.url || '').replace(/\/+$/, '');

	const serverVars = (servers[0]?.variables as Record<string, Record<string, unknown>> | undefined) ?? {};
	const defaultValues: Record<string, string> = {};

	const fields: ApiField[] = [];
	const auth: AuthInjection[] = [];
	const seenFields = new Set<string>();

	const addField = (field: ApiField, defaultVal = '') => {
		if (seenFields.has(field.key)) return;
		seenFields.add(field.key);
		fields.push(field);
		if (defaultVal) defaultValues[field.key] = defaultVal;
	};

	for (const [varName, varMeta] of Object.entries(serverVars)) {
		const def = varMeta?.default ? String(varMeta.default) : '';
		const enums = Array.isArray(varMeta?.enum) ? varMeta.enum.map(String) : undefined;
		addField(
			enums?.length
				? { key: varName, label: varName, type: 'select', options: enums }
				: { key: varName, label: varName, type: 'text' },
			def
		);
	}

	if (!baseUrl) {
		if (specUrl) {
			try {
				baseUrl = new URL(specUrl).origin;
			} catch {
				baseUrl = 'https://api.example.com';
			}
		} else {
			baseUrl = 'https://api.example.com';
		}
	} else if (baseUrl.startsWith('/') && specUrl) {
		try {
			baseUrl = new URL(specUrl).origin + baseUrl;
		} catch {
			// keep relative base if no valid origin
		}
	}

	const components = (doc.components as Record<string, unknown> | undefined) ?? {};
	const securitySchemes =
		(components.securitySchemes as Record<string, Record<string, unknown>> | undefined) ?? {};

	for (const [schemeName, scheme] of Object.entries(securitySchemes)) {
		const stype = String(scheme.type || '');
		if (stype === 'http') {
			const httpScheme = String(scheme.scheme || '').toLowerCase();
			if (httpScheme === 'bearer') {
				addField({ key: 'token', label: 'Bearer token', type: 'secret' });
				auth.push({ in: 'header', name: 'Authorization', value: 'Bearer {token}' });
			} else if (httpScheme === 'basic') {
				addField({ key: 'username', label: 'Username', type: 'text' });
				addField({ key: 'password', label: 'Password', type: 'secret' });
			}
		} else if (stype === 'apiKey') {
			const keyName = String(scheme.name || schemeName);
			const fieldKey = slugify(keyName).replace(/-/g, '_');
			const loc = String(scheme.in || 'header');
			addField({ key: fieldKey, label: keyName, type: 'secret' });
			if (loc === 'query' || loc === 'header') {
				auth.push({ in: loc, name: keyName, value: `{${fieldKey}}` });
			}
		} else if (stype === 'oauth2' || stype === 'openIdConnect') {
			addField({ key: 'token', label: `${schemeName} token`, type: 'secret' });
			auth.push({ in: 'header', name: 'Authorization', value: 'Bearer {token}' });
		}
	}

	const apiHeadersMap = new Map<string, KeyValuePair>();
	const addApiHeader = (key: string, value: string) => {
		const k = key.trim();
		if (!k) return;
		apiHeadersMap.set(k.toLowerCase(), { key: k, value });
	};

	const rawGlobalHeaders =
		(doc['x-headers'] as Record<string, unknown> | undefined) ??
		(servers[0]?.['x-headers'] as Record<string, unknown> | undefined);
	if (rawGlobalHeaders && typeof rawGlobalHeaders === 'object' && !Array.isArray(rawGlobalHeaders)) {
		for (const [k, v] of Object.entries(rawGlobalHeaders)) {
			addApiHeader(k, v !== undefined && v !== null ? String(v) : '');
		}
	}

	const rootParams = doc.parameters as Record<string, Record<string, unknown>> | Array<Record<string, unknown>> | undefined;
	if (Array.isArray(rootParams)) {
		for (const p of rootParams) {
			if (String(p?.in || '') === 'header' && p?.name) {
				const ex = extractParamExample(p) ?? '';
				addApiHeader(String(p.name), ex !== undefined && ex !== null ? String(ex) : '');
			}
		}
	}

	const methodOrder: Array<[string, HttpMethod]> = [
		['get', 'GET'],
		['post', 'POST'],
		['put', 'PUT'],
		['patch', 'PATCH'],
		['delete', 'DELETE']
	];

	const endpoints: EndpointDefinition[] = [];
	let sampleResponse: unknown = undefined;

	const pathsObj = doc.paths as Record<string, Record<string, unknown>>;
	for (const [rawPath, pathItem] of Object.entries(pathsObj)) {
		if (!pathItem || typeof pathItem !== 'object') continue;
		const pathParams = Array.isArray(pathItem.parameters)
			? (pathItem.parameters as Array<Record<string, unknown>>)
			: [];

		for (const [lowerMethod, httpMethod] of methodOrder) {
			const op = pathItem[lowerMethod] as Record<string, unknown> | undefined;
			if (!op || typeof op !== 'object') continue;

			const opParams = Array.isArray(op.parameters)
				? (op.parameters as Array<Record<string, unknown>>)
				: [];

			const mergedParams = new Map<string, KeyValuePair>();
			const mergedHeaders = new Map<string, KeyValuePair>();

			for (const p of [...pathParams, ...opParams]) {
				const pName = String(p.name || '');
				const pIn = String(p.in || '');
				if (!pName) continue;

				if (pIn === 'header') {
					const exampleVal = extractParamExample(p) ?? '';
					mergedHeaders.set(pName.toLowerCase(), {
						key: pName,
						value: exampleVal !== undefined && exampleVal !== null ? String(exampleVal) : ''
					});
					continue;
				}

				if (pIn !== 'path' && pIn !== 'query') continue;
				const exampleVal =
					extractParamExample(p) ??
					(pIn === 'path' ? pName : '');
				mergedParams.set(pName, {
					key: pName,
					value: exampleVal !== undefined && exampleVal !== null ? String(exampleVal) : ''
				});
			}

			const reqBody = op.requestBody as Record<string, unknown> | undefined;
			const reqContent = reqBody?.content as Record<string, unknown> | undefined;
			if (reqContent && typeof reqContent === 'object' && !mergedHeaders.has('content-type')) {
				const mediaTypes = Object.keys(reqContent);
				if (mediaTypes.length > 0 && !mediaTypes.includes('application/json')) {
					mergedHeaders.set('content-type', {
						key: 'Content-Type',
						value: mediaTypes[0]
					});
				}
			}

			const name = String(op.summary || op.operationId || `${httpMethod} ${rawPath}`);
			const body = httpMethod !== 'GET' ? extractBodyExample(op) : undefined;
			const epHeaders = Array.from(mergedHeaders.values());

			if (sampleResponse === undefined) {
				sampleResponse = extractSampleResponse(op);
			}

			endpoints.push({
				id: `ep_${uid()}`,
				method: httpMethod,
				path: rawPath,
				name,
				params: Array.from(mergedParams.values()),
				...(epHeaders.length ? { headers: epHeaders } : {}),
				...(body ? { body } : {})
			});
		}
	}

	if (endpoints.length === 0) {
		throw new Error('No GET/POST/PUT/PATCH/DELETE operations found in this OpenAPI document.');
	}

	const resolvedName =
		input.apiName?.trim() ||
		(info.title ? String(info.title) : '') ||
		(() => {
			try {
				return new URL(baseUrl).hostname;
			} catch {
				return 'Imported OpenAPI';
			}
		})();

	const baseSlug = slugify(resolvedName);
	let slug = baseSlug;
	let suffix = 2;
	while (workspace.apis.some((a) => a.slug === slug)) {
		slug = `${baseSlug}-${suffix++}`;
	}

	const apiHeaders = Array.from(apiHeadersMap.values());

	const apiDef: ApiDefinition = {
		id: `oapi_${uid()}`,
		slug,
		name: resolvedName,
		protocol: 'rest',
		base: baseUrl,
		...(apiHeaders.length ? { headers: apiHeaders } : {}),
		...(auth.length ? { auth } : {}),
		fields,
		sample: sampleResponse ?? { ok: true, service: resolvedName },
		endpoints
	};

	const starterCred: CredentialDefinition = {
		id: `c_${uid()}`,
		api: apiDef.id,
		name: sshConn ? `Default (via ${sshConn.name})` : 'Default',
		source: 'manual',
		via: sshConn?.id || '',
		values: defaultValues,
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
