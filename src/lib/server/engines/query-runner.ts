import * as i18n from '$lib/paraglide/messages';
import type {
	ApiDefinition,
	CredentialDefinition,
	QueryDefinition,
	WorkspaceData
} from '$lib/types/workspace';
import { withDbConnection } from '../drivers/db-session';
import {
	clearCredentialCache,
	loadWorkspace,
	readCredentialCacheForParams,
	saveApiCredentials,
	saveQuery,
	writeCredentialCache
} from '../workspace/fs-store';

export interface QueryCredentialResult {
	credentialId: string;
	values: Record<string, string>;
	cachedAt: string;
	availableTags?: string[];
	selectedTag?: string;
	taggedValues?: Record<string, Record<string, string>>;
}

export interface ResolvedQueryRows {
	values: Record<string, string>;
	availableTags: string[];
	selectedTag?: string;
	taggedValues?: Record<string, Record<string, string>>;
}

function nowLabel(): string {
	return (
		'Today ' +
		new Date().toLocaleTimeString('en-US', {
			hour: '2-digit',
			minute: '2-digit',
			hour12: false
		})
	);
}

function mapSingleRowToFields(
	row: Record<string, unknown>,
	api: ApiDefinition | null,
	fieldMap: Record<string, string> = {},
	excludeTagColumn = false
): Record<string, string> {
	const mapped: Record<string, string> = {};
	if (api && api.fields.length > 0) {
		for (const field of api.fields) {
			const sourceCol = fieldMap[field.key] || field.key;
			if (Object.prototype.hasOwnProperty.call(row, sourceCol) && row[sourceCol] != null) {
				mapped[field.key] = String(row[sourceCol]);
			}
		}
	} else {
		for (const [k, v] of Object.entries(row)) {
			if (excludeTagColumn && k.toLowerCase() === 'tag') continue;
			if (v != null) mapped[k] = String(v);
		}
	}
	return mapped;
}

/**
 * Resolves SQL query rows into credential key/value pairs:
 * - `shape: 'kv'`: multiple rows with `(slug, value)` pairs mapped 1:1 to API fields
 * - `shape: 'row'`: 1 row's columns mapped via `fieldMap`; if multiple rows are returned,
 *   requires a `tag` column on all rows so each tag can be loaded and selected individually.
 */
export function resolveQueryRows(
	rows: Record<string, unknown>[],
	shape: QueryDefinition['shape'],
	api: ApiDefinition | null,
	fieldMap: Record<string, string> = {},
	requestedTag?: string,
	queryName = 'Query'
): ResolvedQueryRows {
	if (shape === 'kv') {
		const slugMap = new Map<string, string>();
		for (const row of rows) {
			const entries = Object.entries(row);
			const slugEntry = entries.find(([k]) => k.toLowerCase() === 'slug') ?? entries[0];
			const valEntry = entries.find(([k]) => k.toLowerCase() === 'value') ?? entries[1];
			if (slugEntry && slugEntry[1] != null) {
				slugMap.set(String(slugEntry[1]), valEntry?.[1] != null ? String(valEntry[1]) : '');
			}
		}

		const mapped: Record<string, string> = {};
		if (api && api.fields.length > 0) {
			for (const field of api.fields) {
				const sourceSlug = fieldMap[field.key] || field.key;
				if (slugMap.has(sourceSlug)) {
					mapped[field.key] = slugMap.get(sourceSlug)!;
				}
			}
		} else {
			for (const [k, v] of slugMap.entries()) {
				mapped[k] = v;
			}
		}
		return { values: mapped, availableTags: [] };
	}

	if (rows.length === 0) {
		return { values: {}, availableTags: [] };
	}

	const getTagKey = (row: Record<string, unknown>) =>
		Object.keys(row).find((k) => k.toLowerCase() === 'tag');

	if (rows.length === 1) {
		const single = rows[0];
		const tagKey = getTagKey(single);
		const tagVal = tagKey && single[tagKey] != null ? String(single[tagKey]).trim() : '';
		const mapped = mapSingleRowToFields(single, api, fieldMap, Boolean(tagVal));
		if (tagVal) {
			return {
				values: mapped,
				availableTags: [tagVal],
				selectedTag: tagVal,
				taggedValues: { [tagVal]: mapped }
			};
		}
		return { values: mapped, availableTags: [] };
	}

	// Multiple rows returned for "One row, columns" shape -> require `tag` column on every row
	const taggedValues: Record<string, Record<string, string>> = {};
	for (const row of rows) {
		const tagKey = getTagKey(row);
		const rawTag = tagKey ? row[tagKey] : undefined;
		const tagVal = rawTag != null ? String(rawTag).trim() : '';
		if (!tagVal) {
			throw new Error(
				`Query "${queryName}" uses "One row, columns" and returned ${rows.length} rows without a "tag" field. Rewrite the SQL query to return 1 row, or include a "tag" column so multiple credential sets can be loaded and selected by tag.`
			);
		}
		taggedValues[tagVal] = mapSingleRowToFields(row, api, fieldMap, true);
	}

	const availableTags = Object.keys(taggedValues);
	const selectedTag =
		requestedTag && Object.prototype.hasOwnProperty.call(taggedValues, requestedTag)
			? requestedTag
			: availableTags[0];

	return {
		values: taggedValues[selectedTag] ?? {},
		availableTags,
		selectedTag,
		taggedValues
	};
}

