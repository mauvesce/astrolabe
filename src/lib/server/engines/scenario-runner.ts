import * as i18n from '$lib/paraglide/messages';
import type {
	ApiDefinition,
	CredentialDefinition,
	DbConnection,
	KeyValuePair,
	ScenarioDbAction,
	ScenarioExecutionResult,
	ScenarioStepResult,
	SshConnection,
	WorkspaceData
} from '$lib/types/workspace';
import { withDbConnection } from '../drivers/db-session';
import { quoteIdentifier } from '../drivers/sql-helpers';
import type { ActiveTunnel } from '../drivers/types';
import { getProtocolAdapter } from '../protocols';
import { sshTunnelProvider } from '../tunnel/ssh';
import { loadWorkspace } from '../workspace/fs-store';
import { resolveCredentialValues } from './query-runner';
import {
	extractJsonPathList,
	inferResponseShape,
	resolveTemplateString
} from './shape-inference';

function buildStepScope(
	endpointPath: string,
	status: number,
	data: unknown,
	rawText: string,
	headers?: Record<string, string>
): Record<string, unknown> {
	const scope: Record<string, unknown> = {
		status,
		endpoint: endpointPath,
		data,
		rawText,
		headers: headers ?? {}
	};
	if (data && typeof data === 'object' && !Array.isArray(data)) {
		for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
			if (!Object.prototype.hasOwnProperty.call(scope, k)) {
				scope[k] = v;
			}
		}
	}
	return scope;
}

interface StepCredentialSelection {
	credentialId: string;
	credentialTag?: string;
	adhocQueryId?: string;
	adhocQueryParams?: Record<string, string>;
	adhocQueryTag?: string;
}

async function executeEndpointWithOptionalTunnel(
	workspace: WorkspaceData,
	api: ApiDefinition,
	endpointIndex: number,
	credSel: StepCredentialSelection,
	inputs: Record<string, string>,
	body?: string,
	headers?: KeyValuePair[]
) {
	const endpoint = api.endpoints[endpointIndex] ?? api.endpoints[0];
	if (!endpoint) {
		throw new Error(i18n.srv_scen_no_endpoint_idx({ index: endpointIndex, api: api.name }));
	}

	const isAdhoc = credSel.credentialId === 'q' && Boolean(credSel.adhocQueryId);
	const cred = isAdhoc
		? null
		: (workspace.credentials.find((c) => c.id === credSel.credentialId) ?? null);

	const resolvedCredentials = await resolveCredentialValues(workspace, api, cred, {
		adhocQueryId: isAdhoc ? credSel.adhocQueryId : undefined,
		adhocQueryParams: isAdhoc ? credSel.adhocQueryParams : undefined,
		adhocQueryTag: isAdhoc ? credSel.adhocQueryTag : undefined,
		credentialTag: credSel.credentialTag
	});

	let tunnel: ActiveTunnel | null = null;
	if (cred?.via) {
		const sshConnections = workspace.connections.filter(
			(c): c is SshConnection => c.type === 'ssh'
		);
		const ssh = sshConnections.find((c) => c.id === cred.via);
		if (!ssh) {
			throw new Error(i18n.srv_ssh_conn_not_found({ id: cred.via }));
		}
		const baseUrl = (api.base || api.wsdl || '').replace(
			/\{([A-Za-z0-9_.-]+)\}/g,
			(m, k: string) => resolvedCredentials[k] || m
		);
		const parsed = new URL(baseUrl);
		const port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
		tunnel = await sshTunnelProvider.openTunnel(ssh, parsed.hostname, port, sshConnections);
	}

	try {
		const adapter = getProtocolAdapter(api.protocol);
		return await adapter.executeRequest({
			api,
			endpoint,
			credential: cred,
			resolvedCredentials,
			inputs,
			headers: headers ?? endpoint.headers,
			body: body ?? endpoint.body,
			tunnel
		});
	} finally {
		if (tunnel) {
			await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
		}
	}
}

