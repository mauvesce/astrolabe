<script lang="ts">
	import { onMount } from 'svelte';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		McpApiKey,
		McpConfig,
		McpEntrypoint,
		McpExportDelivery,
		McpServiceExposure,
		McpServiceId,
		McpTransport
	} from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		Checkbox,
		EmptyState,
		Field,
		Input,
		SegmentedControl,
		SidebarItem,
		Textarea,
		ToggleChip,
		type SegmentedItem
	} from './ui';
	import { NOTICE_IN, NOTICE_OUT, PANEL_IN, PANEL_OUT, subtleShift } from './ui/transitions';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	interface ServiceMeta {
		id: McpServiceId;
		label: string;
		scopeLabel: string;
		emptyLabel: string;
		note?: string;
	}

	const SERVICES: ServiceMeta[] = [
		{
			id: 'database',
			label: 'Databases',
			scopeLabel: 'workspaces',
			emptyLabel: 'No database workspaces yet.'
		},
		{
			id: 'ssh',
			label: 'SSH shell',
			scopeLabel: 'servers',
			emptyLabel: 'No SSH connections configured.',
			note: 'LLM is instructed to open a shell only when explicitly requested.'
		},
		{
			id: 'sync',
			label: 'Sync',
			scopeLabel: 'workspaces',
			emptyLabel: 'No sync workspaces yet.'
		},
		{
			id: 'api',
			label: 'APIs',
			scopeLabel: 'APIs',
			emptyLabel: 'No APIs configured yet.'
		}
	];

	const transportItems: SegmentedItem[] = [
		{ id: 'streamable-http', label: 'Streamable HTTP' },
		{ id: 'sse', label: 'SSE' }
	];

	const exportDeliveryItems: SegmentedItem[] = [
		{ id: 'temp-path', label: 'Temp file path' },
		{ id: 'output-dir', label: 'Output folder' },
		{ id: 'inline-base64', label: 'Inline base64' }
	];

	function defaultServices(): McpServiceExposure[] {
		return SERVICES.map((svc) => ({
			serviceId: svc.id,
			enabled: false,
			workspaceIds: []
		}));
	}

	let config = $state<McpConfig>({
		enabled: false,
		transport: 'streamable-http',
		port: '24000',
		handshake: {
			serverName: 'astrolabe',
			version: '0.1.0',
			description: 'Astrolabe - Tools to query databases, open ssh shells, and consume APIs'
		},
		sshLimits: {
			idleTimeoutMinutes: 10,
			maxConcurrentSessions: 3
		},
		exportSettings: {
			delivery: 'temp-path',
			outputDir: ''
		},
		entrypoints: []
	});

	interface McpRuntimeStatus {
		running: boolean;
		port: number | null;
		transport: McpTransport;
		error?: string;
	}

	let loading = $state<boolean>(true);
	let runtimeStatus = $state<McpRuntimeStatus | null>(null);
	let selectedId = $state<'__server__' | string>('__server__');

	let newKeyLabel = $state<string>('');
	let issuingKey = $state<boolean>(false);
	let newlyIssuedSecret = $state<{ entrypointId: string; label: string; secret: string } | null>(null);
	let copiedSecret = $state<boolean>(false);
	let copiedUrl = $state<boolean>(false);
	let copiedSnippet = $state<boolean>(false);

	let selectedEntrypoint = $derived(
		selectedId === '__server__'
			? undefined
			: config.entrypoints.find((ep) => ep.id === selectedId)
	);

	function scopeItemsForService(serviceId: McpServiceId): Array<{ id: string; name: string }> {
		if (serviceId === 'database') {
			return store.data.exportWorkspaces.map((w) => ({ id: w.id, name: w.name }));
		}
		if (serviceId === 'ssh') {
			return store.sshConnections.map((c) => ({ id: c.id, name: c.name || c.host || c.id }));
		}
		if (serviceId === 'sync') {
			return store.data.syncWorkspaces.map((w) => ({ id: w.id, name: w.name }));
		}
		if (serviceId === 'api') {
			return store.data.apis.map((a) => ({ id: a.id, name: a.name }));
		}
		return [];
	}

	function getServiceExposure(ep: McpEntrypoint, serviceId: McpServiceId): McpServiceExposure {
		let found = ep.services.find((s) => s.serviceId === serviceId);
		if (!found) {
			found = { serviceId, enabled: false, workspaceIds: [] };
			ep.services.push(found);
		}
		return found;
	}

	function formatEntrypointUrl(ep: McpEntrypoint): string {
		const port = config.port.trim() || '4310';
		const rawPath = ep.path.trim() || '/mcp';
		const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
		return `http://127.0.0.1:${port}${path}`;
	}

	let persistTimer: ReturnType<typeof setTimeout> | null = null;
	async function flushPersist() {
		if (persistTimer) {
			clearTimeout(persistTimer);
			persistTimer = null;
		}
		try {
			const res = await fetch('/api/mcp', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(config)
			});
			if (res.ok) {
				const body = (await res.json()) as { status?: McpRuntimeStatus };
				if (body.status) runtimeStatus = body.status;
			}
		} catch {
			// ignore transient network errors
		}
	}

	function schedulePersist() {
		if (persistTimer) clearTimeout(persistTimer);
		persistTimer = setTimeout(() => {
			persistTimer = null;
			void flushPersist();
		}, 220);
	}

	onMount(async () => {
		try {
			const res = await fetch('/api/mcp');
			if (res.ok) {
				const body = (await res.json()) as { config?: McpConfig; status?: McpRuntimeStatus };
				if (body.config) {
					config = body.config;
				}
				if (body.status) {
					runtimeStatus = body.status;
				}
			}
		} catch {
			// Keep defaults
		} finally {
			loading = false;
		}
	});

	function addEntrypoint() {
		const num = config.entrypoints.length + 1;
		const next: McpEntrypoint = {
			id: `ep_${uid()}`,
			name: `Entrypoint ${num}`,
			enabled: true,
			readOnly: false,
			path: `/mcp/${num === 1 ? 'default' : `env-${num}`}`,
			services: defaultServices(),
			keys: []
		};
		config.entrypoints.push(next);
		selectedId = next.id;
		schedulePersist();
	}

	function deleteEntrypoint(id: string) {
		config.entrypoints = config.entrypoints.filter((ep) => ep.id !== id);
		if (selectedId === id) {
			selectedId = config.entrypoints[0]?.id ?? '__server__';
		}
		if (newlyIssuedSecret?.entrypointId === id) {
			newlyIssuedSecret = null;
		}
		schedulePersist();
	}

	function toggleScopeItem(ep: McpEntrypoint, serviceId: McpServiceId, itemId: string) {
		const exp = getServiceExposure(ep, serviceId);
		if (exp.workspaceIds.includes(itemId)) {
			exp.workspaceIds = exp.workspaceIds.filter((id) => id !== itemId);
		} else {
			exp.workspaceIds = [...exp.workspaceIds, itemId];
		}
		schedulePersist();
	}

	function setAllScopeItems(ep: McpEntrypoint, serviceId: McpServiceId, selectAll: boolean) {
		const exp = getServiceExposure(ep, serviceId);
		exp.workspaceIds = selectAll ? scopeItemsForService(serviceId).map((w) => w.id) : [];
		schedulePersist();
	}

	async function issueApiKey(ep: McpEntrypoint) {
		issuingKey = true;
		try {
			await flushPersist();
			const res = await fetch('/api/mcp/keys', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					entrypointId: ep.id,
					label: newKeyLabel.trim() || `Key ${ep.keys.length + 1}`
				})
			});
			const body = (await res.json()) as {
				ok?: boolean;
				key?: McpApiKey;
				secret?: string;
				status?: McpRuntimeStatus;
			};
			if (body.status) runtimeStatus = body.status;
			if (body.ok && body.key) {
				ep.keys = [body.key, ...ep.keys];
				newlyIssuedSecret = body.secret
					? { entrypointId: ep.id, label: body.key.label, secret: body.secret }
					: null;
				newKeyLabel = '';
				copiedSecret = false;
			}
		} finally {
			issuingKey = false;
		}
	}

	async function revokeApiKey(ep: McpEntrypoint, key: McpApiKey) {
		key.revokedAt = new Date().toISOString();
		await flushPersist();
		void fetch('/api/mcp/keys', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ entrypointId: ep.id, keyId: key.id, mode: 'revoke' })
		}).catch(() => {});
	}

	async function removeApiKey(ep: McpEntrypoint, keyId: string) {
		ep.keys = ep.keys.filter((k) => k.id !== keyId);
		await flushPersist();
		void fetch('/api/mcp/keys', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ entrypointId: ep.id, keyId, mode: 'delete' })
		}).catch(() => {});
	}

	function buildClientSnippet(ep: McpEntrypoint): string {
		const baseSlug = (config.handshake.serverName.trim() || 'astrolabe')
			.toLowerCase()
			.replace(/[^a-z0-9-]+/g, '-');
		const epSlug = (ep.name.trim() || ep.id)
			.toLowerCase()
			.replace(/[^a-z0-9-]+/g, '-')
			.replace(/^-|-$/g, '');
		const keyName = epSlug ? `${baseSlug}-${epSlug}` : baseSlug;
		const token =
			newlyIssuedSecret && newlyIssuedSecret.entrypointId === ep.id
				? newlyIssuedSecret.secret
				: '<YOUR_API_KEY>';
		return JSON.stringify(
			{
				mcpServers: {
					[keyName]: {
						type: config.transport === 'sse' ? 'sse' : 'http',
						url: formatEntrypointUrl(ep),
						headers: {
							Authorization: `Bearer ${token}`
						}
					}
				}
			},
			null,
			2
		);
	}

	async function copyText(text: string, target: 'url' | 'secret' | 'snippet') {
		await navigator.clipboard?.writeText(text);
		if (target === 'url') {
			copiedUrl = true;
			setTimeout(() => (copiedUrl = false), 1400);
		} else if (target === 'snippet') {
			copiedSnippet = true;
			setTimeout(() => (copiedSnippet = false), 1400);
		} else {
			copiedSecret = true;
			setTimeout(() => (copiedSecret = false), 1400);
		}
	}
