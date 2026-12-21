<script lang="ts">
	import { tick } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import type { ResponsePayload } from '$lib/types/workspace';
	import JsonTreeNode, { type CopyKind, type CopyNodeEvent } from './JsonTreeNode.svelte';
	import PhIcon from './PhIcon.svelte';
	import ResponseViewer from './ResponseViewer.svelte';
	import {
		Button,
		EmptyState,
		Modal,
		SearchInput,
		SegmentedControl,
		Sheet,
		StatItem,
		StatusNotice,
		Tabs,
		Toolbar,
		type TabItem
	} from './ui';

	interface Props {
		response: ResponsePayload | null;
		loading?: boolean;
		filter?: string;
		rawView?: boolean;
		showImport?: boolean;
		isPopout?: boolean;
		headerLabel?: string;
		emptyMessage?: string;
		copyPathWrapper?: (path: string) => string;
		actionSummaries?: string[];
		class?: string;
		onFilterChange?: (val: string) => void;
		onRawToggle?: (raw: boolean) => void;
		onOpenImport?: () => void;
		onClosePopout?: () => void;
	}

	let {
		response,
		loading = false,
		filter = '',
		rawView = false,
		showImport = true,
		isPopout = false,
		headerLabel,
		emptyMessage,
		copyPathWrapper,
		actionSummaries = [],
		class: extraClass = '',
		onFilterChange,
		onRawToggle,
		onOpenImport,
		onClosePopout
	}: Props = $props();

	let expandSignal = $state<number>(0);
	let copiedAll = $state<boolean>(false);
	let copiedHint = $state<string>('');
	let popoutOpen = $state<boolean>(false);
	let searchOpen = $state<boolean>(false);
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let detailTab = $state<'body' | 'headers' | 'request'>('body');
	let copyMode = $state<CopyKind>('value');

	let responseHeaderEntries = $derived(Object.entries(response?.headers ?? {}));
	let requestHeaderEntries = $derived(Object.entries(response?.requestDetails?.headers ?? {}));
	let hasRequestDetails = $derived(Boolean(response?.requestDetails));

	let detailTabItems = $derived.by((): TabItem[] => {
		const items: TabItem[] = [
			{ id: 'body', label: m.response_tab_body() },
			{ id: 'headers', label: m.response_tab_headers(), count: responseHeaderEntries.length }
		];
		if (hasRequestDetails) {
			items.push({ id: 'request', label: m.response_tab_request() });
		}
		return items;
	});

	let viewItems = $derived([
		{ id: 'tree', label: m.response_tree() },
		{ id: 'raw', label: m.response_raw() }
	]);
	let copyModeItems = $derived([
		{ id: 'value', label: m.json_tree_value() },
		{ id: 'path', label: m.json_tree_path() },
		{ id: 'both', label: m.json_tree_both() }
	]);
	let effEmptyMessage = $derived(emptyMessage || m.response_default_empty());
	let popoutHeaderLabel = $derived(headerLabel || m.response_default_header());

	function formatBytes(bytes?: number): string {
		if (bytes === undefined || Number.isNaN(bytes)) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	let computedSizeBytes = $derived.by(() => {
		if (!response) return undefined;
		if (typeof response.sizeBytes === 'number') return response.sizeBytes;
		const text =
			response.rawText ||
			(response.data !== undefined ? JSON.stringify(response.data) : '');
		return text ? new TextEncoder().encode(text).length : 0;
	});

	async function openSearchBar() {
		searchOpen = true;
		detailTab = 'body';
		await tick();
		searchInputEl?.focus();
	}

	function closeSearchBar() {
		searchOpen = false;
	}

	function handleExpandAll() {
		expandSignal = Math.abs(expandSignal) + 1;
	}

	function handleCollapseAll() {
		expandSignal = -(Math.abs(expandSignal) + 1);
	}

	async function copyText(text: string, hintLabel?: string) {
		try {
			await navigator.clipboard?.writeText(text);
			if (hintLabel) {
				copiedHint = hintLabel;
			} else {
				copiedAll = true;
				setTimeout(() => {
					copiedAll = false;
				}, 1400);
			}
		} catch {
			// clipboard unavailable
		}
	}

	async function handleCopyCurrentTab() {
		if (!response) return;
		if (detailTab === 'headers') {
			await copyText(JSON.stringify(response.headers ?? {}, null, 2));
			return;
		}
		if (detailTab === 'request' && response.requestDetails) {
			await copyText(JSON.stringify(response.requestDetails, null, 2));
			return;
		}
		const text =
			response.format === 'xml'
				? response.rawText
				: JSON.stringify(response.data ?? '', null, 2);
		await copyText(text);
	}

	async function handleCopyNode(ev: CopyNodeEvent) {
		let targetText = ev.text;
		if (ev.kind === 'path' && copyPathWrapper) {
			targetText = copyPathWrapper(ev.path);
		}
		const label =
			ev.kind === 'path'
				? m.response_copied_path({ path: targetText })
				: ev.kind === 'both'
					? m.response_copied_both()
					: m.response_copied_value();
		await copyText(targetText, label);
	}

	$effect(() => {
		if (response) {
			copiedHint = '';
			if (detailTab === 'request' && !response.requestDetails) {
				detailTab = 'body';
			}
		}
	});
</script>

<Sheet minHeight={false} class={extraClass}>
	{#if headerLabel}
		<div class="flex h-10 items-center justify-between gap-2 border-b border-line bg-panel px-3 text-[12.5px] font-medium text-ink-muted">
			<span class="truncate">{headerLabel}</span>
			{#if response?.status}
				<span class="font-mono text-[12px] font-normal tabular-nums {response.status >= 200 && response.status < 300 ? 'text-acc' : 'text-danger'}">
					{response.status} {response.status >= 200 && response.status < 300 ? 'OK' : 'ERR'} · {response.ms} ms
				</span>
			{/if}
		</div>
	{/if}

	<!-- Top Toolbar OR Search Replacement Bar -->
	{#if searchOpen}
		<Toolbar borderBottom>
			<div class="flex min-w-0 flex-1 items-center gap-1.5">
				<SearchInput
					bind:inputEl={searchInputEl}
					size="md"
					class="min-w-0 flex-1"
					placeholder={m.response_filter_placeholder()}
					ariaLabel={m.response_filter_aria()}
					value={filter}
					disabled={!response || loading}
					onClear={() => onFilterChange?.('')}
					oninput={(e: Event) => onFilterChange?.((e.currentTarget as HTMLInputElement).value)}
					onkeydown={(e: KeyboardEvent) => {
						if (e.key === 'Escape') {
							e.stopPropagation();
							if (filter) {
								onFilterChange?.('');
							} else {
								closeSearchBar();
							}
						}
					}}
				/>

				<Button onclick={closeSearchBar}>{m.response_done()}</Button>
			</div>
		</Toolbar>
	{:else}
		<Toolbar borderBottom>
			<div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
				<div class="flex shrink-0 items-center gap-1.5">
					<Button
						variant="ghost"
						iconOnly
						active={Boolean(filter.trim())}
						class={filter.trim() ? 'text-acc' : ''}
						aria-label={m.response_filter_aria()}
						tooltip={filter.trim() ? m.response_filtering({ query: filter }) : m.response_search_filter()}
						disabled={!response || loading}
						onclick={openSearchBar}
					>
						<PhIcon name="magnifying-glass" />
					</Button>

					{#if detailTab === 'body'}
						<SegmentedControl
							items={viewItems}
							value={rawView ? 'raw' : 'tree'}
							size="md"
							ariaLabel={m.response_view()}
							onChange={(id) => onRawToggle?.(id === 'raw')}
						/>
					{/if}
				</div>

				<div class="ml-auto flex shrink-0 items-center gap-1">
					{#if detailTab === 'body'}
						<Button
							variant="ghost"
							iconOnly
							aria-label={m.response_expand_all()}
							tooltip={m.response_expand_all()}
							disabled={!response || loading || rawView}
							onclick={handleExpandAll}
						>
							<PhIcon name="caret-double-down" />
						</Button>

						<Button
							variant="ghost"
							iconOnly
							aria-label={m.response_collapse_all()}
							tooltip={m.response_collapse_all()}
							disabled={!response || loading || rawView}
							onclick={handleCollapseAll}
						>
							<PhIcon name="caret-double-up" />
						</Button>
					{/if}

					<Button
						variant="ghost"
						iconOnly
						aria-label={detailTab === 'body' ? m.response_copy_body_aria() : detailTab === 'headers' ? m.response_copy_headers_aria() : m.response_copy_request_aria()}
						tooltip={detailTab === 'body' ? m.response_copy_body() : detailTab === 'headers' ? m.response_copy_headers_json() : m.response_copy_request()}
						disabled={!response || loading}
						onclick={handleCopyCurrentTab}
					>
						<PhIcon
							name="copy"
							activeName="check"
							active={copiedAll}
							class={copiedAll ? 'text-method-get' : ''}
						/>
					</Button>

					{#if !isPopout}
						<Button
							variant="ghost"
							iconOnly
							aria-label={m.response_popout()}
							tooltip={m.response_popout()}
							disabled={!response || loading}
							onclick={() => (popoutOpen = true)}
						>
							<PhIcon name="arrows-out" />
						</Button>
					{:else}
						<Button
							variant="ghost"
							iconOnly
							aria-label={m.response_close_popout()}
							tooltip={m.response_close_popout()}
							onclick={() => onClosePopout?.()}
						>
							<PhIcon name="arrows-in" />
						</Button>
					{/if}

					{#if showImport}
						<Button
							aria-label={m.response_import_response()}
							tooltip={m.response_import_response()}
							onclick={() => onOpenImport?.()}
						>
							<PhIcon name="upload-simple" />
							<span class="toolbar-label-sm">{m.response_import()}</span>
						</Button>
					{/if}
				</div>
			</div>
		</Toolbar>
	{/if}

	{#if loading}
		<div class="flex flex-1 flex-col gap-3 px-4 py-6">
			<div class="text-xs font-medium text-ink-muted">{m.response_sending()}</div>
			<div class="space-y-2 opacity-60">
				<div class="h-3.5 w-3/4 animate-pulse rounded bg-sel"></div>
				<div class="h-3.5 w-1/2 animate-pulse rounded bg-sel"></div>
				<div class="h-3.5 w-5/6 animate-pulse rounded bg-sel"></div>
				<div class="h-3.5 w-2/3 animate-pulse rounded bg-sel"></div>
			</div>
		</div>
	{:else if response}
		{#if response.error}
			<StatusNotice tone="error" class="mx-4 mb-2">
				{response.error}
			</StatusNotice>
		{/if}

		<!-- Detail Tabs (Body / Headers / Request) + Summary Telemetry -->
		<Tabs
			size="sm"
			class="px-4"
			items={detailTabItems}
			value={detailTab}
			onChange={(id) => (detailTab = id as typeof detailTab)}
		>
			{#snippet right()}
				<div class="pb-1.5 pt-0.5 text-xs text-ink-muted">
					{#if response.status}
						<span class="font-mono tabular-nums {response.status >= 400 ? 'text-danger' : ''}">
							{response.status}{response.statusText ? ` ${response.statusText}` : ''}
						</span>
						·
						<span class="font-mono tabular-nums">{response.ms}</span> ms
						{#if computedSizeBytes !== undefined}
							· <span class="font-mono tabular-nums">{formatBytes(computedSizeBytes)}</span>
						{/if}
						· <span class="font-mono uppercase">{response.format}</span>
					{:else}
						{m.response_imported({ format: response.format.toUpperCase() })}
					{/if}
				</div>
			{/snippet}
		</Tabs>

		{#if detailTab === 'body'}
			{#if !rawView}
				<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs text-ink-muted">
					<div class="flex items-center gap-1.5">
						<span>{m.response_click_copies()}</span>
						<SegmentedControl
							size="xs"
							ariaLabel={m.response_click_copy_mode_aria()}
							items={copyModeItems}
							value={copyMode}
							onChange={(id) => (copyMode = id as CopyKind)}
						/>
					</div>

					<div class="flex min-w-0 items-center gap-2">
						{#if filter.trim() && !searchOpen}
							<button
								type="button"
								class="inline-flex items-center gap-1 rounded bg-sel px-1.5 py-0.5 font-mono text-xs text-ink transition-[background-color,transform] duration-150 ease-ui hover:bg-hover active:scale-[0.98]"
								data-tip={m.response_edit_clear_filter()}
								onclick={() => onFilterChange?.('')}
							>
								<span class="truncate">"{filter}"</span>
								<PhIcon name="x" size={11} />
							</button>
						{/if}
						<span class="truncate">
							{copiedHint || m.response_hover_hint()}
						</span>
					</div>
				</div>
			{/if}

			{#if rawView}
				<div class="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-2">
					<pre
						class="m-0 overflow-auto rounded-r1 bg-field px-3 py-2.5 font-mono text-xs leading-relaxed"
					>{response.format === 'xml'
							? response.rawText
							: JSON.stringify(response.data, null, 2)}</pre>
				</div>
			{:else}
				<div class="jt min-h-0 flex-1 overflow-auto px-2 pb-3 pt-0.5">
					<JsonTreeNode
						value={response.data}
						query={filter}
						interactive={true}
						{expandSignal}
						{copyMode}
						onCopyNode={handleCopyNode}
					/>
				</div>
			{/if}
		{:else if detailTab === 'headers'}
			<div class="min-h-0 flex-1 overflow-auto p-4">
				<div class="mb-4 grid grid-cols-2 gap-2 rounded-r2 bg-field p-3 text-xs md:grid-cols-3">
					<StatItem
						label={m.response_status()}
						value="{response.status || '—'}{response.statusText ? ` ${response.statusText}` : ''}"
						tone={response.status >= 400 ? 'danger' : 'default'}
					/>
					<StatItem label={m.response_duration()} value="{response.ms} ms" />
					<StatItem
						label={m.response_size()}
						value={computedSizeBytes !== undefined ? formatBytes(computedSizeBytes) : '—'}
					/>
					<StatItem label={m.response_format()} value={response.format.toUpperCase()} />
					<StatItem
						label={m.response_source()}
						value={response.sourceLabel || '—'}
						class="col-span-2"
					/>
				</div>

				<div class="mb-2 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">
						{m.response_response_headers({ count: String(responseHeaderEntries.length) })}
					</span>
					{#if responseHeaderEntries.length > 0}
						<Button
							variant="ghost"
							size="sm"
							onclick={() => copyText(JSON.stringify(response.headers ?? {}, null, 2), m.response_copied_response_headers())}
						>
							<PhIcon name="copy" size={13} />
							<span>{m.response_copy_json()}</span>
						</Button>
					{/if}
				</div>

				{#if responseHeaderEntries.length === 0}
					<div class="rounded-r2 bg-field px-3 py-4 text-center text-xs text-ink-muted">
						{m.response_no_response_headers()}
					</div>
				{:else}
					<div class="divide-y divide-line rounded-r2 bg-field text-xs">
						{#each responseHeaderEntries as [hKey, hVal] (hKey)}
							<div class="row-reveal flex items-start gap-2 px-3 py-2">
								<span class="w-40 shrink-0 break-all font-mono font-medium text-ink-muted">
									{hKey}
								</span>
								<span class="min-w-0 flex-1 break-all font-mono text-ink">
									{hVal}
								</span>
								<button
									type="button"
									class="row-action shrink-0 rounded px-1.5 py-0.5 text-ink-muted hover:bg-sel hover:text-ink"
									data-tip={m.response_copy_header_value()}
									onclick={() => copyText(hVal, m.response_copied_key({ key: hKey }))}
								>
									{m.response_copy()}
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{:else if detailTab === 'request' && response.requestDetails}
			{@const req = response.requestDetails}
			<div class="min-h-0 flex-1 overflow-auto p-4">
				<div class="mb-4 rounded-r2 bg-field p-3 text-xs">
					<div class="mb-1 flex items-center justify-between gap-2 text-ink-muted">
						<span>{m.response_sent_url()}</span>
						<Button
							variant="ghost"
							size="xs"
							onclick={() => copyText(req.url, m.response_copied_request_url())}
						>
							<PhIcon name="copy" size={13} />
							<span>{m.response_copy_url()}</span>
						</Button>
					</div>
					<div class="flex items-start gap-2 break-all font-mono">
						<span class="shrink-0 font-semibold text-ink">{req.method}</span>
						<span class="min-w-0 flex-1 text-ink">{req.url}</span>
					</div>
					{#if req.via}
						<div class="mt-2 text-ink-muted">
							{m.response_transport()} <span class="font-mono text-ink">{m.response_ssh_tunnel({ via: String(req.via) })}</span>
						</div>
					{/if}
				</div>

				<div class="mb-2 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">
						{m.response_sent_headers({ count: String(requestHeaderEntries.length) })}
					</span>
					{#if requestHeaderEntries.length > 0}
						<Button
							variant="ghost"
							size="sm"
							onclick={() => copyText(JSON.stringify(req.headers, null, 2), m.response_copied_sent_headers())}
						>
							<PhIcon name="copy" size={13} />
							<span>{m.response_copy_json()}</span>
						</Button>
					{/if}
				</div>

				{#if requestHeaderEntries.length === 0}
					<div class="mb-4 rounded-r2 bg-field px-3 py-3 text-xs text-ink-muted">
						{m.response_no_custom_headers()}
					</div>
				{:else}
					<div class="mb-4 divide-y divide-line rounded-r2 bg-field text-xs">
						{#each requestHeaderEntries as [hKey, hVal] (hKey)}
							<div class="row-reveal flex items-start gap-2 px-3 py-2">
								<span class="w-40 shrink-0 break-all font-mono font-medium text-ink-muted">
									{hKey}
								</span>
								<span class="min-w-0 flex-1 break-all font-mono text-ink">
									{hVal}
								</span>
								<button
									type="button"
									class="row-action shrink-0 rounded px-1.5 py-0.5 text-ink-muted hover:bg-sel hover:text-ink"
									data-tip={m.response_copy_header_value()}
									onclick={() => copyText(hVal, m.response_copied_key({ key: hKey }))}
								>
									{m.response_copy()}
								</button>
							</div>
						{/each}
					</div>
				{/if}

				<div class="mb-2 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">{m.response_sent_body()}</span>
					{#if req.body}
						<Button
							variant="ghost"
							size="sm"
							onclick={() => copyText(req.body ?? '', m.response_copied_sent_body())}
						>
							<PhIcon name="copy" size={13} />
							<span>{m.response_copy_body_btn()}</span>
						</Button>
					{/if}
				</div>

				{#if req.body}
					<pre
						class="m-0 overflow-auto rounded-r2 bg-field px-3 py-2.5 font-mono text-xs leading-relaxed"
					>{req.body}</pre>
				{:else}
					<div class="rounded-r2 bg-field px-3 py-3 text-xs text-ink-muted">
						{m.response_no_request_body()}
					</div>
				{/if}
			</div>
		{/if}

		{#if actionSummaries.length > 0}
			<div class="px-4 py-2 text-xs text-ink-muted shadow-inset-top">
				{#each actionSummaries as summary, idx (idx)}
					<div class="truncate">{summary}</div>
				{/each}
			</div>
		{/if}
	{:else}
		<EmptyState
			description={effEmptyMessage}
		>
			{#if showImport}
				<Button onclick={() => onOpenImport?.()}>
					<PhIcon name="upload-simple" />
					<span>{m.response_import_json_xml()}</span>
				</Button>
			{/if}
		</EmptyState>
	{/if}
</Sheet>

{#if popoutOpen && !isPopout && response}
	<Modal
		open={popoutOpen}
		onClose={() => (popoutOpen = false)}
		size="full"
		showClose={false}
		ariaLabel={headerLabel || m.response_full_size_viewer()}
	>
		{#snippet header()}{/snippet}
		<ResponseViewer
			{response}
			{filter}
			{rawView}
			showImport={false}
			isPopout={true}
			headerLabel={popoutHeaderLabel}
			{copyPathWrapper}
			{actionSummaries}
			class="flex-1 rounded-none shadow-none"
			{onFilterChange}
			{onRawToggle}
			onClosePopout={() => (popoutOpen = false)}
		/>
	</Modal>
{/if}
