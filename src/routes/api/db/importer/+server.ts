import { Readable } from 'node:stream';
import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	executeDataImport,
	getImporterTableColumns,
	getImporterTargets,
	inspectImportSource,
	validateImportDataset,
	type ImporterFileInput
} from '$lib/server/db/importer-engine';
import {
	deleteImporterPresetFile,
	loadWorkspace,
	saveImporterPreset
} from '$lib/server/workspace/fs-store';
import type {
	ImporterColumnMapping,
	ImporterDuplicatePolicy,
	ImporterPreset,
	ImporterReadMode,
	ImporterTargetColumn,
	ImporterWriteMode
} from '$lib/types/workspace';

interface ImporterRequestBody {
	action?: string;
	connectionId?: string;
	database?: string;
	targetTable?: string;
	refresh?: boolean;
	filename?: string;
	sizeBytes?: number;
	sampleText?: string;
	filePath?: string;
	datasetId?: string;
	datasetName?: string;
	mappings?: ImporterColumnMapping[];
	targetColumns?: ImporterTargetColumn[];
	writeMode?: ImporterWriteMode;
	duplicatePolicy?: ImporterDuplicatePolicy;
	keyColumns?: string[];
	batchSize?: number;
	stopOnError?: boolean;
	readMode?: ImporterReadMode;
	parsedRowCount?: number;
	rows?: Record<string, unknown>[];
	datasetRuns?: Array<{
		datasetName: string;
		connectionId?: string;
		database?: string;
		targetTable: string;
		mappings: ImporterColumnMapping[];
		rows?: Record<string, unknown>[];
		readMode?: ImporterReadMode;
		parsedRowCount?: number;
	}>;
	preset?: ImporterPreset;
	presetId?: string;
}

async function parseRequestPayload(request: Request): Promise<{
	body: ImporterRequestBody;
	uploadedFile: File | null;
}> {
	const contentType = request.headers.get('content-type') || '';
	if (contentType.includes('multipart/form-data')) {
		const formData = await request.formData();
		const rawPayload = formData.get('payload');
		const body =
			typeof rawPayload === 'string' && rawPayload.trim()
				? (JSON.parse(rawPayload) as ImporterRequestBody)
				: {};
		const fileField = formData.get('file');
		const uploadedFile = fileField instanceof File ? fileField : null;
		return { body, uploadedFile };
	}

	const body = (await request.json()) as ImporterRequestBody;
	return { body, uploadedFile: null };
}

function buildFileInput(body: ImporterRequestBody, uploadedFile: File | null): ImporterFileInput | undefined {
	if (uploadedFile) {
		return {
			filename: uploadedFile.name || body.filename || 'upload.csv',
			sizeBytes: uploadedFile.size,
			streamFactory: () => Readable.fromWeb(uploadedFile.stream() as unknown as import('node:stream/web').ReadableStream),
			sampleText: body.sampleText
		};
	}
	if (body.filePath?.trim()) {
		return {
			filename: body.filename?.trim() || body.filePath.trim(),
			sizeBytes: body.sizeBytes,
			filePath: body.filePath.trim()
		};
	}
	if (body.filename || body.sampleText) {
		return {
			filename: body.filename?.trim() || 'upload.csv',
			sizeBytes: body.sizeBytes,
			sampleText: body.sampleText
		};
	}
	return undefined;
}

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { body, uploadedFile } = await parseRequestPayload(request);
		const workspace = await loadWorkspace();

		if (body.action === 'save-preset') {
			if (!body.preset || !body.preset.id || !body.preset.name?.trim()) {
				return json({ error: i18n.api_err_imp_preset_fields_req() }, { status: 400 });
			}
			await saveImporterPreset(body.preset, workspace.settings.dataDir);
			return json({ ok: true, preset: body.preset });
		}

		if (body.action === 'delete-preset') {
			const id = body.presetId?.trim();
			if (!id) {
				return json({ error: i18n.api_err_imp_preset_id_req() }, { status: 400 });
			}
			await deleteImporterPresetFile(id, workspace.settings.dataDir);
			return json({ ok: true });
		}

		if (body.action === 'targets') {
			const targets = await getImporterTargets(workspace, {
				connectionId: body.connectionId,
				database: body.database,
				targetTable: body.targetTable,
				refresh: Boolean(body.refresh)
			});
			return json(targets);
		}

		if (body.action === 'table-schema') {
			const table = body.targetTable?.trim();
			if (!table) {
				return json({ error: i18n.api_err_imp_target_table_req() }, { status: 400 });
			}
			const columns = await getImporterTableColumns(workspace, {
				connectionId: body.connectionId,
				database: body.database,
				targetTable: table,
				refresh: Boolean(body.refresh)
			});
			return json({ targetTable: table, columns });
		}

		if (body.action === 'inspect') {
			const fileInput = buildFileInput(body, uploadedFile);
			if (!fileInput) {
				return json({ error: i18n.api_err_imp_upload_req() }, { status: 400 });
			}
			const response = await inspectImportSource(workspace, fileInput, {
				connectionId: body.connectionId,
				database: body.database,
				targetTable: body.targetTable
			});
			return json(response);
		}

		if (body.action === 'validate') {
			const fileInput = buildFileInput(body, uploadedFile);
			const response = await validateImportDataset(workspace, {
				input: fileInput,
				rows: body.rows,
				datasetName: body.datasetName || body.datasetId || 'dataset',
				connectionId: body.connectionId,
				database: body.database,
				targetTable: body.targetTable || '',
				mappings: Array.isArray(body.mappings) ? body.mappings : [],
				targetColumns: Array.isArray(body.targetColumns) ? body.targetColumns : undefined,
				readMode: body.readMode,
				parsedRowCount: body.parsedRowCount,
				keyColumns: Array.isArray(body.keyColumns) ? body.keyColumns : undefined
			});
			return json(response);
		}

		if (body.action === 'run') {
			const fileInput = buildFileInput(body, uploadedFile);
			const runs =
				Array.isArray(body.datasetRuns) && body.datasetRuns.length > 0
					? body.datasetRuns
					: [
							{
								datasetName: body.datasetName || body.datasetId || 'dataset',
								connectionId: body.connectionId,
								database: body.database,
								targetTable: body.targetTable || '',
								mappings: Array.isArray(body.mappings) ? body.mappings : [],
								rows: body.rows,
								readMode: body.readMode,
								parsedRowCount: body.parsedRowCount
							}
						];

			const result = await executeDataImport(workspace, {
				input: fileInput,
				defaultConnectionId: body.connectionId,
				defaultDatabase: body.database,
				datasetRuns: runs,
				writeMode: body.writeMode,
				duplicatePolicy: body.duplicatePolicy,
				keyColumns: Array.isArray(body.keyColumns) ? body.keyColumns : [],
				batchSize: body.batchSize,
				stopOnError: Boolean(body.stopOnError)
			});
			return json(result);
		}

		return json({ error: i18n.api_err_imp_unknown_action() }, { status: 400 });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_imp_req_failed() },
			{ status: 500 }
		);
	}
};
