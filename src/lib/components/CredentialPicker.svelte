<script lang="ts">
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import * as m from '$lib/paraglide/messages';
	import PhIcon from './PhIcon.svelte';
	import { Button, Field, Input, Modal, Select, StatusNotice, type SelectOption } from './ui';

	export interface CredentialSelectionValue {
		credentialId: string;
		credentialTag?: string;
		adhocQueryId?: string;
		adhocQueryParams?: Record<string, string>;
		adhocQueryTag?: string;
	}

	interface Props {
		store: WorkspaceStore;
		credentialId: string;
		credentialTag?: string;
		adhocQueryId?: string;
		adhocQueryParams?: Record<string, string>;
		adhocQueryTag?: string;
		allowInherit?: boolean;
		compact?: boolean;
		ariaLabel?: string;
		onChange: (next: CredentialSelectionValue) => void;
	}

	let {
		store,
		credentialId,
		credentialTag = '',
		adhocQueryId = '',
		adhocQueryParams = {},
		adhocQueryTag = '',
		allowInherit = false,
		compact = false,
		ariaLabel,
		onChange
	}: Props = $props();

	let effAriaLabel = $derived(ariaLabel ?? m.cred_picker_default_aria());
	let open = $state<boolean>(false);

	let draftCredId = $state<string>('');
	let draftCredTag = $state<string>('');
	let draftQueryId = $state<string>('');
	let draftQueryParams = $state<Record<string, string>>({});
	let draftQueryTag = $state<string>('');
	let draftAdhocTags = $state<string[]>([]);
	let draftAdhocPreview = $state<Record<string, string> | null>(null);
	let busy = $state<boolean>(false);
	let pickerError = $state<string>('');

	let creds = $derived(store.apiCreds);
	let api = $derived(store.activeApi);
	let queries = $derived(store.data.queries);

	let selectedSaved = $derived(creds.find((c) => c.id === credentialId));
	let selectedAdhoc = $derived(queries.find((q) => q.id === (adhocQueryId || queries[0]?.id)));
	let draftSaved = $derived(creds.find((c) => c.id === draftCredId));
	let draftAdhocQuery = $derived(queries.find((q) => q.id === draftQueryId));

	let queryOptions = $derived<SelectOption[]>(
		queries.map((q) => ({ value: q.id, label: q.name }))
	);

	let savedTagOptions = $derived<SelectOption[]>(
		(draftSaved?.queryConfig.availableTags ?? []).map((tagName) => ({
			value: tagName,
			label: tagName
		}))
	);

	let adhocTagOptions = $derived<SelectOption[]>(
		draftAdhocTags.map((tagOpt) => ({
			value: tagOpt,
			label: tagOpt
		}))
	);

	let summaryText = $derived.by(() => {
		if (allowInherit && !credentialId) {
			return m.cred_picker_scenario_credential();
		}
		if (credentialId === 'q') {
			const qName = selectedAdhoc?.name || m.cred_picker_run_a_query();
			return adhocQueryTag ? `${qName} (${adhocQueryTag})` : qName;
		}
		if (selectedSaved) {
			const effectiveTag = credentialTag || selectedSaved.queryConfig.tag;
			return effectiveTag ? `${selectedSaved.name} (${effectiveTag})` : selectedSaved.name;
		}
		return m.cred_picker_select_credential();
	});

	let hasCustomOverride = $derived(
		allowInherit ? Boolean(credentialId) : Boolean(credentialTag || credentialId === 'q')
	);

	function openPicker() {
		draftCredId = credentialId;
		draftCredTag = credentialTag || '';
		draftQueryId = adhocQueryId || store.adhocQueryId || queries[0]?.id || '';
		const qObj = queries.find((q) => q.id === draftQueryId);
		draftQueryParams = { ...(qObj?.cache ?? {}), ...(adhocQueryParams ?? {}) };
		draftQueryTag = adhocQueryTag || '';
		draftAdhocTags = draftQueryTag ? [draftQueryTag] : [];
		draftAdhocPreview = null;
		pickerError = '';
		open = true;
	}

	function closePicker() {
		open = false;
	}

	function applySelection() {
		if (draftCredId === 'q') {
			onChange({
				credentialId: 'q',
				credentialTag: undefined,
				adhocQueryId: draftQueryId,
				adhocQueryParams: { ...draftQueryParams },
				adhocQueryTag: draftQueryTag || undefined
			});
		} else if (allowInherit && !draftCredId) {
			onChange({
				credentialId: '',
				credentialTag: undefined,
				adhocQueryId: undefined,
				adhocQueryParams: undefined,
				adhocQueryTag: undefined
			});
		} else {
			onChange({
				credentialId: draftCredId,
				credentialTag: draftCredTag || undefined,
				adhocQueryId: undefined,
				adhocQueryParams: undefined,
				adhocQueryTag: undefined
			});
		}
		open = false;
	}

	async function loadSavedTags() {
		if (!draftSaved) return;
		busy = true;
		pickerError = '';
		try {
			await store.refreshCredential(draftSaved.id, draftCredTag || undefined);
			draftCredTag = draftCredTag || draftSaved.queryConfig.tag || draftSaved.queryConfig.availableTags?.[0] || '';
		} catch (err) {
			pickerError = err instanceof Error ? err.message : m.cred_picker_load_query_failed();
		} finally {
			busy = false;
		}
	}

	async function previewAdhoc() {
		if (!draftQueryId || !api) return;
		busy = true;
		pickerError = '';
		try {
			const res = await store.previewQuery(
				draftQueryId,
				api.id,
				draftQueryParams,
				draftQueryTag || undefined
			);
			draftAdhocTags = res.availableTags;
			draftQueryTag = res.selectedTag || '';
			draftAdhocPreview = res.values;
		} catch (err) {
			pickerError = err instanceof Error ? err.message : m.cred_picker_run_query_failed();
			draftAdhocPreview = null;
		} finally {
			busy = false;
		}
	}