</script>

<!-- Left Column: Server + Entrypoints -->
<div class="flex flex-none flex-col overflow-auto p-3 lg:w-modal-side lg:shadow-inset-right">
	<SidebarItem
		active={selectedId === '__server__'}
		onclick={() => (selectedId = '__server__')}
		class="py-1.5"
	>
		{#snippet leading()}
			<span
				class="h-2 w-2 shrink-0 rounded-full {runtimeStatus?.error
					? 'bg-method-del'
					: runtimeStatus?.running
						? 'bg-method-get'
						: config.enabled
							? 'bg-method-put'
							: 'bg-ink-muted/35'}"
				aria-hidden="true"
			></span>
		{/snippet}
		<span class="block truncate">Server</span>
		<small class="block truncate font-mono text-xs font-normal tabular-nums text-ink-muted">
			{runtimeStatus?.error
				? 'Port error'
				: runtimeStatus?.running
					? `127.0.0.1:${runtimeStatus.port}`
					: config.enabled
						? `localhost:${config.port || '4310'}`
						: 'Disabled'}
		</small>
	</SidebarItem>

	<div class="mt-3 flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-2 text-xs font-semibold text-ink-muted shadow-inset-top">
		<span>Entrypoints</span>
		<Button
			variant="ghost"
			iconOnly
			aria-label="New entrypoint"
			tooltip="New entrypoint"
			onclick={addEntrypoint}
		>
			<PhIcon name="plus" />
		</Button>
	</div>

	{#if loading}
		<div class="px-2.5 py-3 text-xs text-ink-muted">Loading…</div>
	{:else if config.entrypoints.length === 0}
		<EmptyState compact description="No entrypoints." />
	{:else}
		<div class="space-y-0.5">
			{#each config.entrypoints as ep (ep.id)}
				<SidebarItem
					active={selectedId === ep.id}
					onclick={() => (selectedId = ep.id)}
					class="py-1.5"
				>
					{#snippet leading()}
						<span
							class="h-2 w-2 shrink-0 rounded-full {config.enabled && ep.enabled
								? 'bg-method-get'
								: ep.enabled
									? 'bg-method-put'
									: 'bg-ink-muted/35'}"
							aria-hidden="true"
						></span>
					{/snippet}
					<span class="block truncate">{ep.name || 'Untitled'}</span>
					<small class="block truncate font-mono text-xs font-normal text-ink-muted">
						{ep.path || '/mcp'}{ep.readOnly ? ' · RO' : ''}
					</small>
				</SidebarItem>
			{/each}
		</div>
	{/if}
</div>

<!-- Right Column: Server Settings OR Entrypoint Editor -->
<div class="flex-1 overflow-auto p-5">
	{#if selectedId === '__server__' || !selectedEntrypoint}
		<div class="max-w-narrow space-y-6">
			<!-- Master Toggle -->
			<div class="flex items-center justify-between gap-4 pb-4 shadow-inset-line">
				<div>
					<div class="text-sm font-semibold text-ink">Share over MCP</div>
					<div class="mt-0.5 text-xs text-ink-muted">
						Listen on <code class="font-mono text-ink">127.0.0.1</code> for local AI clients.
					</div>
				</div>
				<ToggleChip
					size="sm"
					active={config.enabled}
					label={config.enabled ? 'Enabled' : 'Disabled'}
					onclick={() => {
						config.enabled = !config.enabled;
						schedulePersist();
					}}
				/>
			</div>

			{#if runtimeStatus?.error}
				<div
					in:subtleShift={NOTICE_IN}
					out:subtleShift={NOTICE_OUT}
					class="rounded-r1 bg-method-del/10 px-3 py-2 text-xs text-method-del"
				>
					Failed to start MCP server: {runtimeStatus.error}
				</div>
			{/if}

			<!-- Network & Global Transport -->
			<div class="grid grid-cols-1 gap-4 sm:grid-cols-[160px_1fr]">
				<Field label="Local port">
					<Input
						mono
						placeholder="4310"
						value={config.port}
						oninput={(e: Event) => {
							config.port = (e.currentTarget as HTMLInputElement).value;
							schedulePersist();
						}}
					/>
				</Field>

				<Field label="Transport">
					<div>
						<SegmentedControl
							items={transportItems}
							value={config.transport}
							ariaLabel="MCP transport"
							onChange={(id) => {
								config.transport = id as McpTransport;
								schedulePersist();
							}}
						/>
					</div>
				</Field>
			</div>

			<!-- Handshake -->
			<div class="space-y-3 pt-4 shadow-inset-top">
				<div class="text-xs font-semibold text-ink-muted">Handshake</div>

				<div class="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_110px]">
					<Field label="Server name">
						<Input
							mono
							placeholder="astrolabe-bench"
							value={config.handshake.serverName}
							oninput={(e: Event) => {
								config.handshake.serverName = (e.currentTarget as HTMLInputElement).value;
								schedulePersist();
							}}
						/>
					</Field>

					<Field label="Version">
						<Input
							mono
							placeholder="0.1.0"
							value={config.handshake.version}
							oninput={(e: Event) => {
								config.handshake.version = (e.currentTarget as HTMLInputElement).value;
								schedulePersist();
							}}
						/>
					</Field>
				</div>

				<Field label="Description">
					<Textarea
						rows={2}
						class="!font-sans !text-xs"
						placeholder="Short description sent during initialize…"
						value={config.handshake.description}
						oninput={(e: Event) => {
							config.handshake.description = (e.currentTarget as HTMLTextAreaElement).value;
							schedulePersist();
						}}
					/>
				</Field>
			</div>

			<!-- Runtime Guardrails: SSH Sessions & Export Delivery -->
			<div class="space-y-3 pt-4 shadow-inset-top">
				<div class="text-xs font-semibold text-ink-muted">SSH sessions</div>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Field label="Idle timeout (minutes)">
						<Input
							type="number"
							min={1}
							max={120}
							mono
							value={config.sshLimits.idleTimeoutMinutes}
							oninput={(e: Event) => {
								const v = Number((e.currentTarget as HTMLInputElement).value);
								if (Number.isFinite(v) && v >= 1) {
									config.sshLimits.idleTimeoutMinutes = Math.round(v);
									schedulePersist();
								}
							}}
						/>
					</Field>

					<Field label="Max concurrent sessions">
						<Input
							type="number"
							min={1}
							max={20}
							mono
							value={config.sshLimits.maxConcurrentSessions}
							oninput={(e: Event) => {
								const v = Number((e.currentTarget as HTMLInputElement).value);
								if (Number.isFinite(v) && v >= 1) {
									config.sshLimits.maxConcurrentSessions = Math.round(v);
									schedulePersist();
								}
							}}
						/>
					</Field>
				</div>
			</div>

			<div class="space-y-3 pt-4 shadow-inset-top">
				<div class="text-xs font-semibold text-ink-muted">Export delivery</div>
				<Field label="Default delivery when the LLM omits outputDir">
					<div>
						<SegmentedControl
							items={exportDeliveryItems}
							value={config.exportSettings.delivery}
							ariaLabel="Export delivery format"
							onChange={(id) => {
								config.exportSettings.delivery = id as McpExportDelivery;
								schedulePersist();
							}}
						/>
					</div>
				</Field>
				{#if config.exportSettings.delivery === 'output-dir'}
					<div in:subtleShift={PANEL_IN} out:subtleShift={PANEL_OUT}>
						<Field label="Output folder">
							<Input
								mono
								placeholder="/path/to/exports"
								value={config.exportSettings.outputDir}
								oninput={(e: Event) => {
									config.exportSettings.outputDir = (e.currentTarget as HTMLInputElement).value;
									schedulePersist();
								}}
							/>
						</Field>
					</div>
				{/if}
			</div>
		</div>
	{:else}
		{@const ep = selectedEntrypoint}
		<div class="max-w-narrow space-y-6">
			<!-- Header -->
			<div class="flex items-center gap-2">
				<Input
					variant="title"
					size="lg"
					class="-ml-2 flex-1"
					aria-label="Entrypoint name"
					placeholder="Entrypoint name"
					value={ep.name}
					oninput={(e: Event) => {
						ep.name = (e.currentTarget as HTMLInputElement).value;
						schedulePersist();
					}}
				/>

				<ToggleChip
					size="sm"
					active={ep.readOnly}
					label="Read-only"
					tooltip={ep.readOnly
						? 'Read-only: blocks write queries, imports, sync pushes, and mutations'
						: 'Allow read and write tools on this entrypoint'}
					onclick={() => {
						ep.readOnly = !ep.readOnly;
						schedulePersist();
					}}
				/>

				<ToggleChip
					size="sm"
					active={ep.enabled}
					label={ep.enabled ? 'Enabled' : 'Disabled'}
					onclick={() => {
						ep.enabled = !ep.enabled;
						schedulePersist();
					}}
				/>

				<Button
					variant="ghost"
					iconOnly
					danger
					aria-label="Delete entrypoint"
					tooltip="Delete entrypoint"
					onclick={() => deleteEntrypoint(ep.id)}
				>
					<PhIcon name="trash" />
				</Button>
			</div>

			<!-- Path -->
			<Field label="Endpoint path">
				<div class="flex items-center gap-1.5">
					<div class="flex h-8 min-w-0 flex-1 items-center rounded-r1 bg-field pl-2.5 pr-1 shadow-inset-field transition-[box-shadow,background-color] hover:bg-field-hover focus-within:shadow-inset-focus">
						<span class="shrink-0 select-none font-mono text-xs tabular-nums text-ink-muted">
							http://127.0.0.1:{config.port.trim() || '4310'}
						</span>
						<input
							type="text"
							aria-label="Entrypoint path"
							placeholder="/mcp/dev"
							autocomplete="off"
							spellcheck={false}
							class="h-full min-w-0 flex-1 border-0 bg-transparent px-0.5 font-mono text-xs text-ink focus:outline-none"
							value={ep.path}
							oninput={(e: Event) => {
								ep.path = (e.currentTarget as HTMLInputElement).value;
								schedulePersist();
							}}
						/>
					</div>
					<Button
						variant="ghost"
						iconOnly
						aria-label="Copy endpoint URL"
						tooltip={copiedUrl ? 'Copied' : 'Copy URL'}
						onclick={() => void copyText(formatEntrypointUrl(ep), 'url')}
					>
						<PhIcon
							name="copy"
							activeName="check"
							active={copiedUrl}
							size={15}
							class={copiedUrl ? 'text-method-get' : ''}
						/>
					</Button>
					<Button
						variant="ghost"
						size="sm"
						tooltip={copiedSnippet ? 'Copied MCP JSON snippet' : 'Copy mcpServers JSON config for Claude / Cursor'}
						onclick={() => void copyText(buildClientSnippet(ep), 'snippet')}
					>
						<PhIcon
							name="code"
							activeName="check"
							active={copiedSnippet}
							size={14}
							class={copiedSnippet ? 'text-method-get' : ''}
						/>
						<span>{copiedSnippet ? 'Copied' : 'MCP JSON'}</span>
					</Button>
				</div>
			</Field>

			<!-- Exposed Services (clean flat list, no nested cards) -->
			<div class="space-y-2 pt-4 shadow-inset-top">
				<div class="text-xs font-semibold text-ink-muted">Exposed services</div>

				<div class="divide-y divide-line">
					{#each SERVICES as svc (svc.id)}
						{@const exposure = getServiceExposure(ep, svc.id)}
						{@const items = scopeItemsForService(svc.id)}
						<div class="py-2.5">
							<div class="flex items-center justify-between gap-3">
								<Checkbox
									checked={exposure.enabled}
									label={svc.label}
									class="text-xs font-medium text-ink"
									onChange={(checked) => {
										exposure.enabled = checked;
										schedulePersist();
									}}
								/>
								{#if exposure.enabled}
									<div class="flex items-center gap-2 text-xs text-ink-muted">
										<span class="font-mono tabular-nums">
											{exposure.workspaceIds.length}/{items.length} {svc.scopeLabel}
										</span>
										{#if items.length > 0}
											<button
												type="button"
												class="border-0 bg-transparent p-0 text-xs text-ink-muted hover:text-ink"
												onclick={() => setAllScopeItems(ep, svc.id, true)}
											>
												All
											</button>
											<button
												type="button"
												class="border-0 bg-transparent p-0 text-xs text-ink-muted hover:text-ink"
												onclick={() => setAllScopeItems(ep, svc.id, false)}
											>
												None
											</button>
										{/if}
									</div>
								{/if}
							</div>

							{#if exposure.enabled}
								<div
									in:subtleShift={PANEL_IN}
									out:subtleShift={PANEL_OUT}
									class="pl-5 pt-2"
								>
									{#if svc.note}
										<p class="mb-2 mt-0 text-pretty text-xs text-ink-muted">{svc.note}</p>
									{/if}
									{#if items.length === 0}
										<div class="text-xs text-ink-muted">{svc.emptyLabel}</div>
									{:else}
										<div class="flex flex-wrap gap-1.5">
											{#each items as item (item.id)}
												<ToggleChip
													size="xs"
													active={exposure.workspaceIds.includes(item.id)}
													label={item.name}
													onclick={() => toggleScopeItem(ep, svc.id, item.id)}
												/>
											{/each}
										</div>
									{/if}
								</div>
							{/if}
						</div>
					{/each}
				</div>
			</div>

			<!-- API Keys -->
			<div class="space-y-3 pt-4 shadow-inset-top">
				<div>
					<div class="text-xs font-semibold text-ink-muted">API keys</div>
					<p class="mb-0 mt-0.5 text-pretty text-xs text-ink-muted">
						Authenticate access to this entrypoint. Create another entrypoint for a different scope.
					</p>
				</div>

				<form
					class="flex items-center gap-2"
					onsubmit={(e) => {
						e.preventDefault();
						void issueApiKey(ep);
					}}
				>
					<Input
						class="flex-1"
						placeholder="Key label (e.g. Claude Desktop)"
						aria-label="New API key label"
						bind:value={newKeyLabel}
					/>
					<Button type="submit" disabled={issuingKey}>
						<PhIcon name="key" size={14} />
						<span>{issuingKey ? 'Creating…' : 'Create key'}</span>
					</Button>
				</form>

				{#if newlyIssuedSecret && newlyIssuedSecret.entrypointId === ep.id}
					<div
						in:subtleShift={NOTICE_IN}
						out:subtleShift={NOTICE_OUT}
						class="flex items-center gap-2 rounded-r1 bg-field px-2.5 py-2 text-xs shadow-elev-s"
					>
						<span class="min-w-0 flex-1 select-all truncate font-mono text-ink">
							{newlyIssuedSecret.secret}
						</span>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Copy secret"
							tooltip={copiedSecret ? 'Copied' : 'Copy secret'}
							onclick={() => newlyIssuedSecret && void copyText(newlyIssuedSecret.secret, 'secret')}
						>
							<PhIcon
								name="copy"
								activeName="check"
								active={copiedSecret}
								size={13}
								class={copiedSecret ? 'text-method-get' : ''}
							/>
						</Button>
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label="Dismiss secret"
							onclick={() => (newlyIssuedSecret = null)}
						>
							<PhIcon name="x" size={12} />
						</Button>
					</div>
				{/if}

				{#if ep.keys.length > 0}
					<div class="divide-y divide-line">
						{#each ep.keys as key (key.id)}
							{@const isRevoked = Boolean(key.revokedAt)}
							<div class="flex items-center justify-between gap-2 py-2 text-xs">
								<div class="flex min-w-0 items-center gap-2">
									<span class="truncate font-medium {isRevoked ? 'text-ink-muted line-through' : 'text-ink'}">
										{key.label}
									</span>
									<span class="shrink-0 font-mono text-method text-ink-muted">{key.prefix}</span>
									{#if isRevoked}
										<span class="shrink-0 font-mono text-method text-danger">Revoked</span>
									{/if}
								</div>

								{#if !isRevoked}
									<Button
										variant="ghost"
										size="xs"
										danger
										onclick={() => void revokeApiKey(ep, key)}
									>
										Revoke
									</Button>
								{:else}
									<Button
										variant="ghost"
										size="xs"
										iconOnly
										aria-label="Remove revoked key"
										onclick={() => void removeApiKey(ep, key.id)}
									>
										<PhIcon name="x" size={12} />
									</Button>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>
