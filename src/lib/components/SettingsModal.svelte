<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { UserTheme } from '$lib/types/theme';
	import type {
		AppLocale,
		DbConnection,
		SettingsSection,
		SqlEngine,
		SshAuthMethod,
		SshConnection
	} from '$lib/types/workspace';
	import { exportThemeJson, getThemeSwatches } from '$lib/utils/themes';
	import { getSqlEngineProfile, listSqlEngineProfiles } from '$lib/utils/sql-engines';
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
		{ value: '', label: m.settings_conn_direct_no_jump() },
		...jumpSshOptions.map((ssh) => ({
			value: ssh.id,
			label: `${m.settings_conn_through({ name: ssh.name })} (${ssh.user ? `${ssh.user}@` : ''}${ssh.host || ssh.id})`,
			keywords: `${ssh.name} ${ssh.user} ${ssh.host}`
		}))
	]);

	let dbTunnelSelectOptions = $derived<SelectOption[]>([
		{ value: '', label: m.settings_conn_direct_no_ssh() },
		...sshOptions.map((ssh) => ({
			value: ssh.id,
			label: m.settings_conn_through({ name: ssh.name }),
			keywords: `${ssh.name} ${ssh.host} ${ssh.user}`
		}))
	]);

	let dbEngineOptions = $derived<SelectOption[]>(
		listSqlEngineProfiles()
			.filter(
				(p) =>
					p.capabilities.driverAvailable ||
					(selectedConn?.type === 'db' && selectedConn.engine === p.id)
			)
			.map((p) => ({
				value: p.id,
				label: p.label
			}))
	);

	let pickingSqliteFile = $state<boolean>(false);
	let sqlitePickerError = $state<string | null>(null);

	async function pickSqliteFileForConn(conn: DbConnection) {
		if (pickingSqliteFile) return;
		pickingSqliteFile = true;
		sqlitePickerError = null;
		try {
			const res = await fetch('/api/workspace/pick-file', { method: 'POST' });
			const payload = (await res.json().catch(() => ({}))) as {
				path?: string | null;
				cancelled?: boolean;
				error?: string;
			};
			if (!res.ok) {
				sqlitePickerError = payload.error || m.api_err_ws_open_file_picker();
				return;
			}
			if (payload.path) {
				conn.filePath = payload.path;
				if (!conn.database) conn.database = 'main';
				void store.persistConnection(conn);
			}
		} catch (err) {
			sqlitePickerError =
				err instanceof Error ? err.message : m.api_err_ws_open_file_picker();
		} finally {
			pickingSqliteFile = false;
		}
	}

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
		{ id: 'connections', label: m.settings_nav_connections(), icon: 'plugs-connected' },
		{ id: 'mcp', label: m.settings_nav_mcp(), icon: 'cpu' },
		{ id: 'keybinds', label: m.settings_nav_keybinds(), icon: 'keyboard' },
		{ id: 'general', label: m.settings_nav_general(), icon: 'sliders-horizontal' }
	];

	const languageItems: SegmentedItem[] = [
		{ id: 'en', label: m.settings_language_en() },
		{ id: 'es', label: m.settings_language_es() }
	];

	let activeLocale = $derived<AppLocale>(
		store.data.settings.locale ?? (getLocale() === 'es' ? 'es' : 'en')
	);

	const connTabItems: SegmentedItem[] = [
		{ id: 'db', label: m.settings_conn_databases() },
		{ id: 'ssh', label: m.settings_conn_ssh() }
	];

	const sshAuthItems: SegmentedItem[] = [
		{ id: 'key', label: m.settings_conn_auth_key() },
		{ id: 'password', label: m.settings_conn_auth_password() }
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
			themeNotice = m.settings_theme_imported({ name: result.theme.name });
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
				themeNotice = m.settings_theme_reloaded();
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
				themeNotice = m.settings_theme_deleted({ name: target.name });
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
			{m.settings_title()}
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
						aria-label={m.updater_banner_available()}
					>{m.settings_updates_new_badge()}</span>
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
				<span>{m.common_close()}</span>
			</button>
		</div>
		<button
			type="button"
			class="flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-r1 px-2.5 text-left text-xs text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink active:scale-[0.98] lg:hidden"
			onclick={onClose}
		>
			<PhIcon name="x" size={14} class="shrink-0" />
			<span>{m.common_close()}</span>
		</button>
	</nav>

	<!-- Modal Body -->
	<div class="flex min-w-0 flex-1 flex-col overflow-auto lg:flex-row">
		{#if store.settingsSection === 'connections'}
			<div class="flex-none overflow-auto p-3 lg:w-modal-side lg:shadow-inset-right">
				<div class="flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-1 text-xs font-semibold text-ink-muted">
					<span>{m.settings_nav_connections()}</span>
					<Button
						variant="ghost"
						iconOnly
						aria-label={connTab === 'db' ? m.settings_conn_new_db() : m.settings_conn_new_ssh()}
						tooltip={connTab === 'db' ? m.settings_conn_new_db() : m.settings_conn_new_ssh()}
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
					ariaLabel={m.settings_conn_types_aria()}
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
							{#if conn.type === 'db'}
								{@const p = getSqlEngineProfile(conn.engine)}
								{p.label} · {p.capabilities.requiresNetwork
									? conn.host || conn.id
									: conn.filePath || m.active_conns_no_file()}
							{:else}
								{conn.user ? `${conn.user}@` : ''}{conn.host || conn.id}{conn.via
									? ` · ${m.active_conns_via({ name: sshNameById(conn.via) })}`
									: ''}
							{/if}
						</small>
					</SidebarItem>
				{:else}
					<EmptyState
						compact
						description={connTab === 'db' ? m.settings_conn_empty_db() : m.settings_conn_empty_ssh()}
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
								aria-label={m.settings_conn_name_aria()}
								value={selectedConn.name}
								oninput={(e: Event) => {
									selectedConn.name = (e.currentTarget as HTMLInputElement).value;
									store.debouncePersist(() => store.persistConnection(selectedConn));
								}}
							/>
							<Button
								variant="ghost"
								danger
								iconOnly
								aria-label={m.settings_conn_delete()}
								tooltip={m.settings_conn_delete()}
								onclick={() => store.deleteConnection(selectedConn.id)}
							>
								<PhIcon name="trash" />
							</Button>
						</div>

						<Field label={m.settings_conn_id_label()} class="mb-3">
							<div class="flex items-center gap-2">
								<Input
									mono
									class="flex-1"
									aria-label={m.settings_conn_id_label()}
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
									<Button onclick={commitConnectionId}>{m.settings_conn_apply_id()}</Button>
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
								<Field label={m.settings_conn_host()} class="mb-3">
									<Input
										value={selectedConn.host}
										oninput={(e: Event) => {
											selectedConn.host = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label={m.settings_conn_port()} class="mb-3">
									<Input
										mono
										value={selectedConn.port}
										oninput={(e: Event) => {
											selectedConn.port = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label={m.settings_conn_user()} class="mb-3">
									<Input
										value={selectedConn.user}
										oninput={(e: Event) => {
											selectedConn.user = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistConnection(selectedConn));
										}}
									/>
								</Field>
								<Field label={m.settings_conn_auth()} class="mb-3">
									<SegmentedControl
										items={sshAuthItems}
										value={selectedConn.authMethod || 'key'}
										ariaLabel={m.settings_conn_auth()}
										onChange={(id) => {
											selectedConn.authMethod = id as SshAuthMethod;
											void store.persistConnection(selectedConn);
										}}
									/>
								</Field>
								{#if (selectedConn.authMethod || 'key') === 'key'}
									<Field label={m.settings_conn_private_key()} class="mb-3">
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
									<Field label={m.settings_conn_passphrase()} hint={m.common_optional()} class="mb-3">
										<Input
											type="password"
											placeholder={m.settings_conn_passphrase_placeholder()}
											value={selectedConn.passphrase || ''}
											oninput={(e: Event) => {
												selectedConn.passphrase = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
								{:else}
									<Field label={m.settings_conn_password()} class="mb-3 md:col-span-2">
										<Input
											type="password"
											placeholder={m.settings_conn_ssh_password_placeholder()}
											value={selectedConn.password || ''}
											oninput={(e: Event) => {
												selectedConn.password = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
								{/if}
							</div>

							<Field label={m.settings_conn_jump_host()} class="mb-3">
								<Select
									searchable
									searchPlaceholder={m.settings_conn_jump_search()}
									aria-label={m.settings_conn_jump_host()}
									options={jumpHostSelectOptions}
									value={selectedConn.via || ''}
									onChange={(val) => {
										selectedConn.via = val || undefined;
										void store.persistConnection(selectedConn);
									}}
								/>
								{#if selectedConn.via}
									<div class="mt-1 truncate font-mono text-xs text-ink-muted">
										{m.settings_conn_route({ route: sshJumpRoute(selectedConn) })}
									</div>
								{/if}
							</Field>
						{:else}
							{@const connProfile = getSqlEngineProfile(selectedConn.engine)}
							<div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
								<Field label={m.settings_conn_engine()} class="mb-3">
									<Select
										aria-label={m.settings_conn_engine()}
										options={dbEngineOptions}
										value={selectedConn.engine}
										onChange={(val) => {
											const prevProfile = getSqlEngineProfile(selectedConn.engine);
											const nextEngine = val as SqlEngine;
											const nextProfile = getSqlEngineProfile(nextEngine);
											selectedConn.engine = nextEngine;
											if (!nextProfile.capabilities.requiresNetwork) {
												if (!selectedConn.database) {
													selectedConn.database = nextProfile.defaultDatabase;
												}
											} else if (
												!selectedConn.port ||
												selectedConn.port === prevProfile.defaultPortStr
											) {
												selectedConn.port = nextProfile.defaultPortStr;
											}
											void store.persistConnection(selectedConn);
										}}
									/>
								</Field>
								{#if connProfile.capabilities.requiresNetwork}
									<Field label={m.settings_conn_host()} class="mb-3">
										<Input
											value={selectedConn.host}
											oninput={(e: Event) => {
												selectedConn.host = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
									<Field label={m.settings_conn_port()} class="mb-3">
										<Input
											value={selectedConn.port}
											oninput={(e: Event) => {
												selectedConn.port = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
									<Field label={m.settings_conn_database()} class="mb-3">
										<Input
											value={selectedConn.database}
											oninput={(e: Event) => {
												selectedConn.database = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
									<Field label={m.settings_conn_user()} class="mb-3">
										<Input
											value={selectedConn.user}
											oninput={(e: Event) => {
												selectedConn.user = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
									<Field label={m.settings_conn_password()} class="mb-3">
										<Input
											type="password"
											value={selectedConn.password}
											oninput={(e: Event) => {
												selectedConn.password = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
									</Field>
								{/if}
							</div>

							{#if !connProfile.capabilities.requiresNetwork}
								<Field
									label={m.settings_conn_sqlite_file()}
									hint={m.settings_conn_sqlite_hint()}
									class="mb-3"
								>
									<div class="flex items-center gap-2">
										<Input
											mono
											class="min-w-0 flex-1"
											placeholder={m.settings_conn_sqlite_placeholder()}
											value={selectedConn.filePath ?? ''}
											oninput={(e: Event) => {
												sqlitePickerError = null;
												selectedConn.filePath = (e.currentTarget as HTMLInputElement).value;
												if (!selectedConn.database) selectedConn.database = 'main';
												store.debouncePersist(() => store.persistConnection(selectedConn));
											}}
										/>
										<Button
											variant="outline"
											size="sm"
											disabled={pickingSqliteFile}
											onclick={() => void pickSqliteFileForConn(selectedConn)}
										>
											<PhIcon
												name={pickingSqliteFile ? 'circle-notch' : 'folder-open'}
												size={14}
												class={pickingSqliteFile ? 'animate-spin' : ''}
											/>
											<span>
												{pickingSqliteFile
													? m.settings_conn_opening()
													: m.settings_conn_browse_file()}
											</span>
										</Button>
									</div>
									{#if sqlitePickerError}
										<StatusNotice tone="error" compact class="mt-1.5">
											{sqlitePickerError}
										</StatusNotice>
									{/if}
								</Field>
							{:else}
								<Field label={m.settings_conn_ssh_tunnel()} class="mb-3">
									<Select
										searchable
										searchPlaceholder={m.settings_conn_ssh_tunnel_search()}
										aria-label={m.settings_conn_ssh_tunnel()}
										options={dbTunnelSelectOptions}
										value={selectedConn.via}
										onChange={(val) => {
											selectedConn.via = val;
											void store.persistConnection(selectedConn);
										}}
									/>
								</Field>
							{/if}
						{/if}
					</div>
				{:else}
					<EmptyState description={m.settings_conn_empty_all()} />
				{/if}
			</div>
		{:else if store.settingsSection === 'mcp'}
			<McpSettingsPanel {store} />
		{:else if store.settingsSection === 'keybinds'}
			<KeybindsSettingsPanel {store} />
		{:else}
			<div class="flex-1 overflow-auto p-5">
				<div class="max-w-flow divide-y divide-line">
					<!-- Language -->
					<section class="pb-5">
						<div class="mb-2 flex flex-wrap items-center justify-between gap-3">
							<div>
								<div class="text-xs font-semibold text-ink">{m.settings_language_title()}</div>
								<p class="mt-0.5 text-xs text-ink-muted">
									{m.settings_language_desc()}
								</p>
							</div>
							<SegmentedControl
								items={languageItems}
								value={activeLocale}
								ariaLabel={m.settings_language_title()}
								onChange={(id) => void store.setLocale(id as AppLocale)}
							/>
						</div>
					</section>

					<!-- Appearance -->
					<section class="py-5">
						<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
							<div>
								<div class="text-xs font-semibold text-ink">{m.settings_theme_title()}</div>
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
									aria-label={m.settings_theme_reload_aria()}
									tooltip={m.settings_theme_reload_tip()}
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
									{m.settings_theme_import_json()}
								</Button>
								<Button
									variant="primary"
									size="sm"
									onclick={() => openThemeEditor('create', store.activeTheme)}
								>
									<PhIcon name="plus" size={14} />
									{m.settings_theme_new()}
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
														{m.common_custom()}
													</span>
												{/if}
											</span>
											<span class="block truncate text-[11px] text-ink-subtle">
												{theme.base === 'dark' ? m.common_dark() : m.common_light()}{theme.author ? ` · ${theme.author}` : ''}
											</span>
										</span>
									</button>
									<div class="flex shrink-0 items-center gap-0.5">
										<div class="row-action flex items-center gap-0.5">
											<Button
												variant="ghost"
												size="sm"
												iconOnly
												aria-label={theme.builtIn ? `${m.settings_theme_duplicate_tip()} ${theme.name}` : `${m.settings_theme_edit_tip()} ${theme.name}`}
												tooltip={theme.builtIn ? m.settings_theme_duplicate_tip() : m.settings_theme_edit_tip()}
												onclick={() =>
													openThemeEditor(theme.builtIn ? 'create' : 'edit', theme)}
											>
												<PhIcon name={theme.builtIn ? 'copy' : 'pencil-simple'} size={14} />
											</Button>
											<Button
												variant="ghost"
												size="sm"
												iconOnly
												aria-label={`${m.settings_theme_export_tip()} ${theme.name}`}
												tooltip={m.settings_theme_export_tip()}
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
													aria-label={`${m.settings_theme_delete_tip()} ${theme.name}`}
													tooltip={m.settings_theme_delete_tip()}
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
								{m.settings_theme_storage_hint()}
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
								<div class="text-xs font-semibold text-ink">{m.settings_fonts_title()}</div>
								<p class="mt-0.5 text-xs text-ink-muted">
									{m.settings_fonts_desc()}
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
									{m.common_reset()}
								</Button>
							{/if}
						</div>
						<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
							<Field label={m.settings_fonts_sans_label()}>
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
							<Field label={m.settings_fonts_mono_label()}>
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
						<div class="mb-1 text-xs font-semibold text-ink">{m.settings_workspace_title()}</div>
						<p class="mb-3 text-xs text-ink-muted">
							{m.settings_workspace_desc()}
						</p>
						<Field label={m.settings_workspace_dir_label()}>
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
										<span>{pickingDataDir ? 'Opening…' : m.settings_workspace_browse()}</span>
									</Button>
									<Button
										variant="primary"
										disabled={!store.data.settings.dataDir.trim()}
										onclick={applyDataDir}
									>
										{m.settings_workspace_apply()}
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
									<span class="text-xs font-semibold text-ink">{m.settings_updates_title()}</span>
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
											{m.settings_updates_checking_gh()}
										{:else if store.updater.state.phase === 'up-to-date'}
											{m.settings_updates_latest()}
										{:else if store.updater.state.phase === 'downloading'}
											{m.settings_updates_downloading({ tag: store.updater.state.release?.tag ?? '' })}
										{:else if store.updater.state.phase === 'ready'}
											{m.settings_updates_ready_close({ tag: store.updater.state.release?.tag ?? '' })}
										{:else if store.updater.state.phase === 'available'}
											{m.settings_updates_available({ tag: store.updater.state.release?.tag ?? '' })}
										{:else if store.updater.state.phase === 'error'}
											{store.updater.state.error || m.settings_updates_error_fallback()}
										{:else}
											{m.settings_updates_auto_hint()}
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
										<span>{m.settings_updates_view()}</span>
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
									<span>{store.updater.state.phase === 'checking' ? m.settings_updates_checking() : m.settings_updates_check()}</span>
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
	title={pendingDeleteTheme ? m.settings_theme_delete_title({ name: pendingDeleteTheme.name }) : m.settings_theme_delete_confirm()}
	message={pendingDeleteTheme
		? m.settings_theme_delete_message({ id: pendingDeleteTheme.id })
		: ''}
	confirmLabel={m.settings_theme_delete_confirm()}
	onCancel={() => (pendingDeleteTheme = null)}
	onConfirm={confirmDeleteTheme}
/>