async function executeDbAction(
	workspace: WorkspaceData,
	action: ScenarioDbAction,
	stepContext: Record<string, unknown>,
	currentStepData: unknown
): Promise<string> {
	if (!action.connectionId) {
		throw new Error(i18n.srv_scen_db_no_conn());
	}
	if (!action.table?.trim()) {
		throw new Error(i18n.srv_scen_db_no_table());
	}

	const validColumns = action.columns.filter((c) => c.key.trim().length > 0);
	if (validColumns.length === 0) {
		throw new Error(i18n.srv_scen_db_no_cols({ table: action.table }));
	}

	return withDbConnection(workspace, action.connectionId, async ({ connection, driver, handle }) => {
		const dialect = (connection as DbConnection).engine === 'mysql' ? 'mysql' : 'pg';

		if (action.mode === 'insert') {
			const row: Record<string, unknown> = {};
			for (const col of validColumns) {
				row[col.key.trim()] = resolveTemplateString(col.value, stepContext);
			}
			const res = await driver.batchInsert(handle, action.table.trim(), [row]);
			return `Inserted ${res.affectedRows ?? 1} row into ${action.table} (${res.durationMs} ms)`;
		}

		if (action.mode === 'update') {
			const keyCol = action.keyColumn.trim();
			if (!keyCol) {
				throw new Error(i18n.srv_scen_upd_no_key({ table: action.table }));
			}
			const mapped: Record<string, unknown> = {};
			for (const col of validColumns) {
				mapped[col.key.trim()] = resolveTemplateString(col.value, stepContext);
			}
			const setCols = validColumns
				.map((c) => c.key.trim())
				.filter((k) => k !== keyCol);
			if (setCols.length === 0) {
				throw new Error(i18n.srv_scen_upd_no_nonkey({ table: action.table }));
			}

			const setSql = setCols
				.map((c) => `${quoteIdentifier(c, dialect)} = :${c}`)
				.join(', ');
			const sql = `UPDATE ${quoteIdentifier(action.table.trim(), dialect)} SET ${setSql} WHERE ${quoteIdentifier(keyCol, dialect)} = :${keyCol}`;
			const res = await driver.execute(handle, sql, mapped);
			return `Updated ${res.affectedRows ?? 0} row(s) in ${action.table} (${res.durationMs} ms)`;
		}

		// insert-many or upsert-many
		const list = extractJsonPathList(
			{ ...stepContext, data: currentStepData },
			action.path || '$.data'
		);
		if (list.length === 0) {
			return `0 rows matched "${action.path}" for ${action.table}`;
		}

		const rows: Record<string, unknown>[] = list.map((item) => {
			const row: Record<string, unknown> = {};
			for (const col of validColumns) {
				row[col.key.trim()] = resolveTemplateString(col.value, stepContext, item);
			}
			return row;
		});

		if (action.mode === 'upsert-many') {
			const res = await driver.upsert(
				handle,
				action.table.trim(),
				action.keyColumn.trim(),
				rows
			);
			return `Upserted ${res.affectedRows ?? rows.length} row(s) into ${action.table} (${res.durationMs} ms)`;
		}

		const res = await driver.batchInsert(handle, action.table.trim(), rows);
		return `Inserted ${res.affectedRows ?? rows.length} row(s) into ${action.table} (${res.durationMs} ms)`;
	});
}

/**
 * Scenario Orchestration Engine.
 * Executes sequential steps, passes outputs (`{{s1.data.path}}`) across steps & actions,
 * performs batched SQL inserts/upserts/updates, and infers live response shapes.
 */