</script>

{#if compact}
	<Button
		variant="ghost"
		iconOnly
		class={hasCustomOverride ? 'text-acc' : 'text-ink-muted'}
		aria-label={`${effAriaLabel}: ${summaryText}`}
		tooltip={m.cred_picker_tooltip({ summary: summaryText })}
		onclick={openPicker}
	>
		<PhIcon name="key" size={16} />
	</Button>
{:else}
	<Button
		class="w-full justify-between font-normal"
		aria-label={effAriaLabel}
		onclick={openPicker}
	>
		<span class="flex min-w-0 items-center gap-2">
			<PhIcon name="key" size={15} class="flex-none text-ink-muted" />
			<span class="truncate">{summaryText}</span>
		</span>
		<PhIcon
			name="caret-down"
			size={13}
			class="flex-none text-ink-muted transition-transform duration-150 ease-ui {open ? 'rotate-180' : ''}"
		/>
	</Button>
{/if}

<Modal {open} onClose={closePicker} size="sm" ariaLabel={m.cred_picker_choose_credential()}>
	{#snippet header()}
		<div class="flex items-center justify-between px-4 py-3 shadow-inset-line">
			<div class="flex items-center gap-2 text-sm font-semibold">
				<PhIcon name="key" size={16} class="text-ink-muted" />
				<span>{m.cred_picker_title()}</span>
			</div>
			<Button variant="ghost" iconOnly aria-label={m.cred_picker_close()} tooltip={m.cred_picker_close()} onclick={closePicker}>
				<PhIcon name="x" />
			</Button>
		</div>
	{/snippet}

	<div class="min-h-0 flex-1 overflow-auto p-4">
		{#if pickerError}
			<StatusNotice tone="error" class="mb-3">{pickerError}</StatusNotice>
		{/if}

		<div class="mb-2 text-xs font-semibold text-ink-muted">{m.cred_picker_source()}</div>
		<div class="flex flex-col gap-1">
			{#if allowInherit}
				<button
					type="button"
					class="flex items-center justify-between rounded-r2 px-3 py-2 text-left transition-colors duration-100 ease-ui {!draftCredId
						? 'bg-sel font-medium'
						: 'hover:bg-hover'}"
					onclick={() => {
						draftCredId = '';
						draftCredTag = '';
						pickerError = '';
					}}
				>
					<span>{m.cred_picker_scenario_credential()}</span>
					<span class="text-xs text-ink-muted">{m.cred_picker_inherit()}</span>
				</button>
			{/if}

			{#each creds as c (c.id)}
				{@const cTags = c.queryConfig.availableTags ?? []}
				<button
					type="button"
					class="flex items-center justify-between rounded-r2 px-3 py-2 text-left transition-colors duration-100 ease-ui {draftCredId === c.id
						? 'bg-sel font-medium'
						: 'hover:bg-hover'}"
					onclick={() => {
						draftCredId = c.id;
						draftCredTag = c.queryConfig.tag || cTags[0] || '';
						pickerError = '';
					}}
				>
					<span class="min-w-0 truncate">{c.name}</span>
					<span class="ml-2 flex-none font-mono text-xs tabular-nums text-ink-muted">
						{#if c.source === 'manual'}
							{m.cred_picker_manual()}
						{:else if cTags.length > 0}
							{cTags.length === 1 ? m.cred_picker_tags_one({ count: String(cTags.length) }) : m.cred_picker_tags_other({ count: String(cTags.length) })}
						{:else}
							{m.cred_picker_query()}
						{/if}
					</span>
				</button>
			{/each}

			<button
				type="button"
				class="flex items-center justify-between rounded-r2 px-3 py-2 text-left transition-colors duration-100 ease-ui {draftCredId === 'q'
					? 'bg-sel font-medium'
					: 'hover:bg-hover'}"
				onclick={() => {
					draftCredId = 'q';
					pickerError = '';
				}}
			>
				<span>{m.cred_picker_run_query_ellipsis()}</span>
				<span class="font-mono text-xs text-ink-muted">{m.cred_picker_without_saving()}</span>
			</button>
		</div>

		{#if draftSaved && draftSaved.source === 'query'}
			{@const availableTags = draftSaved.queryConfig.availableTags ?? []}
			<div class="mt-4 rounded-r2 bg-field p-3">
				<div class="mb-2 flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-ink-muted">{m.cred_picker_query_tag()}</span>
					<Button size="sm" disabled={busy} onclick={loadSavedTags}>
						<PhIcon name="arrows-clockwise" size={14} />
						<span>{busy ? m.cred_picker_loading() : m.cred_picker_load_tags()}</span>
					</Button>
				</div>

				{#if availableTags.length > 0}
					<Field label={m.cred_picker_select_tag()}>
						<Select
							searchable={availableTags.length > 6}
							searchPlaceholder={m.cred_picker_search_tags()}
							aria-label={m.cred_picker_select_tag()}
							options={savedTagOptions}
							value={draftCredTag || availableTags[0]}
							onChange={(val) => {
								draftCredTag = val;
							}}
						/>
					</Field>
				{:else}
					<div class="text-xs text-ink-muted">
						{m.cred_picker_single_set()}
					</div>
				{/if}
			</div>
		{/if}

		{#if draftCredId === 'q'}
			<div class="mt-4 rounded-r2 bg-field p-3">
				<Field label={m.cred_picker_query_label()} class="mb-3">
					<Select
						searchable
						searchPlaceholder={m.cred_picker_search_queries()}
						aria-label={m.cred_picker_query_label()}
						options={queryOptions}
						value={draftQueryId}
						onChange={(val) => {
							draftQueryId = val;
							const nextQ = queries.find((q) => q.id === draftQueryId);
							draftQueryParams = { ...(nextQ?.cache ?? {}) };
							draftQueryTag = '';
							draftAdhocTags = [];
							draftAdhocPreview = null;
							pickerError = '';
						}}
					/>
				</Field>

				{#if draftAdhocQuery && draftAdhocQuery.params.length > 0}
					{#each draftAdhocQuery.params as paramName (paramName)}
						<Field label={paramName} labelClass="font-mono" class="mb-2.5">
							<Input
								mono
								autocomplete="off"
								spellcheck={false}
								value={draftQueryParams[paramName] ?? ''}
								oninput={(e: Event) => {
									draftQueryParams = {
										...draftQueryParams,
										[paramName]: (e.currentTarget as HTMLInputElement).value
									};
								}}
							/>
						</Field>
					{/each}
				{/if}

				<div class="mt-2 flex items-center justify-between gap-2">
					<span class="text-xs text-ink-muted">{m.cred_picker_preview_hint()}</span>
					<Button size="sm" disabled={busy || !draftQueryId} onclick={previewAdhoc}>
						<PhIcon name="play" size={13} />
						<span>{busy ? m.cred_picker_running() : m.cred_picker_run_query()}</span>
					</Button>
				</div>

				{#if draftAdhocTags.length > 0}
					<Field label={m.cred_picker_tag()} class="mt-3">
						<Select
							searchable={draftAdhocTags.length > 6}
							searchPlaceholder={m.cred_picker_search_tags()}
							aria-label={m.cred_picker_tag()}
							options={adhocTagOptions}
							value={draftQueryTag || draftAdhocTags[0]}
							onChange={(val) => {
								draftQueryTag = val;
								void previewAdhoc();
							}}
						/>
					</Field>
				{/if}

				{#if draftAdhocPreview}
					<div class="mt-3 rounded-r1 bg-sheet p-2.5 text-xs shadow-elev-s">
						{#each Object.entries(draftAdhocPreview) as [k, v] (k)}
							<div class="grid grid-cols-row-kv gap-2 py-0.5">
								<span class="truncate font-mono text-ink-muted">{k}</span>
								<span class="truncate font-mono">{v}</span>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#snippet footer()}
		<Button onclick={closePicker}>{m.cred_picker_cancel()}</Button>
		<Button variant="primary" onclick={applySelection}>{m.cred_picker_apply()}</Button>
	{/snippet}
</Modal>
