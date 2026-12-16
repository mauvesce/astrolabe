import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loadWorkspace } from '$lib/server/workspace/fs-store';
import { updateDbExplorerWorkspaceTabs } from '$lib/server/workspace/state-store';
import {
	bootstrapExplorer,
	countExplorerData,
	fetchExplorerTableDetail,
	introspectExplorerSqlCatalog,
	listExplorerDatabaseObjects,
	listExplorerDatabases,
	mutateExplorerRows,
	queryExplorerData,
	type ExplorerRowUpdate
} from '$lib/server/db/explorer-engine';
import {
	deleteCopyScript,
	deleteCustomFrom,
	deleteSavedQuery,
	duplicateSavedQuery,
	saveCopyScript,
	saveCustomFrom,
	saveVisibleDatabases,
	upsertSavedQuery
} from '$lib/server/db/explorer-store';
import {
	invalidateConnectionSchemaCache,
	listCachedCatalogObjects
} from '$lib/server/db/schema-cache';
import { generateAlterTableDdl, generateTableDdl } from '$lib/utils/db-explorer-engine';
import type {
	DbExplorerCustomFrom,
	DbExplorerSavedQuery,
	DbExplorerTable,
	PersistedDbExplorerTabsState
} from '$lib/types/db-explorer';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
		if (!body || typeof body !== 'object') {
			return json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
		}

		const action = String(body.action || '').trim();
		const workspace = await loadWorkspace();
		const dataDir = workspace.settings.dataDir;

		if (action === 'bootstrap') {
			const data = await bootstrapExplorer(workspace);
			return json({ ok: true, data });
		}

		if (action === 'cached_catalog') {
			const dbConnIds = workspace.connections
				.filter((c) => c.type === 'db')
				.map((c) => c.id);
			const cachedCatalog = await listCachedCatalogObjects(dbConnIds, dataDir);
			return json({ ok: true, cachedCatalog });
		}

		if (action === 'databases') {
			const connectionId = String(body.connectionId || '').trim();
			if (!connectionId) {
				return json({ ok: false, error: 'connectionId is required.' }, { status: 400 });
			}
			const payload = await listExplorerDatabases(workspace, connectionId, Boolean(body.refresh));
			return json({ ok: true, ...payload });
		}

		if (action === 'objects') {
			const connectionId = String(body.connectionId || '').trim();
			const database = String(body.database || '').trim();
			if (!connectionId || !database) {
				return json({ ok: false, error: 'connectionId and database are required.' }, { status: 400 });
			}
			const payload = await listExplorerDatabaseObjects(
				workspace,
				connectionId,
				database,
				Boolean(body.refresh)
			);
			return json({ ok: true, ...payload });
		}

		if (action === 'table_schema') {
			const connectionId = String(body.connectionId || '').trim();
			const database = String(body.database || '').trim();
			const tableName = String(body.tableName || '').trim();
			if (!connectionId || !database || !tableName) {
				return json(
					{ ok: false, error: 'connectionId, database, and tableName are required.' },
					{ status: 400 }
				);
			}
			const table = await fetchExplorerTableDetail(
				workspace,
				connectionId,
				database,
				tableName,
				Boolean(body.refresh)
			);
			return json({ ok: true, table });
		}

		if (action === 'introspect_catalog') {
			const connectionId = String(body.connectionId || '').trim();
			const database = String(body.database || '').trim();
			if (!connectionId || !database) {
				return json(
					{ ok: false, error: 'connectionId and database are required.' },
					{ status: 400 }
				);
			}
			const catalog = await introspectExplorerSqlCatalog(
				workspace,
				connectionId,
				database,
				Boolean(body.refresh)
			);
			return json({ ok: true, catalog });
		}

		if (action === 'query_data') {
			const connectionId = String(body.connectionId || '').trim();
			const database = String(body.database || '').trim();
			const kind = body.kind === 'view' || body.kind === 'custom_from' ? body.kind : 'table';
			const objectName = String(body.objectName || '').trim();
			if (!connectionId || !database || !objectName) {
				return json(
					{ ok: false, error: 'connectionId, database, and objectName are required.' },
					{ status: 400 }
				);
			}
			const result = await queryExplorerData(workspace, {
				connectionId,
				database,
				kind,
				objectName,
				customFromSql: typeof body.customFromSql === 'string' ? body.customFromSql : undefined,
				whereClause: typeof body.whereClause === 'string' ? body.whereClause : undefined,
				groupByClause: typeof body.groupByClause === 'string' ? body.groupByClause : undefined,
				orderByClause: typeof body.orderByClause === 'string' ? body.orderByClause : undefined,
				page: Number(body.page || 1),
				pageSize: Number(body.pageSize || 25),
				txSessionId: typeof body.txSessionId === 'string' && body.txSessionId ? body.txSessionId : null,
				queryId: typeof body.queryId === 'string' && body.queryId ? body.queryId : undefined
			});
			return json({ ok: true, result });
		}

		if (action === 'count_data') {
			const connectionId = String(body.connectionId || '').trim();
			const database = String(body.database || '').trim();
			const kind = body.kind === 'view' || body.kind === 'custom_from' ? body.kind : 'table';
			const objectName = String(body.objectName || '').trim();
			if (!connectionId || !database || !objectName) {
				return json(
					{ ok: false, error: 'connectionId, database, and objectName are required.' },
					{ status: 400 }
				);
			}
			const countResult = await countExplorerData(workspace, {
				connectionId,
				database,
				kind,
				objectName,
				customFromSql: typeof body.customFromSql === 'string' ? body.customFromSql : undefined,
				whereClause: typeof body.whereClause === 'string' ? body.whereClause : undefined,
				groupByClause: typeof body.groupByClause === 'string' ? body.groupByClause : undefined,
				page: Number(body.page || 1),
				pageSize: Number(body.pageSize || 25),
				txSessionId: typeof body.txSessionId === 'string' && body.txSessionId ? body.txSessionId : null,
				queryId: typeof body.queryId === 'string' && body.queryId ? body.queryId : undefined
			});
			return json({ ok: true, ...countResult });
		}

		if (action === 'mutate_rows') {
			const connectionId = String(body.connectionId || '').trim();
			const database = String(body.database || '').trim();
			const tableName = String(body.tableName || '').trim();
			if (!connectionId || !database || !tableName) {
				return json(
					{ ok: false, error: 'connectionId, database, and tableName are required.' },
					{ status: 400 }
				);
			}
			const updates = Array.isArray(body.updates) ? (body.updates as ExplorerRowUpdate[]) : [];
			const inserts = Array.isArray(body.inserts) ? (body.inserts as Record<string, unknown>[]) : [];
			const deletes = Array.isArray(body.deletes) ? (body.deletes as Record<string, unknown>[]) : [];

			const res = await mutateExplorerRows(workspace, {
				connectionId,
				database,
				tableName,
				txSessionId: typeof body.txSessionId === 'string' && body.txSessionId ? body.txSessionId : null,
				autoBeginTx: Boolean(body.autoBeginTx),
				updates,
				inserts,
				deletes
			});
			return json({ ok: true, ...res });
		}

		if (action === 'save_custom_from') {
			const item = body.item as Partial<DbExplorerCustomFrom> | undefined;
			if (!item || !item.name?.trim() || !item.connectionId?.trim() || !item.database?.trim()) {
				return json(
					{ ok: false, error: 'Custom From requires name, connectionId, and database.' },
					{ status: 400 }
				);
			}
			const sql = String(item.sql || '').trim();
			if (!sql || !/^(SELECT|WITH)\b/i.test(sql)) {
				return json(
					{ ok: false, error: 'Custom From SQL must be a valid SELECT or WITH query.' },
					{ status: 400 }
				);
			}
			const saved = await saveCustomFrom(
				{
					id: item.id?.trim() || `cf_${Date.now()}`,
					name: item.name.trim(),
					description: item.description?.trim() || '',
					connectionId: item.connectionId.trim(),
					database: item.database.trim(),
					baseTable: typeof item.baseTable === 'string' ? item.baseTable.trim() : '',
					sql,
					filePath: item.filePath || '',
					updatedAt: new Date().toISOString()
				},
				dataDir
			);
			return json({ ok: true, item: saved });
		}

		if (action === 'delete_custom_from') {
			const id = String(body.id || '').trim();
			if (!id) {
				return json({ ok: false, error: 'Custom From id is required.' }, { status: 400 });
			}
			await deleteCustomFrom(id, dataDir);
			return json({ ok: true });
		}

		if (action === 'save_query') {
			const item = body.item as Partial<DbExplorerSavedQuery> | undefined;
			if (!item || !item.name?.trim() || !item.connectionId?.trim()) {
				return json(
					{ ok: false, error: 'Saved query requires name and connectionId.' },
					{ status: 400 }
				);
			}
			const saved = await upsertSavedQuery(
				{
					id: item.id?.trim() || `sq_${Date.now()}`,
					...(item.workspaceId ? { workspaceId: item.workspaceId.trim() } : {}),
					name: item.name.trim(),
					connectionId: item.connectionId.trim(),
					database: String(item.database || '').trim(),
					sql: String(item.sql || ''),
					...(Array.isArray(item.params) ? { params: item.params } : {}),
					...(Array.isArray(item.columnWidths) ? { columnWidths: item.columnWidths } : {}),
					...(item.sheetField !== undefined ? { sheetField: item.sheetField } : {}),
					...(item.sheetName !== undefined ? { sheetName: item.sheetName } : {}),
					...(item.format ? { format: item.format } : {}),
					...(typeof item.timeoutMs === 'number' ? { timeoutMs: item.timeoutMs } : {}),
					...(typeof item.limit === 'number' ? { limit: item.limit } : {}),
					...(item.defaultFilename !== undefined ? { defaultFilename: item.defaultFilename } : {}),
					...(item.zipConfig ? { zipConfig: item.zipConfig } : {}),
					updatedAt: new Date().toISOString()
				},
				dataDir
			);
			return json({ ok: true, item: saved });
		}

		if (action === 'duplicate_query') {
			const id = String(body.id || '').trim();
			if (!id) {
				return json({ ok: false, error: 'Saved query id is required.' }, { status: 400 });
			}
			const copy = await duplicateSavedQuery(id, dataDir);
			return json({ ok: true, item: copy });
		}

		if (action === 'delete_query') {
			const id = String(body.id || '').trim();
			if (!id) {
				return json({ ok: false, error: 'Saved query id is required.' }, { status: 400 });
			}
			await deleteSavedQuery(id, dataDir);
			return json({ ok: true });
		}

		if (action === 'save_copy_script') {
			const filename = String(body.filename || '').trim();
			const content = typeof body.content === 'string' ? body.content : '';
			if (!filename) {
				return json({ ok: false, error: 'Copy script filename is required.' }, { status: 400 });
			}
			if (!filename.toLowerCase().endsWith('.mjs')) {
				return json({ ok: false, error: 'Copy script must be a .mjs file.' }, { status: 400 });
			}
			const item = await saveCopyScript(filename, content, dataDir);
			return json({ ok: true, item });
		}

		if (action === 'delete_copy_script') {
			const filename = String(body.filename || '').trim();
			if (!filename) {
				return json({ ok: false, error: 'Copy script filename is required.' }, { status: 400 });
			}
			await deleteCopyScript(filename, dataDir);
			return json({ ok: true });
		}

		if (action === 'save_visible_dbs') {
			const connectionId = String(body.connectionId || '').trim();
			const visibleDatabases = Array.isArray(body.visibleDatabases)
				? body.visibleDatabases.map(String)
				: [];
			if (!connectionId) {
				return json({ ok: false, error: 'connectionId is required.' }, { status: 400 });
			}
			await saveVisibleDatabases(connectionId, visibleDatabases, dataDir);
			return json({ ok: true });
		}

		if (action === 'save_tabs') {
			const workspaceKey = String(body.workspaceKey || '__default__').trim() || '__default__';
			const state = body.state as PersistedDbExplorerTabsState | undefined;
			if (!state || !Array.isArray(state.tabs)) {
				return json({ ok: false, error: 'Invalid tabs state payload.' }, { status: 400 });
			}
			await updateDbExplorerWorkspaceTabs(workspaceKey, state, dataDir);
			return json({ ok: true });
		}

		if (action === 'invalidate_cache') {
			const connectionId = String(body.connectionId || '').trim();
			const database = typeof body.database === 'string' ? body.database.trim() : undefined;
			if (!connectionId) {
				return json({ ok: false, error: 'connectionId is required.' }, { status: 400 });
			}
			await invalidateConnectionSchemaCache(connectionId, database || undefined, dataDir);
			return json({ ok: true });
		}

		if (action === 'preview_ddl') {
			const original = body.original as DbExplorerTable | undefined;
			const draft = body.draft as DbExplorerTable;
			const engine = (body.engine as 'postgres' | 'mysql' | 'mssql') || 'postgres';
			const database = typeof body.database === 'string' ? body.database : undefined;
			if (!original) {
				return json({
					ok: true,
					sql: generateTableDdl(draft, engine, database),
					hasDestructive: false
				});
			}
			const preview = generateAlterTableDdl(original, draft, engine, database);
			return json({ ok: true, ...preview });
		}

		return json({ ok: false, error: `Unknown explorer action: ${action}` }, { status: 400 });
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Database explorer request failed.';
		console.log(err)
		return json({ ok: false, error: message }, { status: 400 });
	}
};
