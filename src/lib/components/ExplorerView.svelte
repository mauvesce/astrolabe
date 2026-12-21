<script lang="ts">
	import { untrack } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { HttpMethod } from '$lib/types/workspace';
	import { buildCurlCommand } from '$lib/utils/curl';
	import CredentialPicker from './CredentialPicker.svelte';
	import PhIcon from './PhIcon.svelte';
	import ResponseViewer from './ResponseViewer.svelte';
	import WorkspaceSidebarHeader from './WorkspaceSidebarHeader.svelte';
	import {
		Button,
		CodeMirror,
		EmptyState,
		Field,
		Input,
		Select,
		Sheet,
		Sidebar,
		SidebarItem,
		Tabs,
		Toolbar,
		type SelectOption,
		type TabItem
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let api = $derived(store.activeApi);
	let ep = $derived(store.activeEndpoint);
	let creds = $derived(store.apiCreds);
	let selectedCred = $derived(creds.find((c) => c.id === store.activeCredId));

	let viaConn = $derived(
		selectedCred?.via ? store.data.connections.find((c) => c.id === selectedCred.via) : undefined
	);

	let activeSubTab = $derived(ep?.method === 'GET' && store.rtab === 'body' ? 'params' : store.rtab);
	let subTabItems = $derived.by((): TabItem[] => {
		if (!ep || !api) return [];
		const items: TabItem[] = [
			{ id: 'params', label: m.explorer_tab_parameters(), count: ep.params.length },
			{ id: 'headers', label: m.explorer_tab_headers(), count: (ep.headers?.length ?? 0) + (api.headers?.length ?? 0) }
		];
		if (ep.method !== 'GET') {
			items.push({ id: 'body', label: m.explorer_tab_body() });
		}
		return items;
	});

	let endpointFilter = $state<string>('');
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let searchFocused = $state<boolean>(false);
	let searchHighlightIdx = $state<number>(0);

	let filteredEndpoints = $derived.by(() => {
		const list = api?.endpoints ?? [];
		const indexed = list.map((item, idx) => ({ item, idx }));
		const q = endpointFilter.trim().toLowerCase();
		if (!q) return indexed;
		return indexed.filter(
			({ item }) =>
				item.name.toLowerCase().includes(q) ||
				item.path.toLowerCase().includes(q) ||
				item.method.toLowerCase().includes(q)
		);
	});

	$effect(() => {
		const _len = filteredEndpoints.length;
		if (searchHighlightIdx >= _len) {
			searchHighlightIdx = 0;
		}
	});

	let lastQuickJump = untrack(() => store.quickJumpTrigger);
	$effect(() => {
		const trig = store.quickJumpTrigger;
		if (trig === lastQuickJump) return;
		lastQuickJump = trig;
		requestAnimationFrame(() => {
			searchInputEl?.focus();
			searchInputEl?.select();
		});
	});

	function handleEndpointSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			if (filteredEndpoints.length === 0) return;
			e.preventDefault();
			searchHighlightIdx = (searchHighlightIdx + 1) % filteredEndpoints.length;
		} else if (e.key === 'ArrowUp') {
			if (filteredEndpoints.length === 0) return;
			e.preventDefault();
			searchHighlightIdx =
				(searchHighlightIdx - 1 + filteredEndpoints.length) % filteredEndpoints.length;
		} else if (e.key === 'Enter') {
			const hit = filteredEndpoints[searchHighlightIdx];
			if (!hit) return;
			e.preventDefault();
			selectEndpoint(hit.idx);
			endpointFilter = '';
			searchHighlightIdx = 0;
			searchInputEl?.blur();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			endpointFilter = '';
			searchHighlightIdx = 0;
			searchInputEl?.blur();
		}
	}

	const methodColorClass: Record<HttpMethod, string> = {
		GET: 'text-method-get',
		POST: 'text-method-post',
		PUT: 'text-method-put',
		PATCH: 'text-method-put',
		DELETE: 'text-method-delete',
		SOAP: 'text-method-soap'
	};

	const methodOptions: SelectOption[] = (
		['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'SOAP'] as HttpMethod[]
	).map((m) => ({ value: m, label: m, mono: true }));

	type UrlSegment = { text: string; unresolved: boolean };

	let urlSegments = $derived.by((): UrlSegment[] => {
		if (!api || !ep) return [];
		const vals = store.resolvedCredValues(selectedCred, store.activeCredTag || undefined);
		const pv = (k: string) => ep.params.find((x) => x.key === k)?.value || `{${k}}`;
		const qs = ep.params
			.filter((x) => x.key && !ep.path.includes(`{${x.key}}`))
			.map((x) => `${x.key}=${x.value}`)
			.join('&');

		const rawUrl =
			api.base.replace(/\{(\w+)\}/g, (m, k) => vals[k] || m) +
			ep.path.replace(/\{(\w+)\}/g, (m, k) => pv(k)) +
			(ep.method === 'GET' && qs ? `?${qs}` : '');

		const parts: UrlSegment[] = [];
		const regex = /\{(\w+)\}/g;
		let lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = regex.exec(rawUrl)) !== null) {
			if (match.index > lastIndex) {
				parts.push({ text: rawUrl.slice(lastIndex, match.index), unresolved: false });
			}
			parts.push({ text: match[0], unresolved: true });
			lastIndex = regex.lastIndex;
		}
		if (lastIndex < rawUrl.length) {
			parts.push({ text: rawUrl.slice(lastIndex), unresolved: false });
		}
		return parts;
	});

	function selectEndpoint(index: number) {
		store.epIndex = index;
		store.response = null;
		store.filter = '';
	}

	function addEndpoint() {
		if (!api) return;
		api.endpoints.push({
			id: `ep_${uid()}`,
			method: api.protocol === 'soap' ? 'SOAP' : 'GET',
			path: '/new-endpoint',
			name: m.explorer_new_endpoint(),
			params: []
		});
		store.epIndex = api.endpoints.length - 1;
		store.response = null;
		void store.persistActiveApi();
	}

	function addParameter() {
		if (!ep) return;
		ep.params.push({ key: '', value: '' });
		store.debouncePersist(() => store.persistActiveApi());
	}

	function removeParameter(idx: number) {
		if (!ep) return;
		ep.params.splice(idx, 1);
		void store.persistActiveApi();
	}

	function addEndpointHeader() {
		if (!ep) return;
		if (!ep.headers) ep.headers = [];
		ep.headers.push({ key: '', value: '' });
		store.debouncePersist(() => store.persistActiveApi());
	}

	function removeEndpointHeader(idx: number) {
		if (!ep?.headers) return;
		ep.headers.splice(idx, 1);
		void store.persistActiveApi();
	}

	function addApiHeader() {
		if (!api) return;
		if (!api.headers) api.headers = [];
		api.headers.push({ key: '', value: '' });
		store.debouncePersist(() => store.persistActiveApi());
	}

	function removeApiHeader(idx: number) {
		if (!api?.headers) return;
		api.headers.splice(idx, 1);
		void store.persistActiveApi();
	}

	let copiedCurl = $state<boolean>(false);

	async function copyCurl() {
		if (!api || !ep) return;
		const credValues = store.resolvedCredValues(selectedCred, store.activeCredTag || undefined);
		const cmd = buildCurlCommand({
			api,
			endpoint: ep,
			credential: selectedCred,
			credValues,
			params: ep.params,
			headers: ep.headers,
			body: ep.body
		});
		try {
			await navigator.clipboard?.writeText(cmd);
			copiedCurl = true;
			setTimeout(() => {
				copiedCurl = false;
			}, 1400);
		} catch {
			// clipboard unavailable
		}
	}
