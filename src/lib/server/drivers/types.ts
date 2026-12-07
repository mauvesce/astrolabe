import type {
	ApiDefinition,
	CredentialDefinition,
	DbConnection,
	EndpointDefinition,
	KeyValuePair,
	ProtocolType,
	ResponsePayload,
	SqlEngine,
	SshConnection
} from '$lib/types/workspace';

export interface SqlConnectionHandle {
	engine: SqlEngine;
	connectionId: string;
	client: unknown;
	release: () => Promise<void>;
}

export interface SqlQueryResult<T = Record<string, unknown>> {
	rows: T[];
	rowCount: number;
	affectedRows?: number;
	durationMs: number;
}

export interface SqlQueryOptions {
	timeoutMs?: number;
}

/**
 * Provider interface for relational SQL drivers (pg, mysql2, mssql, etc.).
 * Adding a new SQL engine only requires implementing this interface and registering it.
 */
export interface SqlDriver {
	readonly engine: SqlEngine;
	connect(config: DbConnection, tunnel?: ActiveTunnel | null): Promise<SqlConnectionHandle>;
	query<T = Record<string, unknown>>(
		handle: SqlConnectionHandle,
		sql: string,
		params?: Record<string, unknown>,
		options?: SqlQueryOptions
	): Promise<SqlQueryResult<T>>;
	execute(
		handle: SqlConnectionHandle,
		sql: string,
		params?: Record<string, unknown>
	): Promise<SqlQueryResult>;
	batchExecute(
		handle: SqlConnectionHandle,
		sql: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult>;
	batchInsert(
		handle: SqlConnectionHandle,
		table: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult>;
	upsert(
		handle: SqlConnectionHandle,
		table: string,
		keyColumn: string,
		rows: Record<string, unknown>[]
	): Promise<SqlQueryResult>;
	testConnection(
		config: DbConnection,
		tunnel?: ActiveTunnel | null
	): Promise<{ ok: boolean; latencyMs: number; message: string }>;
	close(handle: SqlConnectionHandle): Promise<void>;
}

export interface ActiveTunnel {
	connectionId: string;
	localHost: string;
	localPort: number;
	close: () => Promise<void>;
}

/**
 * Provider interface for SSH tunnel management (ssh2).
 */
export interface TunnelProvider {
	openTunnel(
		ssh: SshConnection,
		targetHost: string,
		targetPort: number,
		sshConnections?: SshConnection[]
	): Promise<ActiveTunnel>;
	execCommand(
		ssh: SshConnection,
		command: string,
		sshConnections?: SshConnection[]
	): Promise<{ stdout: string; stderr: string; code: number }>;
	testTunnel(
		ssh: SshConnection,
		sshConnections?: SshConnection[]
	): Promise<{ ok: boolean; latencyMs: number; message: string }>;
	closeTunnel(tunnel: ActiveTunnel): Promise<void>;
}

export interface ProtocolExecutionContext {
	api: ApiDefinition;
	endpoint: EndpointDefinition;
	credential: CredentialDefinition | null;
	resolvedCredentials: Record<string, string>;
	inputs: Record<string, string>;
	headers?: KeyValuePair[];
	body?: string;
	tunnel?: ActiveTunnel | null;
}

/**
 * Provider interface for API protocol adapters (REST, SOAP, GraphQL, gRPC, etc.).
 */
export interface ProtocolAdapter {
	readonly protocol: ProtocolType;
	buildRequestUrl(ctx: ProtocolExecutionContext): string;
	executeRequest(ctx: ProtocolExecutionContext): Promise<ResponsePayload>;
}