export async function executeScenario(
	scenarioId: string,
	options?: { stopAfterStepIndex?: number }
): Promise<ScenarioExecutionResult> {
	const startedAt = Date.now();
	const workspace = await loadWorkspace();
	const scenario = workspace.scenarios.find((s) => s.id === scenarioId);
	if (!scenario) {
		throw new Error(i18n.srv_fs_scenario_not_found({ id: scenarioId }));
	}

	const api = workspace.apis.find((a) => a.id === scenario.api);
	if (!api) {
		throw new Error(i18n.srv_fs_api_not_found({ id: scenario.api }));
	}

	const stepResults: ScenarioStepResult[] = [];
	const stepContext: Record<string, unknown> = {};

	try {
		for (let i = 0; i < scenario.steps.length; i++) {
			const step = scenario.steps[i];
			const endpoint = api.endpoints[step.endpointIndex] ?? api.endpoints[0];
			if (!endpoint) continue;

			const useStepOverride = Boolean(step.credentialId);
			const credSel: StepCredentialSelection = useStepOverride
				? {
						credentialId: step.credentialId,
						credentialTag: step.credentialTag,
						adhocQueryId: step.adhocQueryId,
						adhocQueryParams: step.adhocQueryParams,
						adhocQueryTag: step.adhocQueryTag
					}
				: {
						credentialId: scenario.credentialId,
						credentialTag: scenario.credentialTag,
						adhocQueryId: scenario.adhocQueryId,
						adhocQueryParams: scenario.adhocQueryParams,
						adhocQueryTag: scenario.adhocQueryTag
					};

			const inputs: Record<string, string> = {};
			for (const p of endpoint.params) {
				if (p.key) inputs[p.key] = p.value;
			}
			for (const kv of step.inputs) {
				if (kv.key) {
					inputs[kv.key] = resolveTemplateString(kv.value, stepContext);
				}
			}

			const rawBody = step.body ?? endpoint.body;
			const resolvedBody = rawBody ? resolveTemplateString(rawBody, stepContext) : undefined;
			const rawHeaders = step.headers ?? endpoint.headers ?? [];
			const resolvedHeaders: KeyValuePair[] = rawHeaders.map((h) => ({
				key: h.key,
				value: resolveTemplateString(h.value, stepContext)
			}));

			const response = await executeEndpointWithOptionalTunnel(
				workspace,
				api,
				step.endpointIndex,
				credSel,
				inputs,
				resolvedBody,
				resolvedHeaders
			);

			const stepKey = `s${i + 1}`;
			const scope = buildStepScope(
				endpoint.path,
				response.status,
				response.data,
				response.rawText,
				response.headers
			);
			stepContext[stepKey] = scope;

			const inferredFields = inferResponseShape(scope, stepKey);
			const actionSummaries: string[] = [];

			for (const act of step.then) {
				if (act.type === 'call') {
					const targetEp = api.endpoints[act.endpointIndex] ?? api.endpoints[0];
					const actInputs: Record<string, string> = {};
					for (const p of targetEp?.params ?? []) {
						if (p.key) actInputs[p.key] = p.value;
					}
					for (const kv of act.inputs) {
						if (kv.key) {
							actInputs[kv.key] = resolveTemplateString(kv.value, stepContext);
						}
					}
					const actBody = targetEp?.body
						? resolveTemplateString(targetEp.body, stepContext)
						: undefined;
					const actRes = await executeEndpointWithOptionalTunnel(
						workspace,
						api,
						act.endpointIndex,
						credSel,
						actInputs,
						actBody
					);
					actionSummaries.push(
						`Called ${targetEp?.name ?? 'endpoint'} → HTTP ${actRes.status} (${actRes.ms} ms)`
					);
				} else {
					const summary = await executeDbAction(workspace, act, stepContext, response.data);
					actionSummaries.push(summary);
				}
			}

			stepResults.push({
				stepIndex: i,
				endpointName: endpoint.name,
				response,
				actionSummaries,
				inferredFields
			});

			if (
				options?.stopAfterStepIndex !== undefined &&
				options.stopAfterStepIndex !== null &&
				i >= options.stopAfterStepIndex
			) {
				return {
					scenarioId: scenario.id,
					ok: true,
					durationMs: Date.now() - startedAt,
					steps: stepResults,
					stoppedAtBreakpointStep: i
				};
			}
		}

		return {
			scenarioId: scenario.id,
			ok: true,
			durationMs: Date.now() - startedAt,
			steps: stepResults
		};
	} catch (err) {
		return {
			scenarioId: scenario.id,
			ok: false,
			durationMs: Date.now() - startedAt,
			steps: stepResults,
			error: err instanceof Error ? err.message : i18n.api_err_exec_scen_failed()
		};
	}
}
