import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import type {
	DbConnection,
	ExportBundleSelection,
	ExportFormat,
	ExportQueryDefinition,
	ExportStreamEvent
} from '$lib/types/workspace';
import {
	getExportDownload,
	runLiveExport,
	runLiveExportPreview
} from '$lib/server/export/export-runner';
import { listSavedQueries, savedQueryToExportDefinition } from '$lib/server/db/explorer-store';
import {
	deleteExportQueryFile,
	duplicateExportQueryFile,
	loadWorkspace,
	saveExportQuery
} from '$lib/server/workspace/fs-store';

export const GET: RequestHandler = async ({ url }) => {
	const downloadId = url.searchParams.get('download');
	if (!downloadId) {
		return json({ error: i18n.api_err_export_dl_id_req() }, { status: 400 });
	}
	const entry = getExportDownload(downloadId);
	if (!entry) {
		return json({ error: i18n.api_err_export_expired() }, { status: 404 });
	}
	const safeName = entry.filename.replace(/["\\\r\n]/g, '_');
	return new Response(new Uint8Array(entry.buffer), {
		headers: {
			'Content-Type': entry.contentType,
			'Content-Disposition': `attachment; filename="${safeName}"`,
			'Cache-Control': 'no-store'
		}
	});
};

export const PUT: RequestHandler = async ({ request }) => {
	const exportQuery = (await request.json()) as ExportQueryDefinition;
	if (!exportQuery?.id) {
		return json({ error: i18n.api_err_export_query_id_req() }, { status: 400 });
	}
	const workspace = await loadWorkspace();
	await saveExportQuery(exportQuery, workspace.settings.dataDir);
	return json({ ok: true, exportQuery });
};

export const DELETE: RequestHandler = async ({ request }) => {
	const { id } = (await request.json()) as { id?: string };
	if (!id) {
		return json({ error: i18n.api_err_export_query_id_req() }, { status: 400 });
	}
	const workspace = await loadWorkspace();
	await deleteExportQueryFile(id, workspace.settings.dataDir);
	return json({ ok: true });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as {
		action?: 'preview' | 'export' | 'duplicate';
		stream?: boolean;
		queryId?: string;
		exportQuery?: ExportQueryDefinition;
		queries?: ExportQueryDefinition[];
		bundle?: ExportBundleSelection[];
		paramValues?: Record<string, string>;
		paramValuesByQuery?: Record<string, Record<string, string>>;
		connectionId?: string;
		format?: ExportFormat;
		timeoutMs?: number;
		limit?: number;
		filename?: string;
		paginate?: boolean;
		page?: number;
		pageSize?: number;
	};

	const workspace = await loadWorkspace();
	const dbConnections = workspace.connections.filter(
		(c): c is DbConnection => c.type === 'db'
	);

	if (body.action === 'duplicate') {
		if (!body.queryId) {
			return json({ error: i18n.api_err_query_id_req() }, { status: 400 });
		}
		const copy = await duplicateExportQueryFile(body.queryId, workspace.settings.dataDir);
		return json({ ok: true, exportQuery: copy });
	}

	if (body.action === 'preview') {
		const query =
			body.exportQuery ??
			workspace.exportQueries.find((q) => q.id === body.queryId);
		if (!query) {
			return json({ error: i18n.api_err_export_query_not_found() }, { status: 404 });
		}
		const connId = body.connectionId ?? query.connectionId;
		const conn = dbConnections.find((c) => c.id === connId);
		const { preview, cachedPreview } = await runLiveExportPreview(
			workspace,
			query,
			conn,
			body.paramValues ?? {},
			{
				paginate: body.paginate ?? true,
				page: body.page ?? 1,
				pageSize: body.pageSize ?? 10
			}
		);
		return json({ ...preview, ...(cachedPreview ? { cachedPreview } : {}) });
	}

	if (body.action === 'export') {
		const queries =
			Array.isArray(body.queries) && body.queries.length > 0
				? body.queries
				: (await listSavedQueries(workspace.settings.dataDir)).map(savedQueryToExportDefinition);
		const bundle = body.bundle ?? [];
		const exportPayload = {
			queries,
			bundle,
			paramValuesByQuery: body.paramValuesByQuery ?? {},
			format: body.format ?? 'xlsx',
			timeoutMs: body.timeoutMs ?? 30000,
			limit: body.limit ?? 10000,
			filename: body.filename || 'sql_export',
			connectionOverrideId: body.connectionId
		};

		if (body.stream) {
			const encoder = new TextEncoder();
			const stream = new ReadableStream<Uint8Array>({
				async start(controller) {
					const emit = (ev: ExportStreamEvent) => {
						controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
					};
					try {
						await runLiveExport(workspace, exportPayload, emit);
					} catch (err) {
						emit({
							type: 'error',
							error: err instanceof Error ? err.message : i18n.api_err_export_failed()
						});
					} finally {
						controller.close();
					}
				}
			});

			return new Response(stream, {
				headers: {
					'Content-Type': 'application/x-ndjson; charset=utf-8',
					'Cache-Control': 'no-cache'
				}
			});
		}

		try {
			const result = await runLiveExport(workspace, exportPayload);
			return json(result);
		} catch (err) {
			return json(
				{ error: err instanceof Error ? err.message : i18n.api_err_export_failed() },
				{ status: 400 }
			);
		}
	}

	return json({ error: i18n.api_err_unsupported_action() }, { status: 400 });
};
