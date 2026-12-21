import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import {
	applySchemaMigration,
	compareMigrationSchemas,
	generateMigrationScript,
	listMigrationDatabases,
	listMigrationTables,
	previewMigrationData,
	runDataMigration
} from '$lib/server/db/migration-engine';
import { loadWorkspace } from '$lib/server/workspace/fs-store';
import type { DbDataMigrationMode } from '$lib/types/workspace';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			action?: string;
			connectionId?: string;
			database?: string;
			refresh?: boolean;
			sourceConnectionId?: string;
			sourceDatabase?: string;
			sourceTable?: string;
			targetConnectionId?: string;
			targetDatabase?: string;
			targetTable?: string;
			selectedDiffIds?: string[];
			selectedColumns?: string[];
			whereClause?: string;
			mode?: DbDataMigrationMode;
			keyColumns?: string[];
			updateColumns?: string[];
			batchSize?: number;
			truncateTargetBeforeInsert?: boolean;
		};

		const workspace = await loadWorkspace();

		switch (body.action) {
			case 'databases': {
				const databases = await listMigrationDatabases(
					workspace,
					body.connectionId,
					Boolean(body.refresh)
				);
				return json({ databases });
			}

			case 'tables': {
				const tables = await listMigrationTables(
					workspace,
					body.connectionId,
					body.database,
					Boolean(body.refresh)
				);
				return json({ tables });
			}

			case 'compare': {
				const result = await compareMigrationSchemas(workspace, {
					sourceConnectionId: body.sourceConnectionId,
					sourceDatabase: body.sourceDatabase,
					sourceTable: body.sourceTable,
					targetConnectionId: body.targetConnectionId,
					targetDatabase: body.targetDatabase,
					targetTable: body.targetTable,
					refresh: Boolean(body.refresh)
				});
				return json(result);
			}

			case 'script': {
				const sqlScript = await generateMigrationScript(workspace, {
					sourceConnectionId: body.sourceConnectionId,
					sourceDatabase: body.sourceDatabase,
					sourceTable: body.sourceTable,
					targetConnectionId: body.targetConnectionId,
					targetDatabase: body.targetDatabase,
					targetTable: body.targetTable,
					selectedDiffIds: body.selectedDiffIds
				});
				return json({ sqlScript });
			}

			case 'apply-schema': {
				const selectedDiffIds = Array.isArray(body.selectedDiffIds) ? body.selectedDiffIds : [];
				if (selectedDiffIds.length === 0) {
					return json({ error: i18n.api_err_mig_select_schema_change() }, { status: 400 });
				}
				const result = await applySchemaMigration(workspace, {
					sourceConnectionId: body.sourceConnectionId,
					sourceDatabase: body.sourceDatabase,
					sourceTable: body.sourceTable,
					targetConnectionId: body.targetConnectionId,
					targetDatabase: body.targetDatabase,
					targetTable: body.targetTable,
					selectedDiffIds
				});
				return json(result);
			}

			case 'preview-data': {
				const preview = await previewMigrationData(workspace, {
					sourceConnectionId: body.sourceConnectionId,
					sourceDatabase: body.sourceDatabase,
					sourceTable: body.sourceTable,
					selectedColumns: Array.isArray(body.selectedColumns) ? body.selectedColumns : [],
					whereClause: body.whereClause || ''
				});
				return json(preview);
			}

			case 'run-data': {
				const cols = Array.isArray(body.selectedColumns) ? body.selectedColumns : [];
				if (cols.length === 0) {
					return json({ error: i18n.api_err_mig_select_col() }, { status: 400 });
				}
				const result = await runDataMigration(workspace, {
					sourceConnectionId: body.sourceConnectionId,
					sourceDatabase: body.sourceDatabase,
					sourceTable: body.sourceTable,
					targetConnectionId: body.targetConnectionId,
					targetDatabase: body.targetDatabase,
					targetTable: body.targetTable,
					selectedColumns: cols,
					whereClause: body.whereClause || '',
					mode: body.mode,
					keyColumns: Array.isArray(body.keyColumns) ? body.keyColumns : [],
					updateColumns: Array.isArray(body.updateColumns) ? body.updateColumns : [],
					batchSize: body.batchSize,
					truncateTargetBeforeInsert: Boolean(body.truncateTargetBeforeInsert)
				});
				return json(result);
			}

			default:
				return json({ error: i18n.api_err_mig_unknown_action() }, { status: 400 });
		}
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_mig_req_failed() },
			{ status: 500 }
		);
	}
};