</script>

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 transition-[grid-template-columns] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none {store.sidebarCollapsed.explorer
		? 'lg:grid-cols-explorer-collapsed'
		: 'lg:grid-cols-explorer'}"
>
	<!-- Endpoints sidebar -->
	<Sidebar
		collapsed={store.sidebarCollapsed.explorer}
		onToggleCollapse={() => store.toggleSidebar('explorer')}
		expandLabel={m.explorer_expand_sidebar()}
		collapseLabel={m.explorer_collapse_sidebar()}
		title={m.explorer_endpoints()}
		addLabel={m.explorer_add_endpoint()}
		onAdd={addEndpoint}
		bind:search={endpointFilter}
		bind:searchInputEl
		onSearchKeydown={handleEndpointSearchKeydown}
		onSearchFocus={() => {
			searchFocused = true;
			searchHighlightIdx = 0;
		}}
		onSearchBlur={() => (searchFocused = false)}
		searchPlaceholder={m.explorer_search_endpoints_placeholder()}
		searchAriaLabel={m.explorer_search_endpoints()}
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} />
		{/snippet}
		{#if api}
			{#if filteredEndpoints.length === 0 && endpointFilter.trim()}
				<EmptyState compact description={m.explorer_no_matching_endpoints()} />
			{:else}
				{#each filteredEndpoints as { item, idx }, listIdx (`${item.id || 'ep'}-${idx}`)}
					{@const isKbHighlighted = searchFocused && listIdx === searchHighlightIdx}
					<SidebarItem
						active={idx === store.epIndex}
						class={isKbHighlighted ? 'bg-hover ring-1 ring-inset ring-acc-border' : ''}
						onclick={() => selectEndpoint(idx)}
					>
						{#snippet leading()}
							<span class="w-9 flex-none font-mono text-method font-semibold {methodColorClass[item.method] || 'text-ink-muted'}">
								{item.method}
							</span>
						{/snippet}
						<span class="block truncate">{item.name}</span>
					</SidebarItem>
				{/each}
			{/if}
		{/if}
	</Sidebar>

	<!-- Center Request Sheet -->
	<Sheet>
		{#if ep && api}
			<Toolbar borderBottom>
				<div class="flex min-w-0 flex-1 items-center gap-2">
					<Select
						class="w-method-select flex-none font-medium"
						aria-label={m.explorer_method()}
						options={methodOptions}
						value={ep.method}
						onChange={(val) => {
							ep.method = val as HttpMethod;
							void store.persistActiveApi();
						}}
					/>

					<Input
						mono
						class="flex-1"
						aria-label={m.explorer_path()}
						autocomplete="off"
						spellcheck={false}
						value={ep.path}
						oninput={(e: Event) => {
							ep.path = (e.currentTarget as HTMLInputElement).value;
							store.debouncePersist(() => store.persistActiveApi());
						}}
					/>

					<Button
						variant="ghost"
						iconOnly
						aria-label={m.explorer_copy_curl_aria()}
						tooltip={copiedCurl ? m.explorer_copied_curl() : m.explorer_copy_curl()}
						onclick={copyCurl}
					>
						<PhIcon
							name="terminal"
							activeName="check"
							active={copiedCurl}
							class={copiedCurl ? 'text-acc' : ''}
						/>
					</Button>

					<Button
						variant="accent"
						tooltip={store.formatKeybind('action.runPrimary')
							? m.explorer_send_with_key({ key: store.formatKeybind('action.runPrimary') })
							: m.explorer_send_request()}
						disabled={store.responseLoading}
						onclick={() => store.sendRequest()}
					>
						<PhIcon name="play" size={15} class="translate-x-[0.5px]" />
						<span>{m.explorer_send()}</span>
					</Button>
				</div>
			</Toolbar>

			<div class="border-b border-line bg-recessed px-4 py-1.5 break-all font-mono text-[12px] text-ink-muted">
				{#each urlSegments as seg, idx (idx)}
					{#if seg.unresolved}
						<span class="font-medium text-warn">{seg.text}</span>
					{:else}
						<span>{seg.text}</span>
					{/if}
				{/each}
			</div>

			<div class="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-3">
				<Field
					label={m.explorer_credential()}
					hint={viaConn ? m.explorer_through({ name: viaConn.name }) : undefined}
					class="mb-3"
				>
					<CredentialPicker
						{store}
						credentialId={store.activeCredId}
						credentialTag={store.activeCredTag}
						adhocQueryId={store.adhocQueryId}
						adhocQueryParams={store.data.queries.find((q) => q.id === store.adhocQueryId)?.cache}
						adhocQueryTag={store.adhocQueryTag}
						ariaLabel={m.explorer_credential_aria()}
						onChange={(next) => {
							store.activeCredId = next.credentialId;
							store.activeCredTag = next.credentialTag || '';
							if (next.credentialId === 'q') {
								store.adhocQueryId = next.adhocQueryId || store.adhocQueryId;
								store.adhocQueryTag = next.adhocQueryTag || '';
								const qObj = store.data.queries.find((q) => q.id === store.adhocQueryId);
								if (qObj && next.adhocQueryParams) {
									qObj.cache = { ...qObj.cache, ...next.adhocQueryParams };
									void store.persistQuery(qObj);
								}
							} else {
								store.adhocQueryTag = '';
							}
						}}
					/>
				</Field>

				<Tabs
					class="mb-3 mt-4"
					items={subTabItems}
					value={activeSubTab}
					onChange={(id) => (store.rtab = id as typeof store.rtab)}
				/>

				{#if activeSubTab === 'params'}
					<div>
						{#each ep.params as param, idx (idx)}
							<div class="row-reveal mb-1.5 grid grid-cols-row-c3 items-center gap-2">
								<Input
									aria-label={m.explorer_name()}
									placeholder={m.explorer_name_placeholder()}
									autocomplete="off"
									spellcheck={false}
									value={param.key}
									oninput={(e: Event) => {
										param.key = (e.currentTarget as HTMLInputElement).value;
										store.debouncePersist(() => store.persistActiveApi());
									}}
								/>
								<Input
									aria-label={m.explorer_value()}
									placeholder={m.explorer_value_placeholder()}
									autocomplete="off"
									spellcheck={false}
									value={param.value}
									oninput={(e: Event) => {
										param.value = (e.currentTarget as HTMLInputElement).value;
										store.debouncePersist(() => store.persistActiveApi());
									}}
								/>
								<Button
									variant="ghost"
									iconOnly
									class="row-action"
									aria-label={m.explorer_remove_parameter()}
									tooltip={m.explorer_remove_parameter()}
									onclick={() => removeParameter(idx)}
								>
									<PhIcon name="x" />
								</Button>
							</div>
						{/each}
						<Button variant="ghost" onclick={addParameter}>
							<PhIcon name="plus" />
							<span>{m.explorer_add_parameter()}</span>
						</Button>
					</div>
				{:else if activeSubTab === 'headers'}
					<div>
						<div class="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-ink-muted">
							<span>{m.explorer_request_headers()}</span>
							<em class="text-xs not-italic opacity-90">{m.explorer_overrides_api_headers()}</em>
						</div>
						{#each ep.headers ?? [] as header, idx (idx)}
							<div class="row-reveal mb-1.5 grid grid-cols-row-c3 items-center gap-2">
								<Input
									aria-label={m.explorer_request_header_name()}
									placeholder="Header-Name"
									autocomplete="off"
									spellcheck={false}
									value={header.key}
									oninput={(e: Event) => {
										header.key = (e.currentTarget as HTMLInputElement).value;
										store.debouncePersist(() => store.persistActiveApi());
									}}
								/>
								<Input
									aria-label={m.explorer_request_header_value()}
									placeholder={m.explorer_value_or_cred({ token: '{cred}' })}
									autocomplete="off"
									spellcheck={false}
									value={header.value}
									oninput={(e: Event) => {
										header.value = (e.currentTarget as HTMLInputElement).value;
										store.debouncePersist(() => store.persistActiveApi());
									}}
								/>
								<Button
									variant="ghost"
									iconOnly
									class="row-action"
									aria-label={m.explorer_remove_request_header()}
									tooltip={m.explorer_remove_header()}
									onclick={() => removeEndpointHeader(idx)}
								>
									<PhIcon name="x" />
								</Button>
							</div>
						{/each}
						<Button variant="ghost" onclick={addEndpointHeader}>
							<PhIcon name="plus" />
							<span>{m.explorer_add_header()}</span>
						</Button>

						<div class="mt-5 pt-4 shadow-inset-top">
							<div class="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-ink-muted">
								<span>{m.explorer_api_headers_all()}</span>
								<em class="text-xs not-italic opacity-90">{m.explorer_applied_across({ name: api.name })}</em>
							</div>
							{#each api.headers ?? [] as apiHeader, idx (idx)}
								<div class="row-reveal mb-1.5 grid grid-cols-row-c3 items-center gap-2">
									<Input
										aria-label={m.explorer_api_header_name()}
										placeholder="Header-Name"
										autocomplete="off"
										spellcheck={false}
										value={apiHeader.key}
										oninput={(e: Event) => {
											apiHeader.key = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistActiveApi());
										}}
									/>
									<Input
										aria-label={m.explorer_api_header_value()}
										placeholder={m.explorer_value_or_cred({ token: '{cred}' })}
										autocomplete="off"
										spellcheck={false}
										value={apiHeader.value}
										oninput={(e: Event) => {
											apiHeader.value = (e.currentTarget as HTMLInputElement).value;
											store.debouncePersist(() => store.persistActiveApi());
										}}
									/>
									<Button
										variant="ghost"
										iconOnly
										class="row-action"
										aria-label={m.explorer_remove_api_header()}
										tooltip={m.explorer_remove_api_header()}
										onclick={() => removeApiHeader(idx)}
									>
										<PhIcon name="x" />
									</Button>
								</div>
							{/each}
							<Button variant="ghost" onclick={addApiHeader}>
								<PhIcon name="plus" />
								<span>{m.explorer_add_api_header()}</span>
							</Button>
						</div>
					</div>
				{:else}
					<div>
						<CodeMirror
							language={api.protocol === 'soap' ? 'xml' : 'auto'}
							surface="field"
							lineWrapping
							class="min-h-56 max-h-96"
							ariaLabel={m.explorer_body()}
							value={ep.body || ''}
							onChange={(val) => {
								ep.body = val;
								store.debouncePersist(() => store.persistActiveApi());
							}}
							onModEnter={() => {
								if (!store.responseLoading) {
									void store.sendRequest();
								}
							}}
						/>
					</div>
				{/if}
			</div>
		{:else}
			<EmptyState description={m.explorer_no_endpoint_selected()} />
		{/if}
	</Sheet>

	<!-- Right Response Sheet -->
	<ResponseViewer
		response={store.response}
		loading={store.responseLoading}
		filter={store.filter}
		rawView={store.rawView}
		onFilterChange={(v) => (store.filter = v)}
		onRawToggle={(v) => (store.rawView = v)}
		onOpenImport={() => (store.modal = 'import')}
	/>
</main>
