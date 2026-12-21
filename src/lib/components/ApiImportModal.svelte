<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { untrack } from 'svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './ui/transitions';
	import {
		Button,
		CodeMirror,
		Field,
		Input,
		Modal,
		SegmentedControl,
		Select,
		StatusNotice,
		type SegmentedItem,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
		initialKind?: 'openapi' | 'wsdl';
		onClose: () => void;
	}

	let { store, initialKind = 'openapi', onClose }: Props = $props();

	let apiKind = $state<'openapi' | 'wsdl'>(untrack(() => initialKind));
	let sourceMode = $state<'url' | 'raw'>('url');
	let specUrl = $state<string>('');
	let rawContent = $state<string>('');
	let apiName = $state<string>('');
	let sshConnectionId = $state<string>('');
	let basicUser = $state<string>('');
	let basicPass = $state<string>('');
	let showAuth = $state<boolean>(false);

	let importing = $state<boolean>(false);
	let errorMessage = $state<string>('');
	let modalRef = $state<Modal | null>(null);

	let isDirty = $derived(
		Boolean(
			specUrl.trim() ||
				rawContent.trim() ||
				apiName.trim() ||
				basicUser.trim() ||
				basicPass
		)
	);

	let sshOptions = $derived(store.sshConnections);
	let sshSelectOptions = $derived<SelectOption[]>([
		{ value: '', label: m.api_import_direct() },
		...sshOptions.map((ssh) => ({
			value: ssh.id,
			label: m.api_import_through({ name: ssh.name, user: ssh.user, host: ssh.host }),
			keywords: `${ssh.name} ${ssh.user} ${ssh.host}`
		}))
	]);

	let kindItems = $derived<SegmentedItem[]>([
		{ id: 'openapi', label: m.api_import_kind_openapi() },
		{ id: 'wsdl', label: m.api_import_kind_wsdl() }
	]);

	let sourceItems = $derived<SegmentedItem[]>([
		{ id: 'url', label: m.api_import_source_url() },
		{ id: 'raw', label: m.api_import_source_raw() }
	]);

	async function handleFileSelect(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		rawContent = await file.text();
		errorMessage = '';
	}

	async function handleImport() {
		errorMessage = '';
		if (sourceMode === 'url' && !specUrl.trim()) {
			errorMessage =
				apiKind === 'openapi'
					? m.api_import_err_url_openapi()
					: m.api_import_err_url_wsdl();
			return;
		}
		if (sourceMode === 'raw' && !rawContent.trim()) {
			errorMessage =
				apiKind === 'openapi'
					? m.api_import_err_raw_openapi()
					: m.api_import_err_raw_wsdl();
			return;
		}

		importing = true;
		try {
			if (apiKind === 'openapi') {
				await store.importOpenApi({
					specUrl: sourceMode === 'url' ? specUrl.trim() || undefined : undefined,
					rawSpec: sourceMode === 'raw' ? rawContent.trim() : undefined,
					apiName: apiName.trim() || undefined,
					sshConnectionId: sourceMode === 'url' ? sshConnectionId || undefined : undefined,
					basicUser: sourceMode === 'url' && showAuth ? basicUser.trim() || undefined : undefined,
					basicPass: sourceMode === 'url' && showAuth ? basicPass || undefined : undefined
				});
			} else {
				await store.importWsdl({
					wsdlUrl: sourceMode === 'url' ? specUrl.trim() || undefined : undefined,
					rawWsdl: sourceMode === 'raw' ? rawContent.trim() : undefined,
					apiName: apiName.trim() || undefined,
					sshConnectionId: sshConnectionId || undefined,
					basicUser: showAuth ? basicUser.trim() || undefined : undefined,
					basicPass: showAuth ? basicPass || undefined : undefined
				});
			}
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : m.api_import_err_failed();
		} finally {
			importing = false;
		}
	}
</script>

