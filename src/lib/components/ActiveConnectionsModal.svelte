<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import { getSqlEngineProfile } from '$lib/utils/sql-engines';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		EmptyState,
		Modal,
		SearchInput,
		SegmentedControl,
		StatusNotice,
		type SegmentedItem
	} from './ui';

	interface Props {
		store: WorkspaceStore;
		onClose: () => void;
	}

	let { store, onClose }: Props = $props();

	type ViewTab = 'active' | 'databases' | 'ssh';

	let activeTab = $state<ViewTab>('active');
	let initializedTab = $state<boolean>(false);
	let search = $state<string>('');
	let busyId = $state<string>('');
	let refreshing = $state<boolean>(true);
	let feedback = $state<{ ok: boolean; text: string } | null>(null);

	let isDisconnectingAll = $derived(busyId === '__all__');

	let sshSessionById = $derived(
		new Map(store.activeConnections.map((s) => [s.connectionId, s]))
	);
	let dbSessionsById = $derived.by(() => {
		const map = new Map<string, typeof store.activeDbConnections>();
		for (const session of store.activeDbConnections) {
			const list = map.get(session.connectionId) ?? [];
			list.push(session);
			map.set(session.connectionId, list);
		}
		return map;
	});

	let totalActiveCount = $derived(
		store.activeConnections.length + store.activeDbConnections.length
	);

	let tabItems = $derived<SegmentedItem[]>([
		{ id: 'active', label: m.active_conns_tab_active(), count: totalActiveCount },
		{ id: 'databases', label: m.active_conns_tab_databases(), count: store.dbConnections.length },
		{ id: 'ssh', label: m.active_conns_tab_ssh(), count: store.sshConnections.length }
	]);

	let query = $derived(search.trim().toLowerCase());

	let filteredActiveDb = $derived.by(() => {
		if (!query) return store.activeDbConnections;
		return store.activeDbConnections.filter((s) =>
			`${s.name} ${s.host} ${s.database} ${s.engine} ${s.user}`.toLowerCase().includes(query)
		);
	});

	let filteredActiveSsh = $derived.by(() => {
		if (!query) return store.activeConnections;
		return store.activeConnections.filter((s) =>
			`${s.name} ${s.host} ${s.user}`.toLowerCase().includes(query)
		);
	});

	let sortedDatabases = $derived.by(() => {
		const list = query
			? store.dbConnections.filter((db) =>
					`${db.name} ${db.host} ${db.filePath ?? ''} ${db.database} ${db.engine} ${getSqlEngineProfile(db.engine).label} ${db.user}`
						.toLowerCase()
						.includes(query)
				)
			: [...store.dbConnections];
		return list.sort((a, b) => {
			const aLive = dbSessionsById.has(a.id) ? 0 : 1;
			const bLive = dbSessionsById.has(b.id) ? 0 : 1;
			if (aLive !== bLive) return aLive - bLive;
			return a.name.localeCompare(b.name);
		});
	});

	let sortedSsh = $derived.by(() => {
		const list = query
			? store.sshConnections.filter((ssh) =>
					`${ssh.name} ${ssh.host} ${ssh.user}`.toLowerCase().includes(query)
				)
			: [...store.sshConnections];
		return list.sort((a, b) => {
			const aLive = sshSessionById.has(a.id) ? 0 : 1;
			const bLive = sshSessionById.has(b.id) ? 0 : 1;
			if (aLive !== bLive) return aLive - bLive;
			return a.name.localeCompare(b.name);
		});
	});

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

	function defaultDbPort(engine?: string): string {
		return getSqlEngineProfile(engine).defaultPortStr;
	}

	async function handleRefresh() {
		refreshing = true;
		try {
			await store.refreshActiveConnections({ throwOnError: true });
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : 'Failed to refresh connections.'
			};
		} finally {
			refreshing = false;
			if (!initializedTab) {
				initializedTab = true;
				if (totalActiveCount > 0) {
					activeTab = 'active';
				} else if (store.dbConnections.length > 0) {
					activeTab = 'databases';
				} else if (store.sshConnections.length > 0) {
					activeTab = 'ssh';
				}
			}
		}
	}

	async function handleConnectSsh(id: string) {
		busyId = `ssh:${id}`;
		feedback = null;
		try {
			const res = await store.connectSsh(id);
			feedback = { ok: res.ok, text: res.message };
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : 'Failed to connect via SSH.'
			};
		} finally {
			busyId = '';
		}
	}

	async function handleDisconnectSsh(id: string, name: string) {
		busyId = `ssh:${id}`;
		feedback = null;
		try {
			await store.killActiveConnection(id);
			feedback = { ok: true, text: `Disconnected ${name}.` };
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : `Failed to disconnect ${name}.`
			};
		} finally {
			busyId = '';
		}
	}

	async function handleCloseTunnel(id: string, targetHost: string, targetPort: number) {
		busyId = `tunnel:${id}:${targetHost}:${targetPort}`;
		feedback = null;
		try {
			await store.killActiveTunnel(id, targetHost, targetPort);
			feedback = { ok: true, text: `Closed tunnel to ${targetHost}:${targetPort}.` };
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : 'Failed to close tunnel.'
			};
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
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : 'Failed to connect to database.'
			};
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
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : 'Failed to reconnect to database.'
			};
		} finally {
			busyId = '';
		}
	}

	async function handleDisconnectDb(id: string, name: string, database?: string) {
		busyId = `db:close:${id}:${database ?? ''}`;
		feedback = null;
		try {
			await store.killActiveDbConnection(id, database);
			feedback = {
				ok: true,
				text: `Disconnected ${database ? `${name} (${database})` : name}.`
			};
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : `Failed to disconnect ${name}.`
			};
		} finally {
			busyId = '';
		}
	}

	async function handleDisconnectAll() {
		busyId = '__all__';
		feedback = null;
		try {
			await store.killAllActiveConnections();
			feedback = { ok: true, text: 'Disconnected all active sessions.' };
		} catch (err) {
			feedback = {
				ok: false,
				text: err instanceof Error ? err.message : 'Failed to disconnect all sessions.'
			};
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

<Modal open={true} {onClose} size="lg" showClose={false} ariaLabel={m.active_conns_title()}>
	{#snippet header()}
		<div class="flex flex-none items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
			<div class="flex min-w-0 items-center gap-2">
				<h2 class="truncate text-[14.5px] font-medium tracking-[-0.01em] text-ink-strong">{m.active_conns_title()}</h2>
				{#if totalActiveCount > 0}
					<span class="inline-flex h-[22px] items-center rounded-[6px] bg-acc-soft px-2 font-mono text-[11.5px] font-medium tabular-nums text-acc">
						{m.active_conns_live({ count: String(totalActiveCount) })}
					</span>
				{/if}
			</div>

			<div class="flex flex-none items-center gap-1">
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					disabled={refreshing || isDisconnectingAll}
					aria-label={m.common_refresh()}
					tooltip={refreshing ? m.common_refreshing() : m.common_refresh()}
					onclick={handleRefresh}
				>
					<PhIcon name="arrows-clockwise" size={15} class={refreshing ? 'animate-spin' : ''} />
				</Button>

				{#if totalActiveCount > 0}
					<Button
						variant="ghost"
						size="sm"
						danger
						disabled={Boolean(busyId)}
						onclick={handleDisconnectAll}
					>
						<PhIcon name="power" size={14} />
						<span>{isDisconnectingAll ? m.active_conns_disconnecting() : m.active_conns_disconnect_all()}</span>
					</Button>
				{/if}

				<Button variant="ghost" iconOnly aria-label={m.common_close()} tooltip={m.common_close()} onclick={onClose}>
					<PhIcon name="x" />
				</Button>
			</div>
		</div>
	{/snippet}

	<!-- Filter Bar -->
	<div class="flex flex-none flex-wrap items-center justify-between gap-2.5 px-5 py-2.5 shadow-inset-line">
		<SegmentedControl
			items={tabItems}
			value={activeTab}
			role="tablist"
			ariaLabel={m.active_conns_title()}
			onChange={(id) => {
				initializedTab = true;
				activeTab = id as ViewTab;
			}}
		/>

		<div class="w-full sm:w-56">
			<SearchInput
				bind:value={search}
				size="sm"
				placeholder={m.active_conns_filter_placeholder()}
				ariaLabel={m.active_conns_filter_placeholder()}
			/>
		</div>
	</div>

	<!-- Body -->
	<div class="min-h-0 flex-1 overflow-auto px-5 py-4">
		{#if feedback}
			<StatusNotice tone={feedback.ok ? 'neutral' : 'error'} compact class="mb-4">
				{feedback.text}
				{#snippet actions()}
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label={m.common_close()}
						onclick={() => (feedback = null)}
					>
						<PhIcon name="x" size={12} />
					</Button>
				{/snippet}
			</StatusNotice>
		{/if}

		{#if activeTab === 'active'}
			{#if !initializedTab && refreshing && totalActiveCount === 0}
				<div class="py-10 text-center text-xs text-ink-muted">{m.active_conns_loading()}</div>
			{:else if totalActiveCount === 0}
				<EmptyState
					title={m.active_conns_empty_title()}
					description={m.active_conns_empty_desc()}
				>
					<div class="flex flex-wrap items-center justify-center gap-2">
						{#if store.dbConnections.length > 0}
							<Button size="sm" onclick={() => { initializedTab = true; activeTab = 'databases'; }}>
								<PhIcon name="database" size={14} />
								<span>{m.active_conns_browse_dbs()}</span>
							</Button>
						{/if}
						{#if store.sshConnections.length > 0}
							<Button size="sm" onclick={() => { initializedTab = true; activeTab = 'ssh'; }}>
								<PhIcon name="terminal" size={14} />
								<span>{m.active_conns_browse_ssh()}</span>
							</Button>
						{/if}
						{#if store.dbConnections.length === 0 && store.sshConnections.length === 0}
							<Button size="sm" variant="primary" onclick={() => openInSettings()}>
								<span>{m.active_conns_add_in_settings()}</span>
							</Button>
						{/if}
					</div>
				</EmptyState>
			{:else if filteredActiveDb.length === 0 && filteredActiveSsh.length === 0}
				<EmptyState compact description={m.active_conns_no_match()}>
					<Button size="sm" onclick={() => (search = '')}>{m.common_clear_filter()}</Button>
				</EmptyState>
			{:else}
				<div class="space-y-5">
					{#if filteredActiveDb.length > 0}
						<section>
							<div class="mb-1.5 flex items-center justify-between text-xs font-semibold text-ink-muted">
								<span class="tabular-nums">{m.active_conns_db_sessions({ count: String(filteredActiveDb.length) })}</span>
							</div>
							<div class="divide-y divide-line rounded-r2 bg-field px-3.5">
								{#each filteredActiveDb as dbSession (dbSession.key)}
									{@const sessionProfile = getSqlEngineProfile(dbSession.engine)}
									{@const connDef = store.dbConnections.find((c) => c.id === dbSession.connectionId)}
									{@const isDisconnecting =
										busyId === `db:close:${dbSession.connectionId}:${dbSession.database}`}
									{@const isReconnecting =
										busyId === `db:reconnect:${dbSession.connectionId}:${dbSession.database}`}
									<div class="flex flex-wrap items-center justify-between gap-3 py-3">
										<div class="min-w-0 flex-1">
											<div class="flex flex-wrap items-center gap-2">
												<PhIcon name="database" size={14} class="shrink-0 text-acc" />
												<span class="truncate text-[13px] font-medium text-ink-strong">{dbSession.name}</span>
												<span class="rounded-r1 bg-sheet px-1.5 py-0.5 font-mono text-method text-ink-muted">
													{sessionProfile.label}
												</span>
												{#if dbSession.database}
													<span class="truncate font-mono text-xs text-ink-muted">
														{dbSession.database}
													</span>
												{/if}
											</div>
											<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-4 font-mono text-xs tabular-nums text-ink-muted">
												<span class="truncate">
													{#if sessionProfile.capabilities.requiresNetwork}
														{dbSession.user ? `${dbSession.user}@` : ''}{dbSession.host}:{dbSession.port}
													{:else}
														{connDef?.filePath || dbSession.host || m.active_conns_no_file()}
													{/if}
												</span>
												{#if dbSession.via}
													<span class="truncate">{m.active_conns_via({ name: sshName(dbSession.via) })}</span>
												{/if}
												<span>{m.active_conns_since({ time: formatTime(dbSession.connectedAt) })}</span>
												<span>
													{dbSession.useCount === 1
														? m.active_conns_uses_one()
														: m.active_conns_uses_many({ count: String(dbSession.useCount) })}
												</span>
												{#if dbSession.inUseCount > 0}
													<span class="text-acc">{m.active_conns_running({ count: String(dbSession.inUseCount) })}</span>
												{/if}
											</div>
										</div>

										<div class="flex flex-none items-center gap-1">
											<Button
												size="sm"
												disabled={isReconnecting || isDisconnecting || isDisconnectingAll}
												onclick={() =>
													handleReconnectDb(dbSession.connectionId, dbSession.database)}
											>
												<PhIcon
													name="arrows-clockwise"
													size={13}
													class={isReconnecting ? 'animate-spin' : ''}
												/>
												<span>{isReconnecting ? m.active_conns_reconnecting() : m.active_conns_reconnect()}</span>
											</Button>
											<Button
												variant="ghost"
												size="sm"
												danger
												disabled={isDisconnecting || isReconnecting || isDisconnectingAll}
												onclick={() =>
													handleDisconnectDb(
														dbSession.connectionId,
														dbSession.name,
														dbSession.database
													)}
											>
												<PhIcon name="power" size={13} />
												<span>{isDisconnecting ? m.active_conns_disconnecting() : m.active_conns_disconnect()}</span>
											</Button>
										</div>
									</div>
								{/each}
							</div>
						</section>
					{/if}

					{#if filteredActiveSsh.length > 0}
						<section>
							<div class="mb-1.5 flex items-center justify-between text-xs font-semibold text-ink-muted">
								<span class="tabular-nums">{m.active_conns_ssh_sessions({ count: String(filteredActiveSsh.length) })}</span>
							</div>
							<div class="divide-y divide-line rounded-r2 bg-field px-3.5">
								{#each filteredActiveSsh as session (session.connectionId)}
									{@const isDisconnecting = busyId === `ssh:${session.connectionId}`}
									<div class="py-3">
										<div class="flex flex-wrap items-center justify-between gap-3">
											<div class="min-w-0 flex-1">
												<div class="flex flex-wrap items-center gap-2">
													<PhIcon name="terminal-window" size={14} class="shrink-0 text-acc" />
													<span class="truncate text-[13px] font-medium text-ink-strong">{session.name}</span>
													{#if session.tunnels.length > 0}
														<span class="rounded-r1 bg-sheet px-1.5 py-0.5 font-mono text-method tabular-nums text-ink-muted">
															{session.tunnels.length} tunnel{session.tunnels.length === 1 ? '' : 's'}
														</span>
													{/if}
												</div>
												<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-4 font-mono text-xs tabular-nums text-ink-muted">
													<span class="truncate">
														{session.user}@{session.host}:{session.port}
													</span>
													{#if session.via}
														<span class="truncate">via {sshName(session.via)}</span>
													{/if}
													<span>since {formatTime(session.connectedAt)}</span>
													<span>{session.useCount} use{session.useCount === 1 ? '' : 's'}</span>
												</div>
											</div>

											<Button
												variant="ghost"
												size="sm"
												danger
												disabled={isDisconnecting || isDisconnectingAll}
												onclick={() => handleDisconnectSsh(session.connectionId, session.name)}
											>
												<PhIcon name="power" size={13} />
												<span>{isDisconnecting ? 'Disconnecting…' : 'Disconnect'}</span>
											</Button>
										</div>

										{#if session.tunnels.length > 0}
											<div class="mt-2.5 flex flex-col gap-1.5 pl-4">
												{#each session.tunnels as tunnel (tunnel.key)}
													{@const tunnelBusy =
														busyId ===
														`tunnel:${session.connectionId}:${tunnel.targetHost}:${tunnel.targetPort}`}
													<div class="flex flex-wrap items-center justify-between gap-2 rounded-r1 bg-sheet px-2.5 py-1.5 text-xs shadow-elev-s">
														<span class="min-w-0 truncate font-mono tabular-nums text-ink">
															{tunnel.localHost}:{tunnel.localPort} → {tunnel.targetHost}:{tunnel.targetPort}
															<span class="ml-2 text-ink-muted">
																{tunnel.openSockets} socket{tunnel.openSockets === 1 ? '' : 's'}
															</span>
														</span>
														<Button
															variant="ghost"
															size="xs"
															danger
															disabled={tunnelBusy || isDisconnectingAll}
															onclick={() =>
																handleCloseTunnel(
																	session.connectionId,
																	tunnel.targetHost,
																	tunnel.targetPort
																)}
														>
															<PhIcon name="x" size={12} />
															<span>{tunnelBusy ? 'Closing…' : 'Close tunnel'}</span>
														</Button>
													</div>
												{/each}
											</div>
										{/if}
									</div>
								{/each}
							</div>
						</section>
					{/if}
				</div>
			{/if}
		{:else if activeTab === 'databases'}
			{#if store.dbConnections.length === 0}
				<EmptyState
					title={m.active_conns_no_dbs_title()}
					description={m.active_conns_no_dbs_desc()}
				>
					<Button size="sm" variant="primary" onclick={() => openInSettings()}>
						<span>{m.active_conns_add_in_settings()}</span>
					</Button>
				</EmptyState>
			{:else if sortedDatabases.length === 0}
				<EmptyState compact description={m.active_conns_no_dbs_match()}>
					<Button size="sm" onclick={() => (search = '')}>{m.active_conns_clear_filter()}</Button>
				</EmptyState>
			{:else}
				<div class="divide-y divide-line rounded-r2 bg-field px-3.5">
					{#each sortedDatabases as db (db.id)}
						{@const dbProfile = getSqlEngineProfile(db.engine)}
						{@const canConnect = dbProfile.capabilities.requiresNetwork
							? Boolean(db.host?.trim())
							: Boolean(db.filePath?.trim())}
						{@const sessions = dbSessionsById.get(db.id) ?? []}
						{@const isLive = sessions.length > 0}
						{@const isConnecting = busyId === `db:connect:${db.id}:${db.database}`}
						{@const isReconnecting = busyId === `db:reconnect:${db.id}:`}
						{@const isDisconnecting = busyId === `db:close:${db.id}:`}
						<div class="flex flex-wrap items-center justify-between gap-3 py-3">
							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center gap-2">
									<PhIcon
										name="database"
										size={14}
										class="shrink-0 {isLive ? 'text-acc' : 'text-ink-subtle'}"
									/>
									<span class="truncate text-[13px] font-medium text-ink-strong">{db.name}</span>
									<span class="rounded-r1 bg-sheet px-1.5 py-0.5 font-mono text-method text-ink-muted">
										{dbProfile.label}
									</span>
									{#if isLive}
										<span class="font-mono text-xs tabular-nums text-ink-muted">
											{m.active_conns_active_count({ count: String(sessions.length) })}
										</span>
									{/if}
								</div>
								<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-4 font-mono text-xs tabular-nums text-ink-muted">
									<span class="truncate">
										{#if dbProfile.capabilities.requiresNetwork}
											{db.user ? `${db.user}@` : ''}{db.host || m.active_conns_no_host()}:{db.port || defaultDbPort(db.engine)}/{db.database || m.active_conns_no_db()}
										{:else}
											{db.filePath || m.active_conns_no_file()}
										{/if}
									</span>
									{#if db.via && dbProfile.capabilities.requiresNetwork}
										<span class="truncate">{m.active_conns_via({ name: sshName(db.via) })}</span>
									{/if}
								</div>
							</div>

							<div class="flex flex-none items-center gap-1">
								{#if isLive}
									<Button
										size="sm"
										disabled={isReconnecting || isDisconnecting || isDisconnectingAll}
										onclick={() => handleReconnectDb(db.id)}
									>
										<PhIcon
											name="arrows-clockwise"
											size={13}
											class={isReconnecting ? 'animate-spin' : ''}
										/>
										<span>{isReconnecting ? m.active_conns_reconnecting() : m.active_conns_reconnect()}</span>
									</Button>
									<Button
										variant="ghost"
										size="sm"
										danger
										disabled={isDisconnecting || isReconnecting || isDisconnectingAll}
										onclick={() => handleDisconnectDb(db.id, db.name)}
									>
										<PhIcon name="power" size={13} />
										<span>{isDisconnecting ? m.active_conns_disconnecting() : m.active_conns_disconnect()}</span>
									</Button>
								{:else}
									<Button
										size="sm"
										disabled={isConnecting || isDisconnectingAll || !canConnect}
										onclick={() => handleConnectDb(db.id, db.database)}
									>
										<PhIcon name="plug" size={13} />
										<span>{isConnecting ? m.active_conns_connecting() : m.active_conns_connect()}</span>
									</Button>
								{/if}
								<Button
									variant="ghost"
									size="sm"
									iconOnly
									aria-label={m.active_conns_edit_in_settings_aria({ name: db.name })}
									tooltip={m.active_conns_edit_in_settings()}
									onclick={() => openInSettings(db.id)}
								>
									<PhIcon name="sliders" size={14} />
								</Button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		{:else if store.sshConnections.length === 0}
			<EmptyState
				title={m.active_conns_no_ssh_title()}
				description={m.active_conns_no_ssh_desc()}
			>
				<Button size="sm" variant="primary" onclick={() => openInSettings()}>
					<span>{m.active_conns_add_in_settings()}</span>
				</Button>
			</EmptyState>
		{:else if sortedSsh.length === 0}
			<EmptyState compact description={m.active_conns_no_ssh_match()}>
				<Button size="sm" onclick={() => (search = '')}>{m.active_conns_clear_filter()}</Button>
			</EmptyState>
		{:else}
			<div class="divide-y divide-line rounded-r2 bg-field px-3.5">
				{#each sortedSsh as ssh (ssh.id)}
					{@const session = sshSessionById.get(ssh.id)}
					{@const isLive = Boolean(session)}
					{@const isBusy = busyId === `ssh:${ssh.id}`}
					<div class="py-3">
						<div class="flex flex-wrap items-center justify-between gap-3">
							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center gap-2">
									<PhIcon
										name="terminal-window"
										size={14}
										class="shrink-0 {isLive ? 'text-acc' : 'text-ink-subtle'}"
									/>
									<span class="truncate text-[13px] font-medium text-ink-strong">{ssh.name}</span>
									{#if session && session.tunnels.length > 0}
										<span class="rounded-r1 bg-sheet px-1.5 py-0.5 font-mono text-method tabular-nums text-ink-muted">
											{session.tunnels.length} tunnel{session.tunnels.length === 1 ? '' : 's'}
										</span>
									{/if}
								</div>
								<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-4 font-mono text-xs tabular-nums text-ink-muted">
									<span class="truncate">
										{ssh.user ? `${ssh.user}@` : ''}{ssh.host || '(no host)'}:{ssh.port || '22'}
									</span>
									{#if ssh.via}
										<span class="truncate">via {sshName(ssh.via)}</span>
									{/if}
									{#if session}
										<span>since {formatTime(session.connectedAt)}</span>
									{/if}
								</div>
							</div>

							<div class="flex flex-none items-center gap-1">
								{#if isLive}
									<Button
										variant="ghost"
										size="sm"
										danger
										disabled={isBusy || isDisconnectingAll}
										onclick={() => handleDisconnectSsh(ssh.id, ssh.name)}
									>
										<PhIcon name="power" size={13} />
										<span>{isBusy ? 'Disconnecting…' : 'Disconnect'}</span>
									</Button>
								{:else}
									<Button
										size="sm"
										disabled={isBusy || isDisconnectingAll || !ssh.host}
										onclick={() => handleConnectSsh(ssh.id)}
									>
										<PhIcon name="plug" size={13} />
										<span>{isBusy ? 'Connecting…' : 'Connect'}</span>
									</Button>
								{/if}
								<Button
									variant="ghost"
									size="sm"
									iconOnly
									aria-label="Edit {ssh.name} in Settings"
									tooltip="Edit in Settings"
									onclick={() => openInSettings(ssh.id)}
								>
									<PhIcon name="sliders" size={14} />
								</Button>
							</div>
						</div>

						{#if session && session.tunnels.length > 0}
							<div class="mt-2.5 flex flex-col gap-1.5 pl-4">
								{#each session.tunnels as tunnel (tunnel.key)}
									{@const tunnelBusy =
										busyId === `tunnel:${session.connectionId}:${tunnel.targetHost}:${tunnel.targetPort}`}
									<div class="flex flex-wrap items-center justify-between gap-2 rounded-r1 bg-sheet px-2.5 py-1.5 text-xs shadow-elev-s">
										<span class="min-w-0 truncate font-mono tabular-nums text-ink">
											{tunnel.localHost}:{tunnel.localPort} → {tunnel.targetHost}:{tunnel.targetPort}
											<span class="ml-2 text-ink-muted">
												{tunnel.openSockets} socket{tunnel.openSockets === 1 ? '' : 's'}
											</span>
										</span>
										<Button
											variant="ghost"
											size="xs"
											danger
											disabled={tunnelBusy || isDisconnectingAll}
											onclick={() =>
												handleCloseTunnel(
													session.connectionId,
													tunnel.targetHost,
													tunnel.targetPort
												)}
										>
											<PhIcon name="x" size={12} />
											<span>{tunnelBusy ? 'Closing…' : 'Close tunnel'}</span>
										</Button>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</Modal>
