<script lang="ts">
	import { onMount } from 'svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, EmptyState, Modal, StatusNotice } from './ui';

	interface Props {
		store: WorkspaceStore;
		onClose: () => void;
	}

	let { store, onClose }: Props = $props();

	let busyId = $state<string>('');
	let refreshing = $state<boolean>(false);
	let feedback = $state<{ ok: boolean; text: string } | null>(null);

	let activeIds = $derived(new Set(store.activeConnections.map((s) => s.connectionId)));
	let activeDbIds = $derived(new Set(store.activeDbConnections.map((s) => s.connectionId)));
	let totalActiveCount = $derived(
		store.activeConnections.length + store.activeDbConnections.length
	);

	function sshName(id?: string): string {
		if (!id) return '';
		return store.sshConnections.find((c) => c.id === id)?.name || id;
	}

	function formatTime(iso: string): string {
		if (!iso) return '—';
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return d.toLocaleTimeString('en-US', {
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hour12: false
		});
	}

	async function handleRefresh() {
		refreshing = true;
		try {
			await store.refreshActiveConnections();
		} finally {
			refreshing = false;
		}
	}

	async function handleConnect(id: string) {
		busyId = `ssh:${id}`;
		feedback = null;
		try {
			const res = await store.connectSsh(id);
			feedback = { ok: res.ok, text: res.message };
		} finally {
			busyId = '';
		}
	}

	async function handleKillConnection(id: string) {
		busyId = `ssh:${id}`;
		feedback = null;
		try {
			await store.killActiveConnection(id);
		} finally {
			busyId = '';
		}
	}

	async function handleKillTunnel(id: string, targetHost: string, targetPort: number) {
		busyId = `tunnel:${id}:${targetHost}:${targetPort}`;
		try {
			await store.killActiveTunnel(id, targetHost, targetPort);
		} finally {
			busyId = '';
		}
	}

	async function handleConnectDb(id: string, database?: string) {
		busyId = `db:connect:${id}:${database ?? ''}`;
		feedback = null;
		try {
			const res = await store.connectDb(id, database);
			feedback = { ok: res.ok, text: res.message };
		} finally {
			busyId = '';
		}
	}

	async function handleReconnectDb(id: string, database?: string) {
		busyId = `db:reconnect:${id}:${database ?? ''}`;
		feedback = null;
		try {
			const res = await store.reconnectDb(id, database);
			feedback = { ok: res.ok, text: res.message };
		} finally {
			busyId = '';
		}
	}

	async function handleCloseDb(id: string, database?: string) {
		busyId = `db:close:${id}:${database ?? ''}`;
		feedback = null;
		try {
			await store.killActiveDbConnection(id, database);
			feedback = {
				ok: true,
				text: `Closed database session for ${database ? `${id} (${database})` : id}.`
			};
		} finally {
			busyId = '';
		}
	}

	async function handleKillAll() {
		busyId = '__all__';
		feedback = null;
		try {
			await store.killAllActiveConnections();
		} finally {
			busyId = '';
		}
	}

	function openInSettings(connId?: string) {
		store.settingsSection = 'connections';
		if (connId) {
			store.connSel = connId;
		}
		store.modal = 'settings';
	}

	onMount(() => {
		void handleRefresh();
	});
</script>

