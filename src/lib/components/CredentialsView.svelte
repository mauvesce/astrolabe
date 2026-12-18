<script lang="ts">
	import type { EditorView } from 'codemirror';
	import {
		buildSqlSchemaCatalog,
		createSqlIntelligenceExtension,
		engineToSqlDialect,
		setSqlSchemaEffect
	} from '$lib/codemirror/sql';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { ApiField, AuthInjection, CredentialDefinition } from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import WorkspaceSidebarHeader from './WorkspaceSidebarHeader.svelte';
	import {
		Button,
		CodeMirror,
		EmptyState,
		Field,
		Input,
		SegmentedControl,
		Select,
		Sheet,
		Sidebar,
		SidebarItem,
		StatusNotice,
		type SegmentedItem,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	type AuthPreset = 'bearer' | 'basic' | 'apikey-header' | 'apikey-query' | 'apikey-body';

	let { store }: Props = $props();

	let api = $derived(store.activeApi);
	let creds = $derived(store.apiCreds);
	let sideTab = $state<'credentials' | 'queries'>('credentials');
	let sidebarSearch = $state<string>('');
	let newParamName = $state<string>('');

	const sideTabItems: SegmentedItem[] = [
		{ id: 'credentials', label: 'Credentials' },
		{ id: 'queries', label: 'Queries' }
	];

	let filteredCreds = $derived.by(() => {
		const q = sidebarSearch.trim().toLowerCase();
		if (!q) return creds;
		return creds.filter((item) => item.name.toLowerCase().includes(q));
	});
	let filteredQueries = $derived.by(() => {
		const q = sidebarSearch.trim().toLowerCase();
		if (!q) return store.data.queries;
		return store.data.queries.filter(
			(item) =>
				item.name.toLowerCase().includes(q) ||
				item.sql.toLowerCase().includes(q)
		);
	});
	let cred = $derived(store.activeCred);
	let selectedQuery = $derived(
		cred ? store.data.queries.find((q) => q.id === cred.queryConfig.queryId) : undefined
	);
	let editingQuery = $derived(
		store.data.queries.find((q) => q.id === store.querySel) || store.data.queries[0]
	);
	let queryEditorView = $state<EditorView | null>(null);
	let editingQueryConn = $derived(
		store.dbConnections.find((db) => db.id === editingQuery?.connectionId)
	);
	let querySqlDialect = $derived(engineToSqlDialect(editingQueryConn?.engine));
	let querySqlExtensions = $derived(
		createSqlIntelligenceExtension({ dialect: querySqlDialect, databases: {} })
	);
	let querySqlCatalog = $derived(
		buildSqlSchemaCatalog({
			explorer: store.dbExplorer,
			connectionId: editingQuery?.connectionId,
			fallbackConnection: editingQueryConn
		})
	);

	$effect(() => {
		const view = queryEditorView;
		const catalog = querySqlCatalog;
		if (!view) return;
		view.dispatch({ effects: setSqlSchemaEffect.of(catalog) });
	});
	let sshList = $derived(store.sshConnections);
	let refreshError = $state<string>('');
	let refreshing = $state<boolean>(false);
	let schemaOpen = $state<boolean>(false);
	let lastAutoApiId = $state<string>('');

	let queryDbSelectOptions = $derived<SelectOption[]>(
		store.dbConnections.map((db) => ({
			value: db.id,
			label: db.name,
			meta: db.engine,
			keywords: `${db.name} ${db.engine}`
		}))
	);

	const queryShapeOptions: SelectOption[] = [
		{ value: 'row', label: 'One row, columns' },
		{ value: 'kv', label: 'Many rows: slug, value' }
	];

	const fieldTypeOptions: SelectOption[] = [
		{ value: 'secret', label: 'Secret' },
		{ value: 'text', label: 'Text' },
		{ value: 'select', label: 'Select' }
	];

	const authInOptions: SelectOption[] = [
		{ value: 'header', label: 'Header' },
		{ value: 'query', label: 'Query' },
		{ value: 'body', label: 'Body' }
	];

	let querySelectOptions = $derived<SelectOption[]>(
		store.data.queries.map((q) => ({ value: q.id, label: q.name }))
	);

	let sshSelectOptions = $derived<SelectOption[]>([
		{ value: '', label: 'Direct, no SSH' },
		...sshList.map((ssh) => ({
			value: ssh.id,
			label: `Through ${ssh.name}`,
			keywords: `${ssh.name} ${ssh.host} ${ssh.user}`
		}))
	]);

	$effect(() => {
		if (cred?.id) {
			refreshError = '';
		}
	});

	$effect(() => {
		if (api && api.id !== lastAutoApiId) {
			lastAutoApiId = api.id;
			schemaOpen = api.fields.length === 0 && (api.auth?.length ?? 0) === 0;
		}
	});

	async function handleRefreshCredential() {
		if (!cred) return;
		refreshing = true;
		refreshError = '';
		try {
			await store.refreshCredential(cred.id, cred.queryConfig.tag);
		} catch (err) {
			refreshError = err instanceof Error ? err.message : 'Failed to refresh credential query';
		} finally {
			refreshing = false;
		}
	}

	function createCredential() {
		if (!api) return;
		const item: CredentialDefinition = {
			id: `c_${uid()}`,
			api: api.id,
			name: 'New credential',
			source: 'manual',
			via: '',
			values: {},
			queryConfig: {
				queryId: store.data.queries[0]?.id || '',
				params: {},
				map: {},
				cachedValues: null,
				cachedAt: null
			}
		};
		store.data.credentials.push(item);
		store.credSel = item.id;
		void store.persistApiCredentials();
	}

	function duplicateCredential() {
		if (!cred) return;
		const copy: CredentialDefinition = JSON.parse(JSON.stringify(cred));
		copy.id = `c_${uid()}`;
		copy.name = `${cred.name} copy`;
		store.data.credentials.push(copy);
		store.credSel = copy.id;
		void store.persistApiCredentials();
	}

	function deleteCredential() {
		if (!cred) return;
		const removedId = cred.id;
		store.data.credentials = store.data.credentials.filter((c) => c.id !== removedId);
		store.normalizeSelections();
		void store.persistApiCredentials();
	}

	function createQuery() {
		const id = `q_${uid()}`;
		const q = {
			id,
			name: 'New query',
			connectionId: store.dbConnections[0]?.id || '',
			shape: 'row' as const,
			params: [],
			cache: {},
			sql: 'SELECT '
		};
		store.data.queries.push(q);
		store.querySel = id;
		sideTab = 'queries';
		void store.persistQuery(q);
	}

	function addQueryParam() {
		if (!editingQuery) return;
		const clean = newParamName.trim().replace(/\W/g, '_');
		if (clean && !editingQuery.params.includes(clean)) {
			editingQuery.params.push(clean);
			newParamName = '';
			void store.persistQuery(editingQuery);
		}
	}

	function removeQueryParam(idx: number) {
		if (!editingQuery) return;
		editingQuery.params.splice(idx, 1);
		void store.persistQuery(editingQuery);
	}

	function dbNameById(id?: string): string {
		if (!id) return 'No database';
		return store.dbConnections.find((c) => c.id === id)?.name || id;
	}

	function ensureApiField(field: ApiField) {
		if (!api) return;
		if (!api.fields.some((f) => f.key === field.key)) {
			api.fields.push({ ...field });
		}
	}

	function ensureApiAuthRule(rule: AuthInjection) {
		if (!api) return;
		if (!api.auth) api.auth = [];
		const exists = api.auth.some(
			(r) => r.in === rule.in && r.name === rule.name && r.value === rule.value
		);
		if (!exists) {
			api.auth.push({ ...rule });
		}
	}

	function addApiField() {
		if (!api) return;
		const existing = new Set(api.fields.map((f) => f.key));
		let nextKey = existing.has('token') ? 'param_1' : 'token';
		let idx = 1;
		while (existing.has(nextKey)) {
			idx += 1;
			nextKey = `param_${idx}`;
		}
		api.fields.push({
			key: nextKey,
			label: nextKey === 'token' ? 'Bearer token' : `Parameter ${idx}`,
			type: 'secret'
		});
		schemaOpen = true;
		void store.persistActiveApi();
	}

	function removeApiField(index: number) {
		if (!api) return;
		api.fields.splice(index, 1);
		void store.persistActiveApi();
	}

	function addApiAuthRule() {
		if (!api) return;
		if (!api.auth) api.auth = [];
		const defaultKey = api.fields[0]?.key || 'token';
		api.auth.push({
			in: 'header',
			name: 'Authorization',
			value: `Bearer {${defaultKey}}`
		});
		schemaOpen = true;
		void store.persistActiveApi();
	}

	function removeApiAuthRule(index: number) {
		if (!api || !api.auth) return;
		api.auth.splice(index, 1);
		void store.persistActiveApi();
	}

	function applyApiAuthPreset(preset: AuthPreset) {
		if (!api) return;
		if (preset === 'bearer') {
			ensureApiField({ key: 'token', label: 'Bearer token', type: 'secret' });
			ensureApiAuthRule({ in: 'header', name: 'Authorization', value: 'Bearer {token}' });
		} else if (preset === 'basic') {
			ensureApiField({ key: 'username', label: 'Username', type: 'text' });
			ensureApiField({ key: 'password', label: 'Password', type: 'secret' });
		} else if (preset === 'apikey-header') {
			ensureApiField({ key: 'api_key', label: 'API key', type: 'secret' });
			ensureApiAuthRule({ in: 'header', name: 'X-API-Key', value: '{api_key}' });
		} else if (preset === 'apikey-query') {
			ensureApiField({ key: 'api_key', label: 'API key', type: 'secret' });
			ensureApiAuthRule({ in: 'query', name: 'api_key', value: '{api_key}' });
		} else if (preset === 'apikey-body') {
			ensureApiField({ key: 'api_key', label: 'API key', type: 'secret' });
			ensureApiAuthRule({ in: 'body', name: 'api_key', value: '{api_key}' });
		}
		schemaOpen = true;
		void store.persistActiveApi();
	}

	function setCredentialAuthMode(mode: 'api' | 'custom') {
		if (!cred) return;
		cred.authMode = mode;
		if (mode === 'custom' && (!cred.auth || cred.auth.length === 0)) {
			cred.auth = (api?.auth ?? []).map((rule) => ({ ...rule }));
		}
		void store.persistApiCredentials();
	}

	function addCredentialAuthRule() {
		if (!cred) return;
		cred.authMode = 'custom';
		if (!cred.auth) cred.auth = [];
		const defaultKey = api?.fields[0]?.key || 'token';
		cred.auth.push({
			in: 'header',
			name: 'Authorization',
			value: `Bearer {${defaultKey}}`
		});
		void store.persistApiCredentials();
	}

	function removeCredentialAuthRule(index: number) {
		if (!cred || !cred.auth) return;
		cred.auth.splice(index, 1);
		void store.persistApiCredentials();
	}

	function applyCredentialAuthPreset(preset: AuthPreset) {
		if (!cred || !api) return;
		cred.authMode = 'custom';
		if (!cred.auth) cred.auth = [];
		let rule: AuthInjection | null = null;
		let apiUpdated = false;

		const addMissingField = (field: ApiField) => {
			if (!api.fields.some((f) => f.key === field.key)) {
				api.fields.push(field);
				apiUpdated = true;
			}
		};

		if (preset === 'bearer') {
			addMissingField({ key: 'token', label: 'Bearer token', type: 'secret' });
			rule = { in: 'header', name: 'Authorization', value: 'Bearer {token}' };
		} else if (preset === 'basic') {
			addMissingField({ key: 'username', label: 'Username', type: 'text' });
			addMissingField({ key: 'password', label: 'Password', type: 'secret' });
		} else if (preset === 'apikey-header') {
			addMissingField({ key: 'api_key', label: 'API key', type: 'secret' });
			rule = { in: 'header', name: 'X-API-Key', value: '{api_key}' };
		} else if (preset === 'apikey-query') {
			addMissingField({ key: 'api_key', label: 'API key', type: 'secret' });
			rule = { in: 'query', name: 'api_key', value: '{api_key}' };
		} else if (preset === 'apikey-body') {
			addMissingField({ key: 'api_key', label: 'API key', type: 'secret' });
			rule = { in: 'body', name: 'api_key', value: '{api_key}' };
		}

		if (
			rule &&
			!cred.auth.some(
				(r) => r.in === rule.in && r.name === rule.name && r.value === rule.value
			)
		) {
			cred.auth.push(rule);
		}
		if (apiUpdated) {
			void store.persistActiveApi();
		}
		void store.persistApiCredentials();
	}
</script>

{#snippet apiSchemaEditor()}
	{#if api}
		<div class="mb-4 rounded-r3 bg-field p-3 shadow-inset-field">
			<div class="mb-2.5 flex items-center justify-between gap-2">
				<div>
					<div class="text-xs font-semibold text-ink">
						{api.name} auth &amp; credential parameters
					</div>
					<div class="text-xs text-ink-muted">
						Define fields and auth rules when none were parsed from the schema or when multiple auth types exist.
					</div>
				</div>
				{#if cred}
					<Button variant="ghost" class="shrink-0" onclick={() => (schemaOpen = false)}>
						Done
					</Button>
				{/if}
			</div>

			<div class="mb-3">
				<div class="mb-1.5 text-xs font-medium text-ink-muted">Quick add auth type</div>
				<div class="flex flex-wrap gap-1.5">
					<Button onclick={() => applyApiAuthPreset('bearer')}>
						<PhIcon name="plus" size={14} />
						<span>Bearer token</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('basic')}>
						<PhIcon name="plus" size={14} />
						<span>Basic auth</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('apikey-header')}>
						<PhIcon name="plus" size={14} />
						<span>API key (header)</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('apikey-query')}>
						<PhIcon name="plus" size={14} />
						<span>API key (query)</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('apikey-body')}>
						<PhIcon name="plus" size={14} />
						<span>API key (body)</span>
					</Button>
				</div>
			</div>

			<div class="mb-3">
				<div class="mb-1.5 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">Credential parameters</span>
					<Button onclick={addApiField}>
						<PhIcon name="plus" size={14} />
						<span>Add parameter</span>
					</Button>
				</div>
				{#if api.fields.length === 0}
					<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
						No parameters yet. Add one above or pick an auth preset.
					</div>
				{:else}
					<div class="space-y-2">
						{#each api.fields as field, idx (idx)}
							<div>
								<div class="grid grid-cols-row-c4 items-center gap-1.5">
									<Input
										mono
										aria-label="Parameter key"
										placeholder="key"
										autocomplete="off"
										spellcheck={false}
										value={field.key}
										oninput={(e: Event) => {
											field.key = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistActiveApi());
										}}
									/>
									<Input
										aria-label="Parameter label"
										placeholder="Display label"
										value={field.label}
										oninput={(e: Event) => {
											field.label = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistActiveApi());
										}}
									/>
									<Select
										class="w-24"
										aria-label="Parameter type"
										options={fieldTypeOptions}
										value={field.type}
										onChange={(val) => {
											const nextType = val as ApiField['type'];
											field.type = nextType;
											if (nextType === 'select' && !field.options) {
												field.options = ['option_1', 'option_2'];
											}
											void store.persistActiveApi();
										}}
									/>
									<Button
										variant="ghost"
										iconOnly
										danger
										aria-label="Remove parameter"
										tooltip="Remove parameter"
										onclick={() => removeApiField(idx)}
									>
										<PhIcon name="trash" size={14} />
									</Button>
								</div>
								{#if field.type === 'select'}
									<Input
										mono
										class="mt-1"
										aria-label="Select options (comma-separated)"
										placeholder="Comma-separated options (e.g. prod, sandbox)"
										value={(field.options ?? []).join(', ')}
										oninput={(e: Event) => {
											const raw = (e.currentTarget as HTMLInputElement).value;
											field.options = raw
												.split(',')
												.map((s) => s.trim())
												.filter(Boolean);
											store.debouncePersist(() => store.persistActiveApi());
										}}
									/>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<div>
				<div class="mb-1.5 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">API auth rules</span>
					<Button onclick={addApiAuthRule}>
						<PhIcon name="plus" size={14} />
						<span>Add auth rule</span>
					</Button>
				</div>
				{#if (api.auth?.length ?? 0) === 0}
					<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
						No auth injection rules. Define rules here or use <code class="font-mono">username</code> / <code class="font-mono">password</code> parameters for Basic auth.
					</div>
				{:else}
					<div class="space-y-1.5">
						{#each api.auth ?? [] as rule, idx (idx)}
							<div class="flex items-center gap-1.5">
								<Select
									class="w-24 shrink-0"
									aria-label="Auth location"
									options={authInOptions}
									value={rule.in}
									onChange={(val) => {
										rule.in = val as AuthInjection['in'];
										void store.persistActiveApi();
									}}
								/>
								<Input
									mono
									class="min-w-0 flex-1"
									aria-label="Header or field name"
									placeholder="Authorization"
									autocomplete="off"
									spellcheck={false}
									value={rule.name}
									oninput={(e: Event) => {
										rule.name = (e.currentTarget as HTMLInputElement).value;
										store.debouncePersist(() => store.persistActiveApi());
									}}
								/>
								<Input
									mono
									class="min-w-0 flex-1"
									aria-label="Value template"
									placeholder={'Bearer {token}'}
									autocomplete="off"
									spellcheck={false}
									value={rule.value}
									oninput={(e: Event) => {
										rule.value = (e.currentTarget as HTMLInputElement).value;
										store.debouncePersist(() => store.persistActiveApi());
									}}
								/>
								<Button
									variant="ghost"
									iconOnly
									danger
									class="shrink-0"
									aria-label="Remove auth rule"
									tooltip="Remove auth rule"
									onclick={() => removeApiAuthRule(idx)}
								>
									<PhIcon name="trash" size={14} />
								</Button>
							</div>
						{/each}
					</div>
				{/if}
				<div class="mt-2 text-xs text-ink-muted">
					Use <code class="font-mono">{'{param_key}'}</code> in rule values. Rules with unset parameters are skipped automatically, so multiple auth types can coexist.
				</div>
			</div>
		</div>
	{/if}
{/snippet}

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 transition-[grid-template-columns] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none {store.sidebarCollapsed.credentials
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Credentials & Queries sidebar -->
	<Sidebar
		collapsed={store.sidebarCollapsed.credentials}
		onToggleCollapse={() => store.toggleSidebar('credentials')}
		expandLabel="Expand credentials sidebar"
		collapseLabel="Collapse sidebar"
		title={sideTab === 'credentials' ? `${api?.name || 'API'} credentials` : 'Credential queries'}
		addLabel={sideTab === 'credentials' ? 'New credential' : 'New query'}
		onAdd={sideTab === 'credentials' ? createCredential : createQuery}
		bind:search={sidebarSearch}
		searchPlaceholder={sideTab === 'credentials' ? 'Search credentials…' : 'Search queries…'}
		searchAriaLabel={sideTab === 'credentials' ? 'Search credentials' : 'Search queries'}
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} />
		{/snippet}
		{#snippet titleSlot()}
			<div
				class="flex h-11 flex-none items-center justify-between border-b border-line px-3"
			>
				<span class="truncate text-[13px] font-medium text-ink">
					{sideTab === 'credentials' ? `${api?.name || 'API'} credentials` : 'Credential queries'}
				</span>
				<span class="flex items-center gap-0.5">
					<Button
						variant="ghost"
						iconOnly
						aria-label={sideTab === 'credentials' ? 'New credential' : 'New query'}
						tooltip={sideTab === 'credentials' ? 'New credential' : 'New query'}
						onclick={sideTab === 'credentials' ? createCredential : createQuery}
					>
						<PhIcon name="plus" size={16} />
					</Button>
					<Button
						variant="ghost"
						iconOnly
						aria-label="Collapse sidebar"
						tooltip="Collapse sidebar"
						onclick={() => store.toggleSidebar('credentials')}
					>
						<PhIcon name="sidebar-simple" size={16} />
					</Button>
				</span>
			</div>
			<div class="p-2 pb-0">
				<SegmentedControl
					items={sideTabItems}
					value={sideTab}
					size="sm"
					fill
					role="tablist"
					ariaLabel="Credentials or queries"
					onChange={(id) => {
						sideTab = id as 'credentials' | 'queries';
						sidebarSearch = '';
						if (sideTab === 'queries' && !store.querySel && store.data.queries[0]) {
							store.querySel = store.data.queries[0].id;
						}
					}}
				/>
			</div>
		{/snippet}

		{#if sideTab === 'credentials'}
			{#if filteredCreds.length === 0 && sidebarSearch.trim()}
				<EmptyState compact description="No matching credentials." />
			{:else}
				{#each filteredCreds as item (item.id)}
					{@const qName = store.data.queries.find((q) => q.id === item.queryConfig.queryId)?.name}
					<SidebarItem active={item.id === store.credSel} onclick={() => (store.credSel = item.id)}>
						<div class="min-w-0 truncate">
							{item.name}
							<small class="block text-xs font-normal text-ink-muted">
								{item.source === 'manual' ? 'Typed in' : `From ${qName || 'a query'}`}
								{item.authMode === 'custom' ? ' · Custom auth' : ''}
							</small>
						</div>
					</SidebarItem>
				{/each}
			{/if}
		{:else if filteredQueries.length === 0}
			<EmptyState
				compact
				description={sidebarSearch.trim() ? 'No matching queries.' : 'No queries yet.'}
			/>
		{:else}
			{#each filteredQueries as q (q.id)}
				<SidebarItem
					active={q.id === (editingQuery?.id ?? '')}
					onclick={() => (store.querySel = q.id)}
				>
					<div class="min-w-0 truncate">
						{q.name}
						<small class="block text-xs font-normal text-ink-muted">
							{dbNameById(q.connectionId)} · {q.shape === 'kv' ? 'key/value' : 'row'}
						</small>
					</div>
				</SidebarItem>
			{/each}
		{/if}
	</Sidebar>

	<!-- Credential Editor or Query Editor -->
	<Sheet>
		{#if sideTab === 'queries'}
			{#if editingQuery}
				<div class="flex items-center gap-2 pl-4 pr-2 pt-2">
					<Input
						variant="title"
						size="lg"
						class="-ml-2 min-w-0 flex-1 text-base"
						aria-label="Query name"
						value={editingQuery.name}
						oninput={(e: Event) => {
							editingQuery.name = (e.currentTarget as HTMLInputElement).value;
							store.debouncePersist(() => store.persistQuery(editingQuery));
						}}
					/>
					<Button
						danger
						onclick={() => store.deleteQuery(editingQuery.id)}
					>
						<PhIcon name="trash" />
						<span>Delete</span>
					</Button>
				</div>

				<div class="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-2">
					<div class="max-w-narrow">
						<div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
							<Field label="Database" class="mb-3">
								<Select
									searchable
									searchPlaceholder="Search database connections…"
									aria-label="Database"
									options={queryDbSelectOptions}
									value={editingQuery.connectionId}
									onChange={(val) => {
										editingQuery.connectionId = val;
										void store.persistQuery(editingQuery);
									}}
								/>
							</Field>

							<Field label="Result shape" class="mb-3">
								<Select
									aria-label="Result shape"
									options={queryShapeOptions}
									value={editingQuery.shape}
									onChange={(val) => {
										editingQuery.shape = val as 'row' | 'kv';
										void store.persistQuery(editingQuery);
									}}
								/>
							</Field>
						</div>

						<Field label="SQL" hint="use :name for parameters" class="mb-3">
							<CodeMirror
								bind:view={queryEditorView}
								language="text"
								extensions={querySqlExtensions}
								surface="field"
								class="min-h-40 max-h-64"
								ariaLabel="SQL query"
								value={editingQuery.sql}
								onChange={(val) => {
									editingQuery.sql = val;
									store.debouncePersist(() => store.persistQuery(editingQuery));
								}}
							/>
						</Field>

						<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">Parameters</div>
						<div class="mb-2">
							{#each editingQuery.params as pName, j (pName)}
								<span class="mb-1.5 mr-1.5 inline-flex h-7 items-center gap-0.5 rounded-r1 bg-sel pl-2.5 pr-1 font-mono text-xs">
									{pName}
									<Button
										variant="ghost"
										size="xs"
										iconOnly
										aria-label="Remove {pName}"
										onclick={() => removeQueryParam(j)}
									>
										<PhIcon name="x" size={13} />
									</Button>
								</span>
							{/each}
						</div>

						<div class="flex gap-2">
							<Input
								mono
								placeholder="parameter_name"
								aria-label="New parameter"
								bind:value={newParamName}
								onkeydown={(e: KeyboardEvent) => {
									if (e.key === 'Enter') addQueryParam();
								}}
							/>
							<Button onclick={addQueryParam}>Add</Button>
						</div>
					</div>
				</div>
			{:else}
				<div class="min-h-0 flex-1 overflow-auto p-4">
					<div class="mx-auto max-w-narrow">
						<div class="grid place-items-center gap-2.5 rounded-r2 bg-field px-4 py-7 text-center text-ink-muted">
							<div>No credential queries yet.</div>
							<Button variant="primary" onclick={createQuery}>
								<PhIcon name="plus" />
								<span>New query</span>
							</Button>
						</div>
					</div>
				</div>
			{/if}
		{:else if cred && api}
			<div class="flex items-center gap-2 pl-4 pr-2 pt-2">
				<Input
					variant="title"
					size="lg"
					class="-ml-2 min-w-0 flex-1 text-base"
					aria-label="Credential name"
					value={cred.name}
					oninput={(e: Event) => {
						cred.name = (e.currentTarget as HTMLInputElement).value;
						store.debouncePersist(() => store.persistApiCredentials());
					}}
				/>
				<Button active={schemaOpen} onclick={() => (schemaOpen = !schemaOpen)}>
					<PhIcon name="sliders-horizontal" />
					<span>API auth &amp; fields</span>
				</Button>
				<Button onclick={duplicateCredential}>
					<PhIcon name="copy" />
					<span>Duplicate</span>
				</Button>
				<Button danger onclick={deleteCredential}>
					<PhIcon name="trash" />
					<span>Delete</span>
				</Button>
			</div>

			<div class="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-2">
				<div class="max-w-narrow">
					{#if schemaOpen}
						{@render apiSchemaEditor()}
					{/if}

					<div class="mb-2 mt-2 text-xs font-semibold text-ink-muted">Values come from</div>
					<SegmentedControl
						items={[
							{ id: 'manual', label: 'Typed in' },
							{ id: 'query', label: 'A saved query' }
						]}
						value={cred.source}
						onChange={(id) => {
							cred.source = id as 'manual' | 'query';
							void store.persistApiCredentials();
						}}
					/>

					{#if cred.source === 'manual'}
						<div class="mb-2 mt-4 flex items-center justify-between gap-2">
							<span class="text-xs font-semibold text-ink-muted">{api.name} fields</span>
							{#if !schemaOpen}
								<Button variant="ghost" onclick={() => (schemaOpen = true)}>
									<PhIcon name="sliders-horizontal" size={14} />
									<span>Edit fields &amp; auth</span>
								</Button>
							{/if}
						</div>
						{#if api.fields.length === 0}
							<div class="mb-3 flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2.5 text-xs text-ink-muted">
								<span>No credential parameters defined for {api.name} yet.</span>
								<Button onclick={() => (schemaOpen = true)}>
									<PhIcon name="plus" size={14} />
									<span>Define auth &amp; fields</span>
								</Button>
							</div>
						{:else}
							{#each api.fields as field, idx (idx)}
								<Field label={field.label || field.key} hint={field.key} class="mb-3">
									{#if field.type === 'select' && field.options}
										<Select
											searchable={field.options.length > 8}
											searchPlaceholder="Search options…"
											aria-label={field.label || field.key}
											options={field.options.map((opt) => ({ value: opt, label: opt }))}
											value={cred.values[field.key] || field.options[0] || ''}
											onChange={(val) => {
												cred.values[field.key] = val;
												void store.persistApiCredentials();
											}}
										/>
									{:else}
										<Input
											type={field.type === 'secret' ? 'password' : 'text'}
											autocomplete="off"
											spellcheck={false}
											value={cred.values[field.key] || ''}
											oninput={(e: Event) => {
												cred.values[field.key] = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistApiCredentials());
											}}
										/>
									{/if}
								</Field>
							{/each}
						{/if}
					{:else}
						<div class="mb-2 mt-4 flex items-center gap-2">
							<div class="flex-1 text-xs font-semibold text-ink-muted">Query</div>
							<Button
								variant="ghost"
								onclick={() => {
									if (cred.queryConfig.queryId) {
										store.querySel = cred.queryConfig.queryId;
									}
									sideTab = 'queries';
								}}
							>
								Edit queries
							</Button>
						</div>

						<Select
							searchable
							searchPlaceholder="Search queries…"
							aria-label="Credential query"
							options={querySelectOptions}
							value={cred.queryConfig.queryId}
							onChange={(val) => {
								cred.queryConfig.queryId = val;
								void store.persistApiCredentials();
							}}
						/>

						{#if selectedQuery}
							<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">Parameters</div>
							{#if selectedQuery.params.length > 0}
								{#each selectedQuery.params as paramName (paramName)}
									<Field label={paramName} class="mb-3">
										<Input
											mono
											autocomplete="off"
											spellcheck={false}
											value={cred.queryConfig.params[paramName] || ''}
											oninput={(e: Event) => {
												cred.queryConfig.params[paramName] = (e.currentTarget as HTMLInputElement).value;
												store.debouncePersist(() => store.persistApiCredentials());
											}}
										/>
									</Field>
								{/each}
							{:else}
								<div class="text-ink-muted">This query takes no parameters.</div>
							{/if}

							<div class="mb-2 mt-4 flex items-center justify-between gap-2">
								<span class="text-xs font-semibold text-ink-muted">
									{selectedQuery.shape === 'kv'
										? 'Which slug fills each field'
										: 'Which column fills each field'}
								</span>
								{#if !schemaOpen}
									<Button variant="ghost" onclick={() => (schemaOpen = true)}>
										<PhIcon name="sliders-horizontal" size={14} />
										<span>Edit fields &amp; auth</span>
									</Button>
								{/if}
							</div>
							{#if api.fields.length === 0}
								<div class="mb-3 flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2.5 text-xs text-ink-muted">
									<span>No credential parameters defined for {api.name} yet.</span>
									<Button onclick={() => (schemaOpen = true)}>
										<PhIcon name="plus" size={14} />
										<span>Define auth &amp; fields</span>
									</Button>
								</div>
							{:else}
								<div>
									{#each api.fields as field, idx (idx)}
										<div class="mb-1.5 grid grid-cols-row-map items-center gap-2">
											<Input
												mono
												aria-label="{selectedQuery.shape === 'kv' ? 'Slug' : 'Column'} for {field.label || field.key}"
												autocomplete="off"
												spellcheck={false}
												value={cred.queryConfig.map[field.key] ?? field.key}
												oninput={(e: Event) => {
													cred.queryConfig.map[field.key] = (e.currentTarget as HTMLInputElement).value;
													store.debouncePersist(() => store.persistApiCredentials());
												}}
											/>
											<span class="text-ink-muted">
												<PhIcon name="caret-right" size={14} />
											</span>
											<span>{field.label || field.key}</span>
										</div>
									{/each}
								</div>
							{/if}

							<div class="mb-2 mt-4 flex items-center gap-2">
								<div class="flex-1 text-xs font-semibold text-ink-muted">Loaded values</div>
								<span class="tabular-nums text-ink-muted">
									{cred.queryConfig.cachedValues
										? `Cached ${cred.queryConfig.cachedAt || ''}`
										: 'Not loaded'}
								</span>
								<Button disabled={refreshing} onclick={handleRefreshCredential}>
									<PhIcon name="arrows-clockwise" class={refreshing ? 'animate-spin' : ''} />
									<span>{refreshing ? 'Loading…' : cred.queryConfig.cachedValues ? 'Refresh' : 'Load'}</span>
								</Button>
								<Button
									disabled={!cred.queryConfig.cachedValues}
									onclick={() => store.invalidateCredential(cred.id)}
								>
									<PhIcon name="prohibit" />
									<span>Invalidate</span>
								</Button>
							</div>

							{#if refreshError}
								<StatusNotice tone="error" class="mb-3 rounded-r2">
									{refreshError}
								</StatusNotice>
							{/if}

							{#if cred.queryConfig.availableTags && cred.queryConfig.availableTags.length > 0}
								<Field
									label={`Default tag (${cred.queryConfig.availableTags.length} loaded)`}
									class="mb-3"
								>
									<Select
										searchable={cred.queryConfig.availableTags.length > 6}
										searchPlaceholder="Search tags…"
										aria-label="Default tag"
										options={cred.queryConfig.availableTags.map((tagOpt) => ({
											value: tagOpt,
											label: tagOpt
										}))}
										value={cred.queryConfig.tag || cred.queryConfig.availableTags[0]}
										onChange={(chosen) => {
											cred.queryConfig.tag = chosen;
											if (cred.queryConfig.taggedValues?.[chosen]) {
												cred.queryConfig.cachedValues = cred.queryConfig.taggedValues[chosen];
											}
											void store.persistApiCredentials();
										}}
									/>
								</Field>
							{/if}

							{@const previewValues = store.resolvedCredValues(cred)}
							<div class="mb-3 rounded-r2 bg-field p-3">
								{#each api.fields as field, idx (idx)}
									<div class="mb-1 grid grid-cols-row-kv items-center gap-2 last:mb-0">
										<span class="text-ink-muted">{field.label || field.key}</span>
										<span class="font-mono">
											{#if cred.queryConfig.cachedValues}
												{field.type === 'secret'
													? '••••••••'
													: previewValues[field.key] ?? '—'}
											{:else}
												—
											{/if}
										</span>
									</div>
								{/each}
							</div>
						{/if}
					{/if}

					<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">Auth method</div>
					<SegmentedControl
						class="mb-3"
						items={[
							{ id: 'api', label: `Use API rules (${api.auth?.length ?? 0})` },
							{ id: 'custom', label: 'Custom for this credential' }
						]}
						value={cred.authMode === 'custom' ? 'custom' : 'api'}
						onChange={(id) => setCredentialAuthMode(id as 'api' | 'custom')}
					/>

					{#if cred.authMode === 'custom'}
						<div class="mb-3 rounded-r3 bg-field p-3 shadow-inset-field">
							<div class="mb-2 flex flex-wrap gap-1.5">
								<Button onclick={() => applyCredentialAuthPreset('bearer')}>
									<PhIcon name="plus" size={14} />
									<span>Bearer</span>
								</Button>
								<Button onclick={() => applyCredentialAuthPreset('apikey-header')}>
									<PhIcon name="plus" size={14} />
									<span>API key (header)</span>
								</Button>
								<Button onclick={() => applyCredentialAuthPreset('apikey-query')}>
									<PhIcon name="plus" size={14} />
									<span>API key (query)</span>
								</Button>
								<Button onclick={() => applyCredentialAuthPreset('basic')}>
									<PhIcon name="plus" size={14} />
									<span>Basic</span>
								</Button>
								<Button onclick={addCredentialAuthRule}>
									<PhIcon name="plus" size={14} />
									<span>Add rule</span>
								</Button>
							</div>
							{#if (cred.auth?.length ?? 0) === 0}
								<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
									No custom rules configured (only <code class="font-mono">username</code>/<code class="font-mono">password</code> Basic auth applies if set).
								</div>
							{:else}
								<div class="space-y-1.5">
									{#each cred.auth ?? [] as rule, idx (idx)}
										<div class="flex items-center gap-1.5">
											<Select
												class="w-24 shrink-0"
												aria-label="Custom auth location"
												options={authInOptions}
												value={rule.in}
												onChange={(val) => {
													rule.in = val as AuthInjection['in'];
													void store.persistApiCredentials();
												}}
											/>
											<Input
												mono
												class="min-w-0 flex-1"
												aria-label="Custom auth name"
												placeholder="Authorization"
												autocomplete="off"
												spellcheck={false}
												value={rule.name}
												oninput={(e: Event) => {
													rule.name = (e.currentTarget as HTMLInputElement).value;
													store.debouncePersist(() => store.persistApiCredentials());
												}}
											/>
											<Input
												mono
												class="min-w-0 flex-1"
												aria-label="Custom auth value template"
												placeholder={'Bearer {token}'}
												autocomplete="off"
												spellcheck={false}
												value={rule.value}
												oninput={(e: Event) => {
													rule.value = (e.currentTarget as HTMLInputElement).value;
													store.debouncePersist(() => store.persistApiCredentials());
												}}
											/>
											<Button
												variant="ghost"
												iconOnly
												danger
												class="shrink-0"
												aria-label="Remove custom auth rule"
												tooltip="Remove custom auth rule"
												onclick={() => removeCredentialAuthRule(idx)}
											>
												<PhIcon name="trash" size={14} />
											</Button>
										</div>
									{/each}
								</div>
							{/if}
						</div>
					{/if}

					<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">Network</div>
					<Field label="Reach the API" class="mb-3">
						<Select
							searchable
							searchPlaceholder="Search SSH tunnels…"
							aria-label="Reach the API"
							options={sshSelectOptions}
							value={cred.via}
							onChange={(val) => {
								cred.via = val;
								void store.persistApiCredentials();
							}}
						/>
					</Field>
				</div>
			</div>
		{:else if api}
			<div class="min-h-0 flex-1 overflow-auto p-4">
				<div class="mx-auto max-w-narrow">
					<div class="grid place-items-center gap-2.5 rounded-r2 bg-field px-4 py-7 text-center text-ink-muted">
						<div>No credentials for {api.name} yet.</div>
						<Button variant="primary" onclick={createCredential}>
							<PhIcon name="plus" />
							<span>New credential</span>
						</Button>
					</div>

					<div class="mt-4">
						{@render apiSchemaEditor()}
					</div>
				</div>
			</div>
		{:else}
			<EmptyState description="Select or import an API first." />
		{/if}
	</Sheet>
</main>
