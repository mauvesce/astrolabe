import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { loadWorkspace } from '$lib/server/workspace/fs-store';
import { explainQuery } from '$lib/server/db/explain-analyzer';
import {
	beginTxSession,
	cancelActiveQuery,
	commitTxSession,
	executeGeneralQuery,
	rollbackTxSession
} from '$lib/server/db/query-runner';
import { invalidateConnectionSchemaCache } from '$lib/server/db/schema-cache';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
		if (!body || typeof body !== 'object') {
			return json({ ok: false, error: i18n.api_err_invalid_json() }, { status: 400 });
		}

		const action = typeof body.action === 'string' && body.action.trim() ? body.action.trim() : 'execute';
		const workspace = await loadWorkspace();

		if (action === 'begin') {
			const connectionId = String(body.connectionId || '').trim();
			const database = typeof body.database === 'string' ? body.database.trim() : undefined;
			if (!connectionId) {
				return json({ ok: false, error: i18n.api_err_query_begin_conn_req() }, { status: 400 });
			}
			const result = await beginTxSession(workspace, connectionId, database || undefined);
			return json({ ok: true, ...result });
		}

		if (action === 'commit') {
			const txSessionId = String(body.txSessionId || '').trim();
			if (!txSessionId) {
				return json({ ok: false, error: i18n.api_err_query_commit_tx_req() }, { status: 400 });
			}
			const result = await commitTxSession(txSessionId);
			return json({ ok: true, ...result });
		}

		if (action === 'rollback') {
			const txSessionId = String(body.txSessionId || '').trim();
			if (!txSessionId) {
				return json({ ok: false, error: i18n.api_err_query_rollback_tx_req() }, { status: 400 });
			}
			const result = await rollbackTxSession(txSessionId);
			return json({ ok: true, ...result });
		}

		if (action === 'cancel') {
			const queryId = String(body.queryId || '').trim();
			if (!queryId) {
				return json({ ok: false, error: i18n.api_err_query_cancel_id_req() }, { status: 400 });
			}
			const result = await cancelActiveQuery(workspace, queryId);
			return json({ ok: true, ...result });
		}

		if (action === 'explain') {
			const connectionId = String(body.connectionId || '').trim();
			const database = typeof body.database === 'string' ? body.database.trim() : undefined;
			const sql = typeof body.sql === 'string' ? body.sql : '';
			if (!connectionId) {
				return json({ ok: false, error: i18n.api_err_db_conn_id_req() }, { status: 400 });
			}
			if (!sql.trim()) {
				return json({ ok: false, error: i18n.api_err_query_sql_empty() }, { status: 400 });
			}

			const rawTimeout = Number(body.timeoutMs);
			const timeoutMs =
				Number.isFinite(rawTimeout) && rawTimeout > 0
					? Math.max(1000, Math.min(300000, Math.floor(rawTimeout)))
					: 30000;

			const params =
				body.params && typeof body.params === 'object' && !Array.isArray(body.params)
					? (body.params as Record<string, unknown>)
					: undefined;

			const explain = await explainQuery(workspace, {
				connectionId,
				database: database || undefined,
				sql,
				params,
				timeoutMs
			});

			return json({ ok: true, explain });
		}

		if (action === 'count') {
			const connectionId = String(body.connectionId || '').trim();
			const database = typeof body.database === 'string' ? body.database.trim() : undefined;
			const rawSql = typeof body.sql === 'string' ? body.sql.trim() : '';
			if (!connectionId) {
				return json({ ok: false, error: i18n.api_err_db_conn_id_req() }, { status: 400 });
			}
			if (!rawSql) {
				return json({ ok: false, error: i18n.api_err_query_sql_empty() }, { status: 400 });
			}

			const cleanSql = rawSql.replace(/;\s*$/, '').trim();
			const countSql = `SELECT COUNT(*) AS __astrolabe_total FROM (${cleanSql}) AS __astrolabe_count_sub`;

			const rawPageSize = Number(body.pageSize);
			const pageSize =
				Number.isFinite(rawPageSize) && rawPageSize > 0 ? Math.floor(rawPageSize) : 50;

			const rawTimeout = Number(body.timeoutMs);
			const timeoutMs =
				Number.isFinite(rawTimeout) && rawTimeout > 0
					? Math.max(1000, Math.min(300000, Math.floor(rawTimeout)))
					: 30000;

			const params =
				body.params && typeof body.params === 'object' && !Array.isArray(body.params)
					? (body.params as Record<string, unknown>)
					: undefined;

			const res = await executeGeneralQuery(workspace, {
				connectionId,
				database: database || undefined,
				sql: countSql,
				params,
				txSessionId: typeof body.txSessionId === 'string' && body.txSessionId ? body.txSessionId : null,
				autoBeginTx: false,
				timeoutMs
			});

			const firstRow = res.rows[0] as Record<string, unknown> | undefined;
			const rawCount = firstRow ? firstRow.__astrolabe_total ?? Object.values(firstRow).find((v) => v !== firstRow.__rowKey) : 0;
			const totalRows = Math.max(0, Number(rawCount) || 0);
			const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));

			return json({
				ok: true,
				totalRows,
				totalPages,
				durationMs: res.durationMs
			});
		}

		if (action === 'execute') {
			const connectionId = String(body.connectionId || '').trim();
			const database = typeof body.database === 'string' ? body.database.trim() : undefined;
			const sql = typeof body.sql === 'string' ? body.sql : '';
			if (!connectionId) {
				return json({ ok: false, error: i18n.api_err_db_conn_id_req() }, { status: 400 });
			}
			if (!sql.trim()) {
				return json({ ok: false, error: i18n.api_err_query_sql_empty() }, { status: 400 });
			}

			const rawTimeout = Number(body.timeoutMs);
			const timeoutMs =
				Number.isFinite(rawTimeout) && rawTimeout > 0
					? Math.max(1000, Math.min(300000, Math.floor(rawTimeout)))
					: 30000;

			const params =
				body.params && typeof body.params === 'object' && !Array.isArray(body.params)
					? (body.params as Record<string, unknown>)
					: undefined;

			const res = await executeGeneralQuery(workspace, {
				connectionId,
				database: database || undefined,
				sql,
				params,
				txSessionId: typeof body.txSessionId === 'string' && body.txSessionId ? body.txSessionId : null,
				autoBeginTx: Boolean(body.autoBeginTx),
				timeoutMs,
				queryId: typeof body.queryId === 'string' && body.queryId ? body.queryId : undefined
			});

			if (res.ddlExecuted) {
				await invalidateConnectionSchemaCache(
					connectionId,
					database || undefined,
					workspace.settings.dataDir
				).catch(() => {});
			}

			return json({ ok: true, ...res });
		}

		return json(
			{ ok: false, error: i18n.api_err_query_unknown_action({ action }) },
			{ status: 400 }
		);
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Database query execution failed.';
		return json({ ok: false, error: message }, { status: 400 });
	}
};
