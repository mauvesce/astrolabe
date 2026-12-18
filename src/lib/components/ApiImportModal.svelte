<script lang="ts">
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
		{ value: '', label: 'Direct, no SSH tunnel' },
		...sshOptions.map((ssh) => ({
			value: ssh.id,
			label: `Through ${ssh.name} (${ssh.user}@${ssh.host})`,
			keywords: `${ssh.name} ${ssh.user} ${ssh.host}`
		}))
	]);

	const kindItems: SegmentedItem[] = [
		{ id: 'openapi', label: 'OpenAPI (JSON / YAML)' },
		{ id: 'wsdl', label: 'SOAP (WSDL)' }
	];

	const sourceItems: SegmentedItem[] = [
		{ id: 'url', label: 'From URL' },
		{ id: 'raw', label: 'Paste / File' }
	];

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
					? 'Enter an OpenAPI JSON/YAML URL to fetch.'
					: 'Enter a WSDL URL to fetch.';
			return;
		}
		if (sourceMode === 'raw' && !rawContent.trim()) {
			errorMessage =
				apiKind === 'openapi'
					? 'Paste an OpenAPI JSON/YAML spec or select a file first.'
					: 'Paste WSDL XML or select a .wsdl file first.';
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
			errorMessage = err instanceof Error ? err.message : 'Import failed.';
		} finally {
			importing = false;
		}
	}
</script>

<Modal bind:this={modalRef} open={true} {onClose} title="Import API" size="sm" dirty={isDirty}>
	<div class="overflow-auto px-5 py-4">
		<!-- Protocol & source selectors -->
		<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
			<SegmentedControl
				items={kindItems}
				value={apiKind}
				ariaLabel="Specification format"
				onChange={(id) => {
					apiKind = id as 'openapi' | 'wsdl';
					errorMessage = '';
				}}
			/>

			<SegmentedControl
				items={sourceItems}
				value={sourceMode}
				ariaLabel="Specification source"
				onChange={(id) => {
					sourceMode = id as 'url' | 'raw';
					errorMessage = '';
				}}
			/>
		</div>

		{#if sourceMode === 'url'}
			<Field label={apiKind === 'openapi' ? 'OpenAPI / Swagger URL' : 'WSDL URL'} class="mb-3">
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
			<Field label={apiKind === 'openapi' ? 'OpenAPI JSON or YAML' : 'WSDL XML'} class="mb-2.5">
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
						? 'Paste OpenAPI 3.x / Swagger 2.0 JSON or YAML'
						: 'Paste <wsdl:definitions>...</wsdl:definitions> XML'}
					ariaLabel={apiKind === 'openapi' ? 'OpenAPI JSON or YAML' : 'WSDL XML'}
					bind:value={rawContent}
				/>
			</Field>

			<input
				type="file"
				accept={apiKind === 'openapi'
					? '.json,.yaml,.yml,application/json,text/yaml'
					: '.wsdl,.xml,application/xml,text/xml'}
				aria-label="Choose a specification file"
				class="bench-input mb-3 h-auto py-1.5"
				onchange={handleFileSelect}
			/>
		{/if}

		{#if sourceMode === 'url' || apiKind === 'wsdl'}
			<Field label="SSH tunnel" class="mb-3">
				{#snippet hintSlot()}
					<button
						type="button"
						class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
						onclick={() => {
							store.settingsSection = 'connections';
							store.modal = 'settings';
						}}
					>
						Manage SSH connections
					</button>
				{/snippet}
				<Select
					searchable
					searchPlaceholder="Search SSH tunnels…"
					aria-label="Fetch through SSH tunnel"
					options={sshSelectOptions}
					bind:value={sshConnectionId}
				/>
			</Field>
		{/if}

		<Field label="API name" hint="optional" class="mb-3">
			<Input
				placeholder={apiKind === 'openapi'
					? 'Auto-detected from info.title'
					: 'Auto-detected from WSDL service'}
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
					<span>Basic auth</span>
				</button>

				{#if showAuth}
					<div
						in:subtleShift={PANEL_IN}
						out:subtleShift={PANEL_OUT}
						class="mt-2 grid grid-cols-1 gap-x-3 md:grid-cols-2"
					>
						<Field label="Username" class="mb-2">
							<Input autocomplete="off" bind:value={basicUser} />
						</Field>
						<Field label="Password" class="mb-2">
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
		<Button onclick={() => modalRef?.requestClose()}>Cancel</Button>
		<Button variant="primary" disabled={importing} onclick={handleImport}>
			<PhIcon name="cloud-arrow-down" size={15} />
			<span>
				{importing
					? 'Importing…'
					: apiKind === 'openapi'
						? 'Import OpenAPI'
						: 'Import WSDL'}
			</span>
		</Button>
	{/snippet}
</Modal>