/**
 * Backward-compatible helper mapping query rows directly to a single Record<string, string>.
 */
export function mapQueryRowsToFields(
	rows: Record<string, unknown>[],
	shape: QueryDefinition['shape'],
	api: ApiDefinition | null,
	fieldMap: Record<string, string> = {}
): Record<string, string> {
	return resolveQueryRows(rows, shape, api, fieldMap).values;
}

export async function executeCredentialQuery(
	workspace: WorkspaceData,
	query: QueryDefinition,
	paramValues: Record<string, string>,
	api: ApiDefinition | null,
	fieldMap: Record<string, string> = {},
	requestedTag?: string
): Promise<ResolvedQueryRows> {
	const sqlParams: Record<string, unknown> = {};
	for (const p of query.params) {
		sqlParams[p] = paramValues[p] ?? query.cache[p] ?? null;
	}
	for (const [k, v] of Object.entries(paramValues)) {
		sqlParams[k] = v;
	}

	const result = await withDbConnection(workspace, query.connectionId, async ({ driver, handle }) => {
		return driver.query<Record<string, unknown>>(handle, query.sql, sqlParams);
	});

	return resolveQueryRows(result.rows, query.shape, api, fieldMap, requestedTag, query.name);
}

/**
 * Preview / run an ad-hoc query (for "Run a query...") and return mapped values + discovered tags.
 */
export async function previewCredentialQuery(
	queryId: string,
	apiId: string,
	paramValues: Record<string, string> = {},
	requestedTag?: string
): Promise<ResolvedQueryRows> {
	const workspace = await loadWorkspace();
	const query = workspace.queries.find((q) => q.id === queryId);
	if (!query) {
		throw new Error(i18n.srv_fs_query_not_found({ id: queryId }));
	}
	const api = workspace.apis.find((a) => a.id === apiId) ?? null;
	const mergedParams = { ...query.cache, ...paramValues };
	if (Object.keys(paramValues).length > 0) {
		query.cache = mergedParams;
		await saveQuery(query, workspace.settings.dataDir);
	}
	return executeCredentialQuery(workspace, query, mergedParams, api, {}, requestedTag);
}

/**
 * Resolves runtime credential values for a request or scenario step:
 * - `'q'` with `adhocQueryId`: executes one-off parameterized SQL query live (supports multi-row tag selection)
 * - `source: 'manual'`: returns stored values
 * - `source: 'query'`: returns parameter-keyed cached values (and selected tag) when matching, otherwise executes SQL live & caches
 */
