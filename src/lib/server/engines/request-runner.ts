import * as i18n from '$lib/paraglide/messages';
import type {
	ApiDefinition,
	CredentialDefinition,
	EndpointDefinition,
	KeyValuePair,
	ResponsePayload,
	SshConnection
} from '$lib/types/workspace';
import type { ActiveTunnel } from '../drivers/types';
import { getProtocolAdapter } from '../protocols';
import { sshTunnelProvider } from '../tunnel/ssh';
import { loadWorkspace } from '../workspace/fs-store';
import { resolveCredentialValues } from './query-runner';

export interface ExecuteRequestInput {
	apiId: string;
	endpointIndex: number;
	credentialId: string;
	credentialTag?: string;
	inputs?: Record<string, string>;
	headers?: KeyValuePair[];
	body?: string;
	adhocQueryId?: string;
	adhocQueryParams?: Record<string, string>;
	adhocQueryTag?: string;
}

function resolveTargetHostPort(
	api: ApiDefinition,
	resolvedCredentials: Record<string, string>
): { host: string; port: number } {
	const raw = (api.base || api.wsdl || '').replace(
		/\{([A-Za-z0-9_.-]+)\}/g,
		(m, k: string) => resolvedCredentials[k] || m
	);
	const parsed = new URL(raw);
	const isHttps = parsed.protocol === 'https:';
	return {
		host: parsed.hostname,
		port: Number(parsed.port) || (isHttps ? 443 : 80)
	};
}

/**
 * Executes a single REST or SOAP endpoint request with dynamic credential resolution
 * and optional SSH tunnel forwarding.
 */
export async function executeApiRequest(input: ExecuteRequestInput): Promise<ResponsePayload> {
	const workspace = await loadWorkspace();
	const api: ApiDefinition | undefined = workspace.apis.find((a) => a.id === input.apiId);
	if (!api) {
		throw new Error(i18n.srv_fs_api_not_found({ id: input.apiId }));
	}

	const endpoint: EndpointDefinition | undefined = api.endpoints[input.endpointIndex];
	if (!endpoint) {
		throw new Error(i18n.srv_req_endpoint_idx_not_found({ index: input.endpointIndex, api: api.name }));
	}

	const isAdhoc = input.credentialId === 'q' && Boolean(input.adhocQueryId);
	const credential: CredentialDefinition | null = isAdhoc
		? null
		: (workspace.credentials.find((c) => c.id === input.credentialId) ?? null);

	const resolvedCredentials = await resolveCredentialValues(workspace, api, credential, {
		adhocQueryId: isAdhoc ? input.adhocQueryId : undefined,
		adhocQueryParams: isAdhoc ? input.adhocQueryParams : undefined,
		adhocQueryTag: isAdhoc ? input.adhocQueryTag : undefined,
		credentialTag: input.credentialTag
	});

	const inputsMap: Record<string, string> = {};
	for (const pair of endpoint.params) {
		if (pair.key) inputsMap[pair.key] = pair.value;
	}
	if (input.inputs) {
		Object.assign(inputsMap, input.inputs);
	}

	let tunnel: ActiveTunnel | null = null;
	if (credential?.via) {
		const sshConnections = workspace.connections.filter(
			(c): c is SshConnection => c.type === 'ssh'
		);
		const ssh = sshConnections.find((c) => c.id === credential.via);
		if (!ssh) {
			throw new Error(i18n.srv_ssh_conn_not_found({ id: credential.via }));
		}
		const target = resolveTargetHostPort(api, resolvedCredentials);
		tunnel = await sshTunnelProvider.openTunnel(ssh, target.host, target.port, sshConnections);
	}

	try {
		const adapter = getProtocolAdapter(api.protocol);
		return await adapter.executeRequest({
			api,
			endpoint,
			credential,
			resolvedCredentials,
			inputs: inputsMap,
			headers: input.headers ?? endpoint.headers,
			body: input.body ?? endpoint.body,
			tunnel
		});
	} finally {
		if (tunnel) {
			await sshTunnelProvider.closeTunnel(tunnel).catch(() => {});
		}
	}
}