<Modal open={true} {onClose} size="lg" showClose={false} ariaLabel="Active connections">
	{#snippet header()}
		<div class="flex items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex items-center gap-2 text-sm font-semibold">
				<PhIcon name="plugs-connected" size={17} class="text-ink-muted" />
				<span>Active Connections</span>
			</div>

			<div class="flex items-center gap-1.5">
				<Button disabled={refreshing} onclick={handleRefresh}>
					<PhIcon name="arrows-clockwise" size={14} class={refreshing ? 'animate-spin' : ''} />
					<span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
				</Button>

				{#if totalActiveCount > 0}
					<Button danger disabled={busyId === '__all__'} onclick={handleKillAll}>
						<PhIcon name="power" size={14} />
						<span>Disconnect all</span>
					</Button>
				{/if}

				<Button variant="ghost" iconOnly aria-label="Close" tooltip="Close" onclick={onClose}>
					<PhIcon name="x" />
				</Button>
			</div>
		</div>
	{/snippet}

	<div class="min-h-0 flex-1 overflow-auto p-5">
		{#if feedback}
			<StatusNotice
				tone={feedback.ok ? 'neutral' : 'error'}
				compact
				class="mb-4 rounded-r2 {feedback.ok ? 'text-ink' : ''}"
			>
				{feedback.text}
			</StatusNotice>
		{/if}

		<!-- Open Database sessions -->
		<div class="mb-2 flex items-center justify-between text-xs font-semibold text-ink-muted">
			<span class="tabular-nums">Open Database sessions ({store.activeDbConnections.length})</span>
			<span class="text-pretty font-normal">
				Active database handles stay warm between queries and can be closed or reconnected here.
			</span>
		</div>

		{#if store.activeDbConnections.length === 0}
			<div class="mb-5 rounded-r2 bg-field">
				<EmptyState compact description="No active database connections open right now." />
			</div>
		{:else}
			<div class="mb-6 flex flex-col gap-2.5">
				{#each store.activeDbConnections as dbSession (dbSession.key)}
					{@const isClosing = busyId === `db:close:${dbSession.connectionId}:${dbSession.database}`}
					{@const isReconnecting =
						busyId === `db:reconnect:${dbSession.connectionId}:${dbSession.database}`}
					<div class="rounded-r3 bg-field p-3.5">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div class="min-w-0">
								<div class="flex items-center gap-2 font-medium">
									<PhIcon name="database" size={14} class="text-ink-muted" />
									<span>{dbSession.name}</span>
									<span class="rounded bg-sheet px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink-muted">
										{dbSession.engine}
									</span>
									<span class="font-mono text-xs text-ink-muted">{dbSession.database}</span>
								</div>
								<div class="mt-0.5 font-mono text-xs tabular-nums text-ink-muted">
									{dbSession.user ? `${dbSession.user}@` : ''}{dbSession.host}:{dbSession.port}{dbSession.via ? ` · via ${sshName(dbSession.via)}` : ''} · Connected {formatTime(dbSession.connectedAt)} · Last used {formatTime(dbSession.lastUsedAt)} · {dbSession.useCount} use{dbSession.useCount === 1 ? '' : 's'}{dbSession.inUseCount > 0 ? ` · ${dbSession.inUseCount} active` : ''}
								</div>
							</div>

							<div class="flex flex-none items-center gap-1.5">
								<Button
									size="sm"
									disabled={isReconnecting || isClosing}
									onclick={() => handleReconnectDb(dbSession.connectionId, dbSession.database)}
								>
									<PhIcon
										name="arrows-clockwise"
										size={13}
										class={isReconnecting ? 'animate-spin' : ''}
									/>
									<span>{isReconnecting ? 'Reconnecting…' : 'Reconnect'}</span>
								</Button>
								<Button
									size="sm"
									danger
									disabled={isClosing || isReconnecting}
									onclick={() => handleCloseDb(dbSession.connectionId, dbSession.database)}
								>
									<PhIcon name="power" size={13} />
									<span>{isClosing ? 'Closing…' : 'Close'}</span>
								</Button>
							</div>
						</div>
					</div>
				{/each}
			</div>
		{/if}

		<!-- Configured Database connections -->
		<div class="mb-2 flex items-center justify-between text-xs font-semibold text-ink-muted">
			<span class="tabular-nums">Configured Database connections ({store.dbConnections.length})</span>
			<Button variant="ghost" size="sm" onclick={() => openInSettings()}>
				Edit in Settings
			</Button>
		</div>

		{#if store.dbConnections.length === 0}
			<div class="mb-6 rounded-r2 bg-field">
				<EmptyState compact description="No database connections configured yet." />
			</div>
		{:else}
			<div class="mb-6 flex flex-col gap-1.5">
				{#each store.dbConnections as db (db.id)}
					{@const isActive = activeDbIds.has(db.id)}
					{@const isConnecting = busyId === `db:connect:${db.id}:${db.database}`}
					{@const isReconnecting = busyId === `db:reconnect:${db.id}:`}
					<div class="flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2">
						<div class="min-w-0">
							<div class="flex items-center gap-2 text-sm font-medium">
								<span class="truncate">{db.name}</span>
								<span class="rounded bg-sheet px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink-muted">
									{db.engine}
								</span>
								<span class="font-mono text-xs text-ink-muted">{db.id}</span>
							</div>
							<div class="truncate font-mono text-xs text-ink-muted">
								{db.user ? `${db.user}@` : ''}{db.host || '(no host)'}:{db.port || (db.engine === 'mysql' ? '3306' : '5432')}/{db.database || '(no db)'}{db.via ? ` · via ${sshName(db.via)}` : ''}
							</div>
						</div>

						<div class="flex flex-none items-center gap-1.5">
							{#if isActive}
								<span class="px-2 text-xs font-medium text-ink-muted">Connected</span>
								<Button
									size="sm"
									disabled={isReconnecting}
									onclick={() => handleReconnectDb(db.id)}
								>
									<PhIcon
										name="arrows-clockwise"
										size={13}
										class={isReconnecting ? 'animate-spin' : ''}
									/>
									<span>{isReconnecting ? 'Reconnecting…' : 'Reconnect'}</span>
								</Button>
							{:else}
								<Button
									size="sm"
									disabled={isConnecting || !db.host}
									onclick={() => handleConnectDb(db.id, db.database)}
								>
									<PhIcon name="plug" size={13} />
									<span>{isConnecting ? 'Connecting…' : 'Connect'}</span>
								</Button>
							{/if}
							<Button variant="ghost" size="sm" onclick={() => openInSettings(db.id)}>
								Configure
							</Button>
						</div>
					</div>
				{/each}
			</div>
		{/if}

		<!-- Open SSH sessions -->
		<div class="mb-2 flex items-center justify-between text-xs font-semibold text-ink-muted">
			<span>Open SSH sessions ({store.activeConnections.length})</span>
			<span class="font-normal">
				Persistent sessions stay open across requests and reconnect automatically if dropped.
			</span>
		</div>

		{#if store.activeConnections.length === 0}
			<div class="mb-5 rounded-r2 bg-field">
				<EmptyState compact description="No active SSH connections open right now." />
			</div>
		{:else}
			<div class="mb-6 flex flex-col gap-2.5">
				{#each store.activeConnections as session (session.connectionId)}
					<div class="rounded-r3 bg-field p-3.5">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div class="min-w-0">
								<div class="flex items-center gap-2 font-medium">
									<span>{session.name}</span>
									<span class="font-mono text-xs text-ink-muted">{session.connectionId}</span>
								</div>
								<div class="mt-0.5 font-mono text-xs text-ink-muted">
									{session.user}@{session.host}:{session.port}{session.via ? ` · via ${sshName(session.via)}` : ''} · Connected {formatTime(session.connectedAt)} · Last used {formatTime(session.lastUsedAt)} · {session.useCount} use{session.useCount === 1 ? '' : 's'}
								</div>
							</div>

							<Button
								danger
								disabled={busyId === `ssh:${session.connectionId}`}
								onclick={() => handleKillConnection(session.connectionId)}
							>
								<PhIcon name="power" size={14} />
								<span>{busyId === `ssh:${session.connectionId}` ? 'Killing…' : 'Kill'}</span>
							</Button>
						</div>

						{#if session.tunnels.length > 0}
							<div class="mt-3 flex flex-col gap-1.5 pl-2 pt-2.5 shadow-inset-top">
								<div class="text-xs font-semibold text-ink-muted">
									Port-forward tunnels ({session.tunnels.length})
								</div>
								{#each session.tunnels as tunnel (tunnel.key)}
									<div class="flex items-center justify-between gap-2 rounded-r1 bg-sheet px-2.5 py-1.5 text-xs shadow-elev-s">
										<span class="min-w-0 truncate font-mono">
											{tunnel.localHost}:{tunnel.localPort} → {tunnel.targetHost}:{tunnel.targetPort}
											<span class="ml-2 text-ink-muted">
												({tunnel.openSockets} socket{tunnel.openSockets === 1 ? '' : 's'})
											</span>
										</span>
										<Button
											variant="ghost"
											size="sm"
											danger
											disabled={busyId === `tunnel:${session.connectionId}:${tunnel.targetHost}:${tunnel.targetPort}`}
											onclick={() =>
												handleKillTunnel(
													session.connectionId,
													tunnel.targetHost,
													tunnel.targetPort
												)}
										>
											<PhIcon name="x" size={13} />
											<span>Close tunnel</span>
										</Button>
									</div>
								{/each}
							</div>
						{:else}
							<div class="mt-2.5 text-xs text-ink-muted">
								Session open with no active port-forward listeners yet.
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

		<!-- Configured SSH connections -->
		<div class="mb-2 flex items-center justify-between text-xs font-semibold text-ink-muted">
			<span>Configured SSH connections ({store.sshConnections.length})</span>
			<Button variant="ghost" size="sm" onclick={() => openInSettings()}>
				Edit in Settings
			</Button>
		</div>

		{#if store.sshConnections.length === 0}
			<div class="rounded-r2 bg-field">
				<EmptyState compact description="No SSH connections configured yet." />
			</div>
		{:else}
			<div class="flex flex-col gap-1.5">
				{#each store.sshConnections as ssh (ssh.id)}
					{@const isActive = activeIds.has(ssh.id)}
					<div class="flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2">
						<div class="min-w-0">
							<div class="flex items-center gap-2 text-sm font-medium">
								<span class="truncate">{ssh.name}</span>
								<span class="font-mono text-xs text-ink-muted">{ssh.id}</span>
							</div>
							<div class="truncate font-mono text-xs text-ink-muted">
								{ssh.user ? `${ssh.user}@` : ''}{ssh.host || '(no host)'}:{ssh.port || '22'}{ssh.via ? ` · via ${sshName(ssh.via)}` : ''}
							</div>
						</div>

						<div class="flex flex-none items-center gap-1.5">
							{#if isActive}
								<span class="px-2 text-xs font-medium text-ink-muted">Connected</span>
							{:else}
								<Button
									size="sm"
									disabled={busyId === `ssh:${ssh.id}` || !ssh.host}
									onclick={() => handleConnect(ssh.id)}
								>
									<PhIcon name="plug" size={13} />
									<span>{busyId === `ssh:${ssh.id}` ? 'Connecting…' : 'Connect'}</span>
								</Button>
							{/if}
							<Button variant="ghost" size="sm" onclick={() => openInSettings(ssh.id)}>
								Configure
							</Button>
						</div>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</Modal>