export async function resolveCredentialValues(
	workspace: WorkspaceData,
	api: ApiDefinition,
	credential: CredentialDefinition | null,
	options?: {
		adhocQueryId?: string;
		adhocQueryParams?: Record<string, string>;
		adhocQueryTag?: string;
		credentialTag?: string;
	}
): Promise<Record<string, string>> {
	if (options?.adhocQueryId) {
		const query = workspace.queries.find((q) => q.id === options.adhocQueryId);
		if (!query) {
			throw new Error(i18n.srv_fs_query_not_found({ id: options.adhocQueryId }));
		}
		const mergedParams = { ...query.cache, ...(options.adhocQueryParams ?? {}) };
		if (options.adhocQueryParams && Object.keys(options.adhocQueryParams).length > 0) {
			query.cache = mergedParams;
			await saveQuery(query, workspace.settings.dataDir);
		}
		const resolved = await executeCredentialQuery(
			workspace,
			query,
			mergedParams,
			api,
			{},
			options.adhocQueryTag
		);
		return resolved.values;
	}

	if (!credential) {
		return {};
	}

	if (credential.source === 'manual') {
		return { ...credential.values };
	}

	const { queryId, params, map } = credential.queryConfig;
	const desiredTag = options?.credentialTag || credential.queryConfig.tag;

	const cachedEntry = await readCredentialCacheForParams(
		credential.id,
		queryId,
		params,
		workspace.settings.dataDir
	);
	if (cachedEntry) {
		if (desiredTag && cachedEntry.taggedValues?.[desiredTag]) {
			return { ...cachedEntry.taggedValues[desiredTag] };
		}
		if (!desiredTag || cachedEntry.selectedTag === desiredTag) {
			return { ...cachedEntry.values };
		}
	}

	if (credential.queryConfig.cachedValues) {
		if (desiredTag && credential.queryConfig.taggedValues?.[desiredTag]) {
			return { ...credential.queryConfig.taggedValues[desiredTag] };
		}
		if (!desiredTag || credential.queryConfig.tag === desiredTag) {
			return { ...credential.queryConfig.cachedValues };
		}
	}

	const query = workspace.queries.find((q) => q.id === queryId);
	if (!query) {
		throw new Error(i18n.srv_eq_cred_missing_query({ cred: credential.name, query: queryId }));
	}

	const resolved = await executeCredentialQuery(workspace, query, params, api, map, desiredTag);
	const cachedAt = nowLabel();
	credential.queryConfig.cachedValues = resolved.values;
	credential.queryConfig.cachedAt = cachedAt;
	credential.queryConfig.availableTags = resolved.availableTags;
	credential.queryConfig.tag = resolved.selectedTag;
	credential.queryConfig.taggedValues = resolved.taggedValues;

	const apiCreds = workspace.credentials.filter((c) => c.api === api.id);
	await saveApiCredentials(api.slug, apiCreds, workspace.settings.dataDir);
	await writeCredentialCache(
		credential.id,
		resolved.values,
		cachedAt,
		workspace.settings.dataDir,
		{
			queryId,
			params,
			availableTags: resolved.availableTags,
			selectedTag: resolved.selectedTag,
			taggedValues: resolved.taggedValues
		}
	);

	return resolved.values;
}

export async function refreshCredentialFromQuery(
	credentialId: string,
	overrideParams?: Record<string, string>,
	requestedTag?: string
): Promise<QueryCredentialResult> {
	const workspace = await loadWorkspace();
	const cred = workspace.credentials.find((c) => c.id === credentialId);
	if (!cred) {
		throw new Error(i18n.srv_fs_cred_not_found({ id: credentialId }));
	}

	const api = workspace.apis.find((a) => a.id === cred.api);
	if (!api) {
		throw new Error(i18n.srv_eq_cred_api_not_found({ api: cred.api }));
	}

	const query = workspace.queries.find((q) => q.id === cred.queryConfig.queryId);
	if (!query) {
		throw new Error(i18n.srv_eq_cred_query_not_found({ query: cred.queryConfig.queryId }));
	}

	const effectiveParams = { ...cred.queryConfig.params, ...(overrideParams ?? {}) };
	const desiredTag = requestedTag ?? cred.queryConfig.tag;
	const resolved = await executeCredentialQuery(
		workspace,
		query,
		effectiveParams,
		api,
		cred.queryConfig.map,
		desiredTag
	);

	const cachedAt = nowLabel();
	cred.queryConfig.params = effectiveParams;
	cred.queryConfig.cachedValues = resolved.values;
	cred.queryConfig.cachedAt = cachedAt;
	cred.queryConfig.availableTags = resolved.availableTags;
	cred.queryConfig.tag = resolved.selectedTag;
	cred.queryConfig.taggedValues = resolved.taggedValues;

	const apiCreds = workspace.credentials.filter((c) => c.api === api.id);
	await saveApiCredentials(api.slug, apiCreds, workspace.settings.dataDir);
	await writeCredentialCache(
		cred.id,
		resolved.values,
		cachedAt,
		workspace.settings.dataDir,
		{
			queryId: query.id,
			params: effectiveParams,
			availableTags: resolved.availableTags,
			selectedTag: resolved.selectedTag,
			taggedValues: resolved.taggedValues
		}
	);

	return {
		credentialId: cred.id,
		values: resolved.values,
		cachedAt,
		availableTags: resolved.availableTags,
		selectedTag: resolved.selectedTag,
		taggedValues: resolved.taggedValues
	};
}

export async function invalidateCredentialCache(credentialId: string): Promise<void> {
	const workspace = await loadWorkspace();
	const cred = workspace.credentials.find((c) => c.id === credentialId);
	if (!cred) {
		throw new Error(i18n.srv_fs_cred_not_found({ id: credentialId }));
	}

	const api = workspace.apis.find((a) => a.id === cred.api);
	cred.queryConfig.cachedValues = null;
	cred.queryConfig.cachedAt = null;
	cred.queryConfig.availableTags = undefined;
	cred.queryConfig.taggedValues = undefined;

	if (api) {
		const apiCreds = workspace.credentials.filter((c) => c.api === api.id);
		await saveApiCredentials(api.slug, apiCreds, workspace.settings.dataDir);
	}
	await clearCredentialCache(cred.id, workspace.settings.dataDir);
}