<Modal bind:this={modalRef} open={true} {onClose} title={m.api_import_title()} size="sm" dirty={isDirty}>
	<div class="overflow-auto px-5 py-4">
		<!-- Protocol & source selectors -->
		<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
			<SegmentedControl
				items={kindItems}
				value={apiKind}
				ariaLabel={m.api_import_format_aria()}
				onChange={(id) => {
					apiKind = id as 'openapi' | 'wsdl';
					errorMessage = '';
				}}
			/>

			<SegmentedControl
				items={sourceItems}
				value={sourceMode}
				ariaLabel={m.api_import_source_aria()}
				onChange={(id) => {
					sourceMode = id as 'url' | 'raw';
					errorMessage = '';
				}}
			/>
		</div>

		{#if sourceMode === 'url'}
			<Field label={apiKind === 'openapi' ? m.api_import_url_label_openapi() : m.api_import_url_label_wsdl()} class="mb-3">
				<Input
					mono
					placeholder={apiKind === 'openapi'
						? 'https://api.example.com/openapi.json'
						: 'https://internal.example.com/services/HotelAvail?wsdl'}
					autocomplete="off"
					spellcheck={false}
					bind:value={specUrl}
				/>
			</Field>
		{:else}
			<Field label={apiKind === 'openapi' ? m.api_import_raw_label_openapi() : m.api_import_raw_label_wsdl()} class="mb-2.5">
				<CodeMirror
					language={apiKind === 'wsdl'
						? 'xml'
						: rawContent.trimStart().startsWith('{')
							? 'json'
							: 'yaml'}
					surface="field"
					compact
					lineWrapping
					class="h-44"
					placeholder={apiKind === 'openapi'
						? m.api_import_raw_placeholder_openapi()
						: m.api_import_raw_placeholder_wsdl()}
					ariaLabel={apiKind === 'openapi' ? m.api_import_raw_label_openapi() : m.api_import_raw_label_wsdl()}
					bind:value={rawContent}
				/>
			</Field>

			<input
				type="file"
				accept={apiKind === 'openapi'
					? '.json,.yaml,.yml,application/json,text/yaml'
					: '.wsdl,.xml,application/xml,text/xml'}
				aria-label={m.api_import_file_aria()}
				class="bench-input mb-3 h-auto py-1.5"
				onchange={handleFileSelect}
			/>
		{/if}

		{#if sourceMode === 'url' || apiKind === 'wsdl'}
			<Field label={m.api_import_ssh_label()} class="mb-3">
				{#snippet hintSlot()}
					<button
						type="button"
						class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
						onclick={() => {
							store.settingsSection = 'connections';
							store.modal = 'settings';
						}}
					>
						{m.api_import_ssh_manage()}
					</button>
				{/snippet}
				<Select
					searchable
					searchPlaceholder={m.api_import_ssh_search()}
					aria-label={m.api_import_ssh_aria()}
					options={sshSelectOptions}
					bind:value={sshConnectionId}
				/>
			</Field>
		{/if}

		<Field label={m.api_import_name_label()} hint={m.api_import_name_hint()} class="mb-3">
			<Input
				placeholder={apiKind === 'openapi'
					? m.api_import_name_ph_openapi()
					: m.api_import_name_ph_wsdl()}
				autocomplete="off"
				bind:value={apiName}
			/>
		</Field>

		{#if sourceMode === 'url' || apiKind === 'wsdl'}
			<div class="mb-2">
				<button
					type="button"
					class="flex items-center gap-1.5 border-0 bg-transparent p-0 text-xs font-medium text-ink-muted hover:text-ink"
					onclick={() => (showAuth = !showAuth)}
				>
					<span class="inline-grid transition-transform duration-150 ease-ui {showAuth ? 'rotate-90' : ''}">
						<PhIcon name="caret-right" size={13} />
					</span>
					<span>{m.api_import_basic_auth()}</span>
				</button>

				{#if showAuth}
					<div
						in:subtleShift={PANEL_IN}
						out:subtleShift={PANEL_OUT}
						class="mt-2 grid grid-cols-1 gap-x-3 md:grid-cols-2"
					>
						<Field label={m.api_import_username()} class="mb-2">
							<Input autocomplete="off" bind:value={basicUser} />
						</Field>
						<Field label={m.api_import_password()} class="mb-2">
							<Input type="password" autocomplete="off" bind:value={basicPass} />
						</Field>
					</div>
				{/if}
			</div>
		{/if}

		{#if errorMessage}
			<StatusNotice tone="error" compact class="mt-2">
				{errorMessage}
			</StatusNotice>
		{/if}
	</div>

	{#snippet footer()}
		<Button onclick={() => modalRef?.requestClose()}>{m.api_import_cancel()}</Button>
		<Button variant="primary" disabled={importing} onclick={handleImport}>
			<PhIcon name="cloud-arrow-down" size={15} />
			<span>
				{importing
					? m.api_import_importing()
					: apiKind === 'openapi'
						? m.api_import_btn_openapi()
						: m.api_import_btn_wsdl()}
			</span>
		</Button>
	{/snippet}
</Modal>
