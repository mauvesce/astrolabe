<script lang="ts">
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { UserTheme } from '$lib/types/theme';
	import type {
		DbConnection,
		SettingsSection,
		SqlEngine,
		SshAuthMethod,
		SshConnection
	} from '$lib/types/workspace';
	import { exportThemeJson, getThemeSwatches } from '$lib/utils/themes';
	import KeybindsSettingsPanel from './KeybindsSettingsPanel.svelte';
	import McpSettingsPanel from './McpSettingsPanel.svelte';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		ConfirmModal,
		EmptyState,
		Field,
		Input,
		Modal,
		ProgressBar,
		SegmentedControl,
		Select,
		SidebarItem,
		StatusNotice,
		type SegmentedItem,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
		onClose: () => void;
	}

	let { store, onClose }: Props = $props();

	let connTab = $state<'db' | 'ssh'>('db');
	let draftConnId = $state<string>('');
	let renameIdError = $state<string>('');
	let pickingDataDir = $state<boolean>(false);
	let dataDirNotice = $state<string>('');
	let dataDirError = $state<string>('');
	let themeFileInput = $state<HTMLInputElement | null>(null);
	let themeNotice = $state<string>('');
	let themeError = $state<string>('');
	let reloadingThemes = $state<boolean>(false);
	let pendingDeleteTheme = $state<UserTheme | null>(null);
	let deletingTheme = $state<boolean>(false);
	let fontSaveTimer: ReturnType<typeof setTimeout> | null = null;

	function scheduleFontPersist() {
		if (fontSaveTimer) clearTimeout(fontSaveTimer);
		fontSaveTimer = setTimeout(() => {
			fontSaveTimer = null;
			void store.persistSettings();
		}, 350);
	}

	function flushFontPersist() {
		if (fontSaveTimer) {
			clearTimeout(fontSaveTimer);
			fontSaveTimer = null;
		}
		void store.persistSettings();
	}

	let selectedConn = $derived(store.data.connections.find((c) => c.id === store.connSel));
	let filteredConns = $derived(
		store.data.connections.filter((c) => c.type === connTab)
	);
	let sshOptions = $derived(
		store.sshConnections.filter((c) => c.id !== selectedConn?.id)
	);

	function wouldCreateSshCycle(sourceId: string, candidateViaId: string): boolean {
		const byId = new Map(store.sshConnections.map((c) => [c.id, c]));
		const visited = new Set<string>([sourceId]);
		let cursor: string | undefined = candidateViaId;
		while (cursor) {
			if (visited.has(cursor)) return true;
			visited.add(cursor);
			cursor = byId.get(cursor)?.via;
		}
		return false;
	}

	let jumpSshOptions = $derived(
		selectedConn?.type === 'ssh'
			? store.sshConnections.filter(
					(c) => c.id !== selectedConn.id && !wouldCreateSshCycle(selectedConn.id, c.id)
				)
			: []
	);

	let jumpHostSelectOptions = $derived<SelectOption[]>([
		{ value: '', label: 'Direct (no jump host)' },
		...jumpSshOptions.map((ssh) => ({
			value: ssh.id,
			label: `Through ${ssh.name} (${ssh.user ? `${ssh.user}@` : ''}${ssh.host || ssh.id})`,
			keywords: `${ssh.name} ${ssh.user} ${ssh.host}`
		}))
	]);

	let dbTunnelSelectOptions = $derived<SelectOption[]>([
		{ value: '', label: 'Direct, no SSH' },
		...sshOptions.map((ssh) => ({
			value: ssh.id,
			label: `Through ${ssh.name}`,
			keywords: `${ssh.name} ${ssh.host} ${ssh.user}`
		}))
	]);

	const dbEngineOptions: SelectOption[] = [
		{ value: 'postgres', label: 'postgres', mono: true },
		{ value: 'mysql', label: 'mysql', mono: true },
		{ value: 'mssql', label: 'mssql', mono: true }
	];

	function sshJumpRoute(conn: SshConnection): string {
		const byId = new Map(store.sshConnections.map((c) => [c.id, c]));
		const hops: string[] = [];
		const seen = new Set<string>([conn.id]);
		let cursor = conn.via;
		while (cursor && !seen.has(cursor)) {
			seen.add(cursor);
			const parent = byId.get(cursor);
			if (!parent) {
				hops.push(cursor);
				break;
			}
			hops.push(parent.name || parent.id);
			cursor = parent.via;
		}
		return [...hops.reverse(), conn.name || conn.host || conn.id].join(' → ');
	}

	function sshNameById(id?: string): string {
		if (!id) return '';
		const found = store.sshConnections.find((c) => c.id === id);
		return found?.name || id;
	}

	$effect(() => {
		if (selectedConn) {
			draftConnId = selectedConn.id;
			renameIdError = '';
			if (selectedConn.type !== connTab) {
				connTab = selectedConn.type;
			}
		} else {
			draftConnId = '';
			renameIdError = '';
		}
	});

	async function commitConnectionId() {
		if (!selectedConn) return;
		const trimmed = draftConnId.trim();
		if (!trimmed) {
			draftConnId = selectedConn.id;
			return;
		}
		if (trimmed === selectedConn.id) return;
		renameIdError = '';
		try {
			await store.renameConnectionId(selectedConn.id, trimmed);
		} catch (err) {
			renameIdError = err instanceof Error ? err.message : 'Failed to rename connection ID';
			draftConnId = selectedConn.id;
		}
	}

	const navItems: Array<{ id: SettingsSection; label: string; icon: string }> = [
		{ id: 'connections', label: 'Connections', icon: 'plugs-connected' },
		{ id: 'mcp', label: 'MCP', icon: 'cpu' },
		{ id: 'keybinds', label: 'Keybinds', icon: 'keyboard' },
		{ id: 'general', label: 'General', icon: 'sliders-horizontal' }
	];

	const connTabItems: SegmentedItem[] = [
		{ id: 'db', label: 'Databases' },
		{ id: 'ssh', label: 'SSH' }
	];

	const sshAuthItems: SegmentedItem[] = [
		{ id: 'key', label: 'Key file' },
		{ id: 'password', label: 'Password' }
	];

	async function handleImportThemeFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		themeError = '';
		themeNotice = '';
		try {
			const text = await file.text();
			const parsed = JSON.parse(text) as unknown;
			const result = await store.saveCustomTheme(parsed);
			if (!result.ok || !result.theme) {
				themeError = result.error || 'Failed to import theme.';
				return;
			}
			await store.setCustomTheme(result.theme.id);
			themeNotice = `Imported and applied "${result.theme.name}".`;
		} catch (err) {
			themeError = err instanceof Error ? err.message : 'Invalid JSON file.';
		}
	}

	async function handleReloadThemes() {
		reloadingThemes = true;
		themeError = '';
		themeNotice = '';
		try {
			const res = await store.refreshThemes();
			if (res.ok) {
				themeNotice = 'Reloaded themes from disk.';
			} else {
				themeError = res.error || 'Failed to reload themes.';
			}
		} finally {
			reloadingThemes = false;
		}
	}

	async function handleSelectTheme(theme: UserTheme) {
		themeNotice = '';
		themeError = '';
		const res = await store.setCustomTheme(theme.id);
		if (!res.ok) {
			themeError = res.error || `Failed to apply "${theme.name}".`;
		}
	}

	function openThemeEditor(mode: 'create' | 'edit', theme: UserTheme | null) {
		themeNotice = '';
		themeError = '';
		onClose();
		setTimeout(() => {
			store.themeEditor = { mode, theme, returnToSettings: true };
		}, 90);
	}

	function handleExportTheme(theme: UserTheme) {
		const json = exportThemeJson(theme);
		const blob = new Blob([json], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${theme.id}.json`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(url);
	}

	async function confirmDeleteTheme() {
		const target = pendingDeleteTheme;
		if (!target) return;
		deletingTheme = true;
		themeError = '';
		themeNotice = '';
		try {
			const res = await store.deleteCustomTheme(target.id);
			if (!res.ok) {
				themeError = res.error || 'Failed to delete theme.';
			} else {
				themeNotice = `Deleted "${target.name}".`;
			}
		} finally {
			deletingTheme = false;
			pendingDeleteTheme = null;
		}
	}

	async function browseDataDir() {
		pickingDataDir = true;
		dataDirError = '';
		dataDirNotice = '';
		try {
			const res = await fetch('/api/workspace/pick-directory', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{}'
			});
			const raw = await res.text();
			let body: { path?: string | null; cancelled?: boolean; error?: string } = {};
			try {
				body = raw ? (JSON.parse(raw) as typeof body) : {};
			} catch {
				body = { error: raw.trim() || `Folder picker failed (HTTP ${res.status}).` };
			}
			if (body.error) {
				dataDirError = body.error;
			} else if (!res.ok) {
				dataDirError = `Folder picker failed (HTTP ${res.status}).`;
			} else if (body.path) {
				const result = await store.setWorkspaceDirectory(body.path);
				if (result.ok) {
					dataDirNotice = 'Workspace directory updated.';
				} else {
					dataDirError = result.error || 'Failed to update workspace directory.';
				}
			}
		} catch (err) {
			dataDirError = err instanceof Error ? err.message : 'Failed to open folder picker.';
		} finally {
			pickingDataDir = false;
		}
	}

	async function applyDataDir() {
		dataDirError = '';
		dataDirNotice = '';
		const result = await store.setWorkspaceDirectory(store.data.settings.dataDir);
		if (result.ok) {
			dataDirNotice = 'Workspace directory updated.';
		} else {
			dataDirError = result.error || 'Failed to update workspace directory.';
		}
	}

	function createConnection(type: 'ssh' | 'db') {
		const id = `${type}_${uid()}`;
		const conn: SshConnection | DbConnection =
			type === 'ssh'
				? {
						id,
						type: 'ssh',
						name: 'New SSH connection',
						host: '',
						port: '22',
						user: '',
						authMethod: 'key',
						privateKeyPath: '',
						passphrase: '',
						password: ''
					}
				: {
						id,
						type: 'db',
						name: 'New database',
						engine: 'postgres',
						host: '',
						port: '5432',
						database: '',
						user: '',
						password: '',
						via: ''
					};
		store.data.connections.push(conn);
		store.connSel = id;
		void store.persistConnection(conn);
	}
</script>

<Modal
	open={true}
	{onClose}
	size="lg"
	showClose={false}
	closeOnEscape={!pendingDeleteTheme}
	closeOnBackdrop={!pendingDeleteTheme}
	ariaLabel="Settings"
	class="lg:flex-row"
>
	<!-- Modal Left Nav -->
	<nav
		aria-label="Settings sections"
		class="flex flex-none flex-row gap-0.5 overflow-auto bg-canvas p-2 lg:w-modal-nav lg:flex-col"
	>
		<div class="hidden px-2.5 pb-2.5 pt-2 text-sm font-semibold tracking-tight lg:block">
			Settings
		</div>

		{#each navItems as item (item.id)}
			{@const isActive = store.settingsSection === item.id}
			<button
				type="button"
				aria-current={isActive ? 'page' : undefined}
				class="flex min-h-8 items-center gap-2 whitespace-nowrap rounded-r1 px-2.5 text-left text-xs transition-[background-color,color,transform] duration-150 ease-ui active:scale-[0.98] {isActive
					? 'bg-sel font-medium text-ink'
					: 'text-ink-muted hover:bg-hover hover:text-ink'}"
				onclick={() => (store.settingsSection = item.id)}
			>
				<PhIcon name={item.icon} active={isActive} size={15} class="shrink-0" />
				<span class="flex-1">{item.label}</span>
				{#if item.id === 'general' && store.updater.hasUpdate}
					<span
						class="rounded-[5px] bg-acc-soft px-1.5 py-px font-mono text-[10px] font-medium text-acc"
						aria-label="Update available"
					>New</span>
				{/if}
			</button>
		{/each}

		<span class="flex-1"></span>

		<div class="hidden pt-2 shadow-inset-top lg:block">
			<button
				type="button"
				class="flex min-h-8 w-full items-center gap-2 whitespace-nowrap rounded-r1 px-2.5 text-left text-xs text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.98]"
				onclick={onClose}
			>
				<PhIcon name="x" size={14} class="shrink-0" />
				<span>Close</span>
			</button>
		</div>
		<button
			type="button"
			class="flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-r1 px-2.5 text-left text-xs text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.98] lg:hidden"
			onclick={onClose}
		>
			<PhIcon name="x" size={14} class="shrink-0" />
			<span>Close</span>
		</button>
	</nav>

	<!-- Modal Body -->
	<div class="flex min-w-0 flex-1 flex-col overflow-auto lg:flex-row">
		{#if store.settingsSection === 'connections'}
			<div class="flex-none overflow-auto p-3 lg:w-modal-side lg:shadow-inset-right">
				<div class="flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-1 text-xs font-semibold text-ink-muted">
					<span>Connections</span>
					<Button
						variant="ghost"
						iconOnly
						aria-label={connTab === 'db' ? 'New database connection' : 'New SSH connection'}
						tooltip={connTab === 'db' ? 'New database connection' : 'New SSH connection'}
						onclick={() => createConnection(connTab)}
					>
						<PhIcon name="plus" />
					</Button>
				</div>

				<SegmentedControl
					items={connTabItems}
					value={connTab}
					size="md"
					fill
					role="tablist"
					ariaLabel="Connection types"
					class="mb-2"
					onChange={(id) => {
						connTab = id as 'db' | 'ssh';
						if (id === 'db' && selectedConn?.type !== 'db') {
							store.connSel = store.dbConnections[0]?.id || '';
						} else if (id === 'ssh' && selectedConn?.type !== 'ssh') {
							store.connSel = store.sshConnections[0]?.id || '';
						}
					}}
				/>

				{#each filteredConns as conn (conn.id)}
					<SidebarItem
						active={conn.id === store.connSel}
						onclick={() => (store.connSel = conn.id)}
						class="py-1.5"
					>
						<span class="block truncate">{conn.name}</span>
						<small class="block truncate font-mono text-xs font-normal text-ink-muted">
							{conn.id}{conn.type === 'ssh' && conn.via ? ` · via ${sshNameById(conn.via)}` : ''}
						</small>
					</SidebarItem>
				{:else}
					<EmptyState
						compact
						description={`No ${connTab === 'db' ? 'database' : 'SSH'} connections yet.`}
					/>
				{/each}
			</div>

			<div class="flex-1 overflow-auto p-5">
				{#if selectedConn}
					<div class="max-w-narrow">
						<div class="flex items-center gap-2 pb-3">
							<Input
								variant="title"
								size="lg"
								class="-ml-2 flex-1"
								aria-label="Connection name"
								value={selectedConn.name}
								oninput={(e: Event) => {
									selectedConn.name = (e.currentTarget as HTMLInputElement).value;
									store.debouncePersist(() => store.persistConnection(selectedConn));
								}}
							/>
							<Button
								variant="ghost"
								iconOnly
								aria-label="Delete connection"
								tooltip="Delete connection"
								onclick={() => store.deleteConnection(selectedConn.id)}
							>
								<PhIcon name="trash" />
							</Button>
						</div>

						<Field label="Connection ID" class="mb-3">
							<div class="flex items-center gap-2">
								<Input
									mono
									class="flex-1"
									aria-label="Connection ID"
									autocomplete="off"
									spellcheck="false"
									bind:value={draftConnId}
									onblur={commitConnectionId}
									onkeydown={(e: KeyboardEvent) => {
										if (e.key === 'Enter') {
											(e.currentTarget as HTMLInputElement).blur();
										}
									}}
								/>
								{#if draftConnId.trim() && draftConnId.trim() !== selectedConn.id}
									<Button onclick={commitConnectionId}>Apply ID</Button>
								{/if}
							</div>
							{#if renameIdError}
								<StatusNotice tone="error" compact class="mt-1.5">
									{renameIdError}
								</StatusNotice>
							{/if}
						</Field>

						{#if selectedConn.type === 'ssh'}
							<div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
								<Field label="Host" class="mb-3">
									<Input
										value={selectedConn.host}
										oninput={(e: Event) => {
											selectedConn.host = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="Port" class="mb-3">
									<Input
										mono
										value={selectedConn.port}
										oninput={(e: Event) => {
											selectedConn.port = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="User" class="mb-3">
									<Input
										value={selectedConn.user}
										oninput={(e: Event) => {
											selectedConn.user = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="Authentication" class="mb-3">
									<SegmentedControl
										items={sshAuthItems}
										value={selectedConn.authMethod || 'key'}
										ariaLabel="SSH authentication method"
										onChange={(id) => {
											selectedConn.authMethod = id as SshAuthMethod;
											void store.persistConnection(selectedConn);
										}}
									/>
								</Field>
								{#if (selectedConn.authMethod || 'key') === 'key'}
									<Field label="Private key path" class="mb-3">
										<Input
											mono
											placeholder="~/.ssh/id_ed25519"
											value={selectedConn.privateKeyPath}
											oninput={(e: Event) => {
												selectedConn.privateKeyPath = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
									<Field label="Key passphrase" hint="optional" class="mb-3">
										<Input
											type="password"
											placeholder="Leave blank if key is unencrypted"
											value={selectedConn.passphrase || ''}
											oninput={(e: Event) => {
												selectedConn.passphrase = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
								{:else}
									<Field label="Password" class="mb-3 md:col-span-2">
										<Input
											type="password"
											placeholder="SSH password"
											value={selectedConn.password || ''}
											oninput={(e: Event) => {
												selectedConn.password = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
								{/if}
							</div>

							<Field label="Jump host" class="mb-3">
								<Select
									searchable
									searchPlaceholder="Search jump hosts…"
									aria-label="Jump host"
									options={jumpHostSelectOptions}
									value={selectedConn.via || ''}
									onChange={(val) => {
										selectedConn.via = val || undefined;
										void store.persistConnection(selectedConn);
									}}
								/>
								{#if selectedConn.via}
									<div class="mt-1 truncate font-mono text-xs text-ink-muted">
										Route: {sshJumpRoute(selectedConn)}
									</div>
								{/if}
							</Field>
						{:else}
							<div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
								<Field label="Engine" class="mb-3">
									<Select
										aria-label="Database engine"
										options={dbEngineOptions}
										value={selectedConn.engine}
										onChange={(val) => {
											selectedConn.engine = val as SqlEngine;
											void store.persistConnection(selectedConn);
										}}
									/>
								</Field>
								<Field label="Host" class="mb-3">
									<Input
										value={selectedConn.host}
										oninput={(e: Event) => {
											selectedConn.host = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="Port" class="mb-3">
									<Input
										value={selectedConn.port}
										oninput={(e: Event) => {
											selectedConn.port = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="Database" class="mb-3">
									<Input
										value={selectedConn.database}
										oninput={(e: Event) => {
											selectedConn.database = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="User" class="mb-3">
									<Input
										value={selectedConn.user}
										oninput={(e: Event) => {
											selectedConn.user = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label="Password" class="mb-3">
									<Input
										type="password"
										value={selectedConn.password}
										oninput={(e: Event) => {
											selectedConn.password = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
							</div>

							<Field label="SSH tunnel" class="mb-3">
								<Select
									searchable
									searchPlaceholder="Search SSH tunnels…"
									aria-label="SSH tunnel"
									options={dbTunnelSelectOptions}
									value={selectedConn.via}
									onChange={(val) => {
										selectedConn.via = val;
										void store.persistConnection(selectedConn);
									}}
								/>
							</Field>
						{/if}
					</div>
				{:else}
					<EmptyState description="No connections yet." />
				{/if}
			</div>
		{:else if store.settingsSection === 'mcp'}
			<McpSettingsPanel {store} />
		{:else if store.settingsSection === 'keybinds'}
			<KeybindsSettingsPanel {store} />
		{:else}
			<div class="flex-1 overflow-auto p-5">
				<div class="max-w-flow divide-y divide-line">
					<!-- Appearance -->
					<section class="pb-5">
						<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
							<div>
								<div class="text-xs font-semibold text-ink">Color scheme</div>
							</div>
							<div class="flex items-center gap-1.5">
								<input
									bind:this={themeFileInput}
									type="file"
									accept=".json,application/json"
									class="hidden"
									onchange={handleImportThemeFile}
								/>
								<Button
									variant="ghost"
									size="sm"
									iconOnly
									disabled={reloadingThemes}
									onclick={handleReloadThemes}
									aria-label="Reload themes from disk"
									tooltip="Reload custom themes from disk"
								>
									<PhIcon
										name="arrows-clockwise"
										size={14}
										class={reloadingThemes ? 'animate-spin' : ''}
									/>
								</Button>
								<Button
									variant="outline"
									size="sm"
									onclick={() => themeFileInput?.click()}
								>
									<PhIcon name="upload-simple" size={14} />
									Import JSON
								</Button>
								<Button
									variant="primary"
									size="sm"
									onclick={() => openThemeEditor('create', store.activeTheme)}
								>
									<PhIcon name="plus" size={14} />
									New theme
								</Button>
							</div>
						</div>

						<div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
							{#each store.themes as theme (theme.id)}
								{@const active = store.activeTheme?.id === theme.id}
								{@const swatches = getThemeSwatches(theme)}
								<div
									class="row-reveal group flex items-center justify-between gap-2 rounded-r2 border px-3 py-2 transition-colors {active
										? 'border-acc-border bg-acc-soft'
										: 'border-line-subtle bg-recessed hover:border-line-interactive'}"
								>
									<button
										type="button"
										aria-pressed={active}
										class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
										onclick={() => handleSelectTheme(theme)}
									>
										<span
											class="flex shrink-0 items-center -space-x-1"
											aria-hidden="true"
										>
											{#each swatches as swatch, idx (idx)}
												<span
													class="h-3.5 w-3.5 rounded-full border border-line"
													style:background-color={swatch}
												></span>
											{/each}
										</span>
										<span class="min-w-0 flex-1">
											<span class="flex items-center gap-1.5">
												<span class="truncate text-xs font-medium text-ink-strong">
													{theme.name}
												</span>
												{#if !theme.builtIn}
													<span class="rounded-md bg-sel px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
														Custom
													</span>
												{/if}
											</span>
											<span class="block truncate text-[11px] text-ink-subtle">
												{theme.base === 'dark' ? 'Dark' : 'Light'}{theme.author ? ` · ${theme.author}` : ''}
											</span>
										</span>
									</button>
									<div class="flex shrink-0 items-center gap-0.5">
										<div class="row-action flex items-center gap-0.5">
											<Button
												variant="ghost"
												size="sm"
												iconOnly
												aria-label={theme.builtIn ? `Duplicate ${theme.name}` : `Edit ${theme.name}`}
												tooltip={theme.builtIn ? 'Duplicate as custom theme' : 'Edit theme'}
												onclick={() =>
													openThemeEditor(theme.builtIn ? 'create' : 'edit', theme)}
											>
												<PhIcon name={theme.builtIn ? 'copy' : 'pencil-simple'} size={14} />
											</Button>
											<Button
												variant="ghost"
												size="sm"
												iconOnly
												aria-label={`Export ${theme.name} JSON`}
												tooltip="Export JSON"
												onclick={() => handleExportTheme(theme)}
											>
												<PhIcon name="download-simple" size={14} />
											</Button>
											{#if !theme.builtIn}
												<Button
													variant="ghost"
													danger
													size="sm"
													iconOnly
													disabled={deletingTheme}
													aria-label={`Delete ${theme.name}`}
													tooltip="Delete theme"
													onclick={() => (pendingDeleteTheme = theme)}
												>
													<PhIcon name="trash" size={14} />
												</Button>
											{/if}
										</div>
									</div>
								</div>
							{/each}
						</div>

						{#if store.themesDir}
							<p class="mt-2.5 text-[11px] text-ink-subtle">
								Custom <code class="font-mono text-ink-muted">.json</code> themes are stored in
								<code class="break-all font-mono text-ink-muted">{store.themesDir}</code>.
							</p>
						{/if}
						{#if themeNotice}
							<div class="mt-2">
								<StatusNotice tone="success">{themeNotice}</StatusNotice>
							</div>
						{/if}
						{#if themeError}
							<div class="mt-2">
								<StatusNotice tone="error">{themeError}</StatusNotice>
							</div>
						{/if}
					</section>

					<!-- Typography -->
					<section class="py-5">
						<div class="mb-2 flex items-center justify-between gap-2">
							<div>
								<div class="text-xs font-semibold text-ink">Fonts</div>
								<p class="mt-0.5 text-xs text-ink-muted">
									Type any locally installed font name. Leave blank to use the bundled defaults.
								</p>
							</div>
							{#if store.data.settings.fontSans?.trim() || store.data.settings.fontMono?.trim()}
								<Button
									variant="ghost"
									size="sm"
									onclick={() => {
										store.data.settings.fontSans = '';
										store.data.settings.fontMono = '';
										flushFontPersist();
									}}
								>
									Reset
								</Button>
							{/if}
						</div>
						<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
							<Field label="UI font (Sans)">
								<Input
									size="sm"
									placeholder="Plus Jakarta Sans"
									value={store.data.settings.fontSans ?? ''}
									oninput={(e: Event) => {
										store.data.settings.fontSans = (e.currentTarget as HTMLInputElement).value;
										scheduleFontPersist();
									}}
									onblur={flushFontPersist}
									onkeydown={(e: KeyboardEvent) => {
										if (e.key === 'Enter') flushFontPersist();
									}}
								/>
							</Field>
							<Field label="Code font (Mono)">
								<Input
									size="sm"
									mono
									placeholder="JetBrains Mono"
									value={store.data.settings.fontMono ?? ''}
									oninput={(e: Event) => {
										store.data.settings.fontMono = (e.currentTarget as HTMLInputElement).value;
										scheduleFontPersist();
									}}
									onblur={flushFontPersist}
									onkeydown={(e: KeyboardEvent) => {
										if (e.key === 'Enter') flushFontPersist();
									}}
								/>
							</Field>
						</div>
					</section>

					<!-- Workspace Storage -->
					<section class="py-5">
						<div class="mb-1 text-xs font-semibold text-ink">Workspace storage</div>
						<p class="mb-3 text-xs text-ink-muted">
							APIs, saved queries, scripts, and cached state are stored as files in this directory.
						</p>
						<Field label="Workspace directory">
							<div class="flex flex-wrap items-center gap-2 sm:flex-nowrap">
								<Input
									mono
									class="min-w-0 flex-1"
									value={store.data.settings.dataDir}
									oninput={(e: Event) => {
										store.data.settings.dataDir = (e.currentTarget as HTMLInputElement).value;
										dataDirNotice = '';
										dataDirError = '';
									}}
									onkeydown={(e: KeyboardEvent) => {
										if (e.key === 'Enter') void applyDataDir();
									}}
								/>
								<div class="flex shrink-0 items-center gap-2">
									<Button
										variant="default"
										disabled={pickingDataDir}
										onclick={browseDataDir}
									>
										<PhIcon name="folder-open" />
										<span>{pickingDataDir ? 'Opening…' : 'Browse…'}</span>
									</Button>
									<Button
										variant="primary"
										disabled={!store.data.settings.dataDir.trim()}
										onclick={applyDataDir}
									>
										Apply
									</Button>
								</div>
							</div>
							{#if dataDirError}
								<StatusNotice tone="error" compact class="mt-2">
									{dataDirError}
								</StatusNotice>
							{:else if dataDirNotice}
								<StatusNotice tone="success" compact class="mt-2">
									{dataDirNotice}
								</StatusNotice>
							{/if}
						</Field>
					</section>

					<!-- Updates -->
					<section class="pt-5">
						<div class="flex flex-wrap items-start justify-between gap-3">
							<div class="min-w-0">
								<div class="flex items-center gap-2">
									<span class="text-xs font-semibold text-ink">Updates</span>
									<span class="rounded bg-field px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-muted">
										v{store.updater.state.currentVersion}
									</span>
								</div>
								<div class="mt-1 flex items-center gap-1.5 text-xs text-ink-muted">
									<PhIcon
										name={store.updater.state.phase === 'error'
											? 'warning-circle'
											: store.updater.state.phase === 'up-to-date' || store.updater.state.phase === 'ready'
												? 'check-circle'
												: store.updater.state.phase === 'checking'
													? 'arrows-clockwise'
													: 'arrow-circle-up'}
										size={14}
										class="shrink-0 {store.updater.state.phase === 'error'
											? 'text-danger'
											: store.updater.state.phase === 'up-to-date' || store.updater.state.phase === 'ready'
												? 'text-acc'
												: store.updater.state.phase === 'checking'
													? 'animate-spin text-acc'
													: store.updater.hasUpdate
														? 'text-acc'
														: 'text-ink-subtle'}"
									/>
									<span>
										{#if store.updater.state.phase === 'checking'}
											Checking GitHub releases…
										{:else if store.updater.state.phase === 'up-to-date'}
											You are running the latest version.
										{:else if store.updater.state.phase === 'downloading'}
											Downloading {store.updater.state.release?.tag}…
										{:else if store.updater.state.phase === 'ready'}
											{store.updater.state.release?.tag} ready — will install on close.
										{:else if store.updater.state.phase === 'available'}
											Update {store.updater.state.release?.tag} is available.
										{:else if store.updater.state.phase === 'error'}
											{store.updater.state.error || 'Could not check for updates.'}
										{:else}
											Checks GitHub releases automatically on launch.
										{/if}
									</span>
								</div>
							</div>

							<div class="flex shrink-0 items-center gap-1.5">
								{#if store.updater.hasUpdate}
									<Button
										variant="primary"
										size="sm"
										onclick={() => {
											onClose();
											store.updater.openModal();
										}}
									>
										<PhIcon name="arrow-circle-up" size={14} />
										<span>View update</span>
									</Button>
								{/if}
								<Button
									variant="default"
									size="sm"
									disabled={store.updater.state.phase === 'checking' ||
										store.updater.state.phase === 'downloading' ||
										store.updater.state.phase === 'installing'}
									onclick={() => void store.updater.check(false)}
								>
									<PhIcon
										name="arrows-clockwise"
										size={14}
										class={store.updater.state.phase === 'checking' ? 'animate-spin' : ''}
									/>
									<span>{store.updater.state.phase === 'checking' ? 'Checking…' : 'Check now'}</span>
								</Button>
							</div>
						</div>

						{#if store.updater.state.phase === 'downloading'}
							<div class="mt-3">
								<ProgressBar
									compact
									label={`Downloading ${store.updater.state.release?.tag || 'update'}`}
									percent={store.updater.state.totalBytes > 0 ? store.updater.state.percent : null}
								/>
							</div>
						{/if}
					</section>
				</div>
			</div>
		{/if}
	</div>
</Modal>

<ConfirmModal
	open={Boolean(pendingDeleteTheme)}
	danger
	loading={deletingTheme}
	title={pendingDeleteTheme ? `Delete "${pendingDeleteTheme.name}"?` : 'Delete theme?'}
	message={pendingDeleteTheme
		? `Removes ${pendingDeleteTheme.id}.json from your themes folder. This cannot be undone.`
		: ''}
	confirmLabel="Delete theme"
	onCancel={() => (pendingDeleteTheme = null)}
	onConfirm={confirmDeleteTheme}
/>
