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
	import * as m from '$lib/paraglide/messages';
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

	const sideTabItems = $derived<SegmentedItem[]>([
		{ id: 'credentials', label: m.creds_tab_credentials() },
		{ id: 'queries', label: m.creds_tab_queries() }
	]);

	const sourceItems = $derived<SegmentedItem[]>([
		{ id: 'manual', label: m.creds_source_manual() },
		{ id: 'query', label: m.creds_source_query() }
	]);

	const authModeItems = $derived<SegmentedItem[]>([
		{ id: 'api', label: m.creds_use_api_rules({ count: String(api?.auth?.length ?? 0) }) },
		{ id: 'custom', label: m.creds_custom_for_credential() }
	]);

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

	const queryShapeOptions = $derived<SelectOption[]>([
		{ value: 'row', label: m.creds_shape_row() },
		{ value: 'kv', label: m.creds_shape_kv() }
	]);

	const fieldTypeOptions = $derived<SelectOption[]>([
		{ value: 'secret', label: m.creds_type_secret() },
		{ value: 'text', label: m.creds_type_text() },
		{ value: 'select', label: m.creds_type_select() }
	]);

	const authInOptions = $derived<SelectOption[]>([
		{ value: 'header', label: m.creds_in_header() },
		{ value: 'query', label: m.creds_in_query() },
		{ value: 'body', label: m.creds_in_body() }
	]);

	let querySelectOptions = $derived<SelectOption[]>(
		store.data.queries.map((q) => ({ value: q.id, label: q.name }))
	);

	let sshSelectOptions = $derived<SelectOption[]>([
		{ value: '', label: m.creds_ssh_direct() },
		...sshList.map((ssh) => ({
			value: ssh.id,
			label: m.creds_ssh_through({ name: ssh.name }),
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
			refreshError = err instanceof Error ? err.message : m.creds_refresh_failed();
		} finally {
			refreshing = false;
		}
	}

	function createCredential() {
		if (!api) return;
		const item: CredentialDefinition = {
			id: `c_${uid()}`,
			api: api.id,
			name: m.creds_default_new_credential(),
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
		copy.name = m.creds_default_credential_copy({ name: cred.name });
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
			name: m.creds_default_new_query(),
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
		if (!id) return m.creds_no_database();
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
			label:
				nextKey === 'token'
					? m.creds_field_bearer_token()
					: m.creds_field_parameter({ index: String(idx) }),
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
			ensureApiField({ key: 'token', label: m.creds_field_bearer_token(), type: 'secret' });
			ensureApiAuthRule({ in: 'header', name: 'Authorization', value: 'Bearer {token}' });
		} else if (preset === 'basic') {
			ensureApiField({ key: 'username', label: m.creds_field_username(), type: 'text' });
			ensureApiField({ key: 'password', label: m.creds_field_password(), type: 'secret' });
		} else if (preset === 'apikey-header') {
			ensureApiField({ key: 'api_key', label: m.creds_field_api_key(), type: 'secret' });
			ensureApiAuthRule({ in: 'header', name: 'X-API-Key', value: '{api_key}' });
		} else if (preset === 'apikey-query') {
			ensureApiField({ key: 'api_key', label: m.creds_field_api_key(), type: 'secret' });
			ensureApiAuthRule({ in: 'query', name: 'api_key', value: '{api_key}' });
		} else if (preset === 'apikey-body') {
			ensureApiField({ key: 'api_key', label: m.creds_field_api_key(), type: 'secret' });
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
			addMissingField({ key: 'token', label: m.creds_field_bearer_token(), type: 'secret' });
			rule = { in: 'header', name: 'Authorization', value: 'Bearer {token}' };
		} else if (preset === 'basic') {
			addMissingField({ key: 'username', label: m.creds_field_username(), type: 'text' });
			addMissingField({ key: 'password', label: m.creds_field_password(), type: 'secret' });
		} else if (preset === 'apikey-header') {
			addMissingField({ key: 'api_key', label: m.creds_field_api_key(), type: 'secret' });
			rule = { in: 'header', name: 'X-API-Key', value: '{api_key}' };
		} else if (preset === 'apikey-query') {
			addMissingField({ key: 'api_key', label: m.creds_field_api_key(), type: 'secret' });
			rule = { in: 'query', name: 'api_key', value: '{api_key}' };
		} else if (preset === 'apikey-body') {
			addMissingField({ key: 'api_key', label: m.creds_field_api_key(), type: 'secret' });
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
						{m.creds_schema_title({ name: api.name })}
					</div>
					<div class="text-xs text-ink-muted">
						{m.creds_schema_description()}
					</div>
				</div>
				{#if cred}
					<Button variant="ghost" class="shrink-0" onclick={() => (schemaOpen = false)}>
						{m.creds_done()}
					</Button>
				{/if}
			</div>

			<div class="mb-3">
				<div class="mb-1.5 text-xs font-medium text-ink-muted">{m.creds_quick_add_auth()}</div>
				<div class="flex flex-wrap gap-1.5">
					<Button onclick={() => applyApiAuthPreset('bearer')}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_preset_bearer_token()}</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('basic')}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_preset_basic_auth()}</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('apikey-header')}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_preset_api_key_header()}</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('apikey-query')}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_preset_api_key_query()}</span>
					</Button>
					<Button onclick={() => applyApiAuthPreset('apikey-body')}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_preset_api_key_body()}</span>
					</Button>
				</div>
			</div>

			<div class="mb-3">
				<div class="mb-1.5 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">{m.creds_credential_parameters()}</span>
					<Button onclick={addApiField}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_add_parameter()}</span>
					</Button>
				</div>
				{#if api.fields.length === 0}
					<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
						{m.creds_no_parameters()}
					</div>
				{:else}
					<div class="space-y-2">
						{#each api.fields as field, idx (idx)}
							<div>
								<div class="grid grid-cols-row-c4 items-center gap-1.5">
									<Input
										mono
										aria-label={m.creds_parameter_key()}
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
										aria-label={m.creds_parameter_label()}
										placeholder={m.creds_display_label_placeholder()}
										value={field.label}
										oninput={(e: Event) => {
											field.label = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistActiveApi());
										}}
									/>
									<Select
										class="w-24"
										aria-label={m.creds_parameter_type()}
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
										aria-label={m.creds_remove_parameter()}
										tooltip={m.creds_remove_parameter()}
										onclick={() => removeApiField(idx)}
									>
										<PhIcon name="trash" size={14} />
									</Button>
								</div>
								{#if field.type === 'select'}
									<Input
										mono
										class="mt-1"
										aria-label={m.creds_select_options_aria()}
										placeholder={m.creds_select_options_placeholder()}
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
					<span class="text-xs font-semibold text-ink-muted">{m.creds_api_auth_rules()}</span>
					<Button onclick={addApiAuthRule}>
						<PhIcon name="plus" size={14} />
						<span>{m.creds_add_auth_rule()}</span>
					</Button>
				</div>
				{#if (api.auth?.length ?? 0) === 0}
					<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
						{m.creds_no_auth_rules_prefix()} <code class="font-mono">username</code> / <code class="font-mono">password</code> {m.creds_no_auth_rules_suffix()}
					</div>
				{:else}
					<div class="space-y-1.5">
						{#each api.auth ?? [] as rule, idx (idx)}
							<div class="flex items-center gap-1.5">
								<Select
									class="w-24 shrink-0"
									aria-label={m.creds_auth_location()}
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
									aria-label={m.creds_header_or_field_name()}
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
									aria-label={m.creds_value_template()}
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
									aria-label={m.creds_remove_auth_rule()}
									tooltip={m.creds_remove_auth_rule()}
									onclick={() => removeApiAuthRule(idx)}
								>
									<PhIcon name="trash" size={14} />
								</Button>
							</div>
						{/each}
					</div>
				{/if}
				<div class="mt-2 text-xs text-ink-muted">
					{m.creds_rule_hint_prefix()} <code class="font-mono">{'{param_key}'}</code> {m.creds_rule_hint_suffix()}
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
		expandLabel={m.creds_expand_sidebar()}
		collapseLabel={m.creds_collapse_sidebar()}
		title={sideTab === 'credentials' ? m.creds_sidebar_title_credentials({ name: api?.name || 'API' })
			: m.creds_sidebar_title_queries()}
		addLabel={sideTab === 'credentials' ? m.creds_new_credential() : m.creds_new_query()}
		onAdd={sideTab === 'credentials' ? createCredential : createQuery}
		bind:search={sidebarSearch}
		searchPlaceholder={sideTab === 'credentials'
			? m.creds_search_credentials_placeholder()
			: m.creds_search_queries_placeholder()}
		searchAriaLabel={sideTab === 'credentials'
			? m.creds_search_credentials()
			: m.creds_search_queries()}
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} />
		{/snippet}
		{#snippet titleSlot()}
			<div
				class="flex h-11 flex-none items-center justify-between border-b border-line px-3"
			>
				<span class="truncate text-[13px] font-medium text-ink">
					{sideTab === 'credentials' ? m.creds_sidebar_title_credentials({ name: api?.name || 'API' })
			: m.creds_sidebar_title_queries()}
				</span>
				<span class="flex items-center gap-0.5">
					<Button
						variant="ghost"
						iconOnly
						aria-label={sideTab === 'credentials' ? m.creds_new_credential() : m.creds_new_query()}
						tooltip={sideTab === 'credentials' ? m.creds_new_credential() : m.creds_new_query()}
						onclick={sideTab === 'credentials' ? createCredential : createQuery}
					>
						<PhIcon name="plus" size={16} />
					</Button>
					<Button
						variant="ghost"
						iconOnly
						aria-label={m.creds_collapse_sidebar()}
						tooltip={m.creds_collapse_sidebar()}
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
					ariaLabel={m.creds_credentials_or_queries()}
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
				<EmptyState compact description={m.creds_no_matching_credentials()} />
			{:else}
				{#each filteredCreds as item (item.id)}
					{@const qName = store.data.queries.find((q) => q.id === item.queryConfig.queryId)?.name}
					<SidebarItem active={item.id === store.credSel} onclick={() => (store.credSel = item.id)}>
						<div class="min-w-0 truncate">
							{item.name}
							<small class="block text-xs font-normal text-ink-muted">
								{item.source === 'manual'
									? m.creds_typed_in()
									: m.creds_from_name({ name: qName || m.creds_a_query() })}
								{item.authMode === 'custom' ? ` · ${m.creds_custom_auth()}` : ''}
							</small>
						</div>
					</SidebarItem>
				{/each}
			{/if}
		{:else if filteredQueries.length === 0}
			<EmptyState
				compact
				description={sidebarSearch.trim() ? m.creds_no_matching_queries() : m.creds_no_queries()}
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
							{dbNameById(q.connectionId)} · {q.shape === 'kv' ? m.creds_shape_kv_short() : m.creds_shape_row_short()}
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
						aria-label={m.creds_query_name()}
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
						<span>{m.creds_delete()}</span>
					</Button>
				</div>

				<div class="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-2">
					<div class="max-w-narrow">
						<div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
							<Field label={m.creds_database()} class="mb-3">
								<Select
									searchable
									searchPlaceholder={m.creds_search_database_connections()}
									aria-label={m.creds_database()}
									options={queryDbSelectOptions}
									value={editingQuery.connectionId}
									onChange={(val) => {
										editingQuery.connectionId = val;
										void store.persistQuery(editingQuery);
									}}
								/>
							</Field>

							<Field label={m.creds_result_shape()} class="mb-3">
								<Select
									aria-label={m.creds_result_shape()}
									options={queryShapeOptions}
									value={editingQuery.shape}
									onChange={(val) => {
										editingQuery.shape = val as 'row' | 'kv';
										void store.persistQuery(editingQuery);
									}}
								/>
							</Field>
						</div>

						<Field label={m.creds_sql()} hint={m.creds_sql_hint()} class="mb-3">
							<CodeMirror
								bind:view={queryEditorView}
								language="text"
								extensions={querySqlExtensions}
								surface="field"
								class="min-h-40 max-h-64"
								ariaLabel={m.creds_sql_query()}
								value={editingQuery.sql}
								onChange={(val) => {
									editingQuery.sql = val;
									store.debouncePersist(() => store.persistQuery(editingQuery));
								}}
							/>
						</Field>

						<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">{m.creds_parameters()}</div>
						<div class="mb-2">
							{#each editingQuery.params as pName, j (pName)}
								<span class="mb-1.5 mr-1.5 inline-flex h-7 items-center gap-0.5 rounded-r1 bg-sel pl-2.5 pr-1 font-mono text-xs">
									{pName}
									<Button
										variant="ghost"
										size="xs"
										iconOnly
										aria-label={m.creds_remove_named({ name: pName })}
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
								aria-label={m.creds_new_parameter()}
								bind:value={newParamName}
								onkeydown={(e: KeyboardEvent) => {
									if (e.key === 'Enter') addQueryParam();
								}}
							/>
							<Button onclick={addQueryParam}>{m.creds_add()}</Button>
						</div>
					</div>
				</div>
			{:else}
				<div class="min-h-0 flex-1 overflow-auto p-4">
					<div class="mx-auto max-w-narrow">
						<div class="grid place-items-center gap-2.5 rounded-r2 bg-field px-4 py-7 text-center text-ink-muted">
							<div>{m.creds_no_credential_queries()}</div>
							<Button variant="primary" onclick={createQuery}>
								<PhIcon name="plus" />
								<span>{m.creds_new_query()}</span>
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
					aria-label={m.creds_credential_name()}
					value={cred.name}
					oninput={(e: Event) => {
						cred.name = (e.currentTarget as HTMLInputElement).value;
						store.debouncePersist(() => store.persistApiCredentials());
					}}
				/>
				<Button active={schemaOpen} onclick={() => (schemaOpen = !schemaOpen)}>
					<PhIcon name="sliders-horizontal" />
					<span>{m.creds_api_auth_fields()}</span>
				</Button>
				<Button onclick={duplicateCredential}>
					<PhIcon name="copy" />
					<span>{m.creds_duplicate()}</span>
				</Button>
				<Button danger onclick={deleteCredential}>
					<PhIcon name="trash" />
					<span>{m.creds_delete()}</span>
				</Button>
			</div>

			<div class="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-2">
				<div class="max-w-narrow">
					{#if schemaOpen}
						{@render apiSchemaEditor()}
					{/if}

					<div class="mb-2 mt-2 text-xs font-semibold text-ink-muted">{m.creds_values_come_from()}</div>
					<SegmentedControl
						items={sourceItems}
						value={cred.source}
						onChange={(id) => {
							cred.source = id as 'manual' | 'query';
							void store.persistApiCredentials();
						}}
					/>

					{#if cred.source === 'manual'}
						<div class="mb-2 mt-4 flex items-center justify-between gap-2">
							<span class="text-xs font-semibold text-ink-muted">{m.creds_name_fields({ name: api.name })}</span>
							{#if !schemaOpen}
								<Button variant="ghost" onclick={() => (schemaOpen = true)}>
									<PhIcon name="sliders-horizontal" size={14} />
									<span>{m.creds_edit_fields_auth()}</span>
								</Button>
							{/if}
						</div>
						{#if api.fields.length === 0}
							<div class="mb-3 flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2.5 text-xs text-ink-muted">
								<span>{m.creds_no_params_defined({ name: api.name })}</span>
								<Button onclick={() => (schemaOpen = true)}>
									<PhIcon name="plus" size={14} />
									<span>{m.creds_define_auth_fields()}</span>
								</Button>
							</div>
						{:else}
							{#each api.fields as field, idx (idx)}
								<Field label={field.label || field.key} hint={field.key} class="mb-3">
									{#if field.type === 'select' && field.options}
										<Select
											searchable={field.options.length > 8}
											searchPlaceholder={m.creds_search_options()}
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
							<div class="flex-1 text-xs font-semibold text-ink-muted">{m.creds_query()}</div>
							<Button
								variant="ghost"
								onclick={() => {
									if (cred.queryConfig.queryId) {
										store.querySel = cred.queryConfig.queryId;
									}
									sideTab = 'queries';
								}}
							>
								{m.creds_edit_queries()}
							</Button>
						</div>

						<Select
							searchable
							searchPlaceholder={m.creds_search_queries_placeholder()}
							aria-label={m.creds_credential_query()}
							options={querySelectOptions}
							value={cred.queryConfig.queryId}
							onChange={(val) => {
								cred.queryConfig.queryId = val;
								void store.persistApiCredentials();
							}}
						/>

						{#if selectedQuery}
							<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">{m.creds_parameters()}</div>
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
								<div class="text-ink-muted">{m.creds_query_no_params()}</div>
							{/if}

							<div class="mb-2 mt-4 flex items-center justify-between gap-2">
								<span class="text-xs font-semibold text-ink-muted">
									{selectedQuery.shape === 'kv'
										? m.creds_which_slug()
										: m.creds_which_column()}
								</span>
								{#if !schemaOpen}
									<Button variant="ghost" onclick={() => (schemaOpen = true)}>
										<PhIcon name="sliders-horizontal" size={14} />
										<span>{m.creds_edit_fields_auth()}</span>
									</Button>
								{/if}
							</div>
							{#if api.fields.length === 0}
								<div class="mb-3 flex items-center justify-between gap-2 rounded-r2 bg-field px-3 py-2.5 text-xs text-ink-muted">
									<span>{m.creds_no_params_defined({ name: api.name })}</span>
									<Button onclick={() => (schemaOpen = true)}>
										<PhIcon name="plus" size={14} />
										<span>{m.creds_define_auth_fields()}</span>
									</Button>
								</div>
							{:else}
								<div>
									{#each api.fields as field, idx (idx)}
										<div class="mb-1.5 grid grid-cols-row-map items-center gap-2">
											<Input
												mono
												aria-label={selectedQuery.shape === 'kv'
													? m.creds_slug_for_field({ field: field.label || field.key })
													: m.creds_column_for_field({ field: field.label || field.key })}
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
								<div class="flex-1 text-xs font-semibold text-ink-muted">{m.creds_loaded_values()}</div>
								<span class="tabular-nums text-ink-muted">
									{cred.queryConfig.cachedValues
										? m.creds_cached_time({ time: cred.queryConfig.cachedAt || '' })
										: m.creds_not_loaded()}
								</span>
								<Button disabled={refreshing} onclick={handleRefreshCredential}>
									<PhIcon name="arrows-clockwise" class={refreshing ? 'animate-spin' : ''} />
									<span>{refreshing
										? m.creds_loading()
										: cred.queryConfig.cachedValues
											? m.creds_refresh()
											: m.creds_load()}</span>
								</Button>
								<Button
									disabled={!cred.queryConfig.cachedValues}
									onclick={() => store.invalidateCredential(cred.id)}
								>
									<PhIcon name="prohibit" />
									<span>{m.creds_invalidate()}</span>
								</Button>
							</div>

							{#if refreshError}
								<StatusNotice tone="error" class="mb-3 rounded-r2">
									{refreshError}
								</StatusNotice>
							{/if}

							{#if cred.queryConfig.availableTags && cred.queryConfig.availableTags.length > 0}
								<Field
									label={m.creds_default_tag_loaded({
										count: String(cred.queryConfig.availableTags.length)
									})}
									class="mb-3"
								>
									<Select
										searchable={cred.queryConfig.availableTags.length > 6}
										searchPlaceholder={m.creds_search_tags()}
										aria-label={m.creds_default_tag()}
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

					<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">{m.creds_auth_method()}</div>
					<SegmentedControl
						class="mb-3"
						items={authModeItems}
						value={cred.authMode === 'custom' ? 'custom' : 'api'}
						onChange={(id) => setCredentialAuthMode(id as 'api' | 'custom')}
					/>

					{#if cred.authMode === 'custom'}
						<div class="mb-3 rounded-r3 bg-field p-3 shadow-inset-field">
							<div class="mb-2 flex flex-wrap gap-1.5">
								<Button onclick={() => applyCredentialAuthPreset('bearer')}>
									<PhIcon name="plus" size={14} />
									<span>{m.creds_preset_bearer()}</span>
								</Button>
								<Button onclick={() => applyCredentialAuthPreset('apikey-header')}>
									<PhIcon name="plus" size={14} />
									<span>{m.creds_preset_api_key_header()}</span>
								</Button>
								<Button onclick={() => applyCredentialAuthPreset('apikey-query')}>
									<PhIcon name="plus" size={14} />
									<span>{m.creds_preset_api_key_query()}</span>
								</Button>
								<Button onclick={() => applyCredentialAuthPreset('basic')}>
									<PhIcon name="plus" size={14} />
									<span>{m.creds_preset_basic()}</span>
								</Button>
								<Button onclick={addCredentialAuthRule}>
									<PhIcon name="plus" size={14} />
									<span>{m.creds_add_rule()}</span>
								</Button>
							</div>
							{#if (cred.auth?.length ?? 0) === 0}
								<div class="rounded-r1 bg-sheet px-3 py-2 text-xs text-ink-muted">
									{m.creds_no_custom_rules_prefix()} <code class="font-mono">username</code>/<code class="font-mono">password</code> {m.creds_no_custom_rules_suffix()}
								</div>
							{:else}
								<div class="space-y-1.5">
									{#each cred.auth ?? [] as rule, idx (idx)}
										<div class="flex items-center gap-1.5">
											<Select
												class="w-24 shrink-0"
												aria-label={m.creds_custom_auth_location()}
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
												aria-label={m.creds_custom_auth_name()}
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
												aria-label={m.creds_custom_auth_value_template()}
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
												aria-label={m.creds_remove_custom_auth_rule()}
												tooltip={m.creds_remove_custom_auth_rule()}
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

					<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">{m.creds_network()}</div>
					<Field label={m.creds_reach_api()} class="mb-3">
						<Select
							searchable
							searchPlaceholder={m.creds_search_ssh_tunnels()}
							aria-label={m.creds_reach_api()}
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
						<div>{m.creds_no_credentials_for({ name: api.name })}</div>
						<Button variant="primary" onclick={createCredential}>
							<PhIcon name="plus" />
							<span>{m.creds_new_credential()}</span>
						</Button>
					</div>

					<div class="mt-4">
						{@render apiSchemaEditor()}
					</div>
				</div>
			</div>
		{:else}
			<EmptyState description={m.creds_select_api_first()} />
		{/if}
	</Sheet>
</main>
