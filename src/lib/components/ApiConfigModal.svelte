<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, ConfirmModal, Field, Input, Modal } from './ui';

	interface Props {
		store: WorkspaceStore;
		open: boolean;
		onClose: () => void;
	}

	let { store, open, onClose }: Props = $props();

	let api = $derived(store.activeApi);
	let confirmDeleteOpen = $state<boolean>(false);
	let deleting = $state<boolean>(false);

	async function handleDeleteApi() {
		if (!api) return;
		deleting = true;
		try {
			await store.deleteApi(api.id);
			confirmDeleteOpen = false;
			onClose();
		} finally {
			deleting = false;
		}
	}

	function addHeader() {
		if (!api) return;
		if (!api.headers) api.headers = [];
		api.headers.push({ key: '', value: '' });
		void store.persistActiveApi();
	}

	function removeHeader(idx: number) {
		if (!api?.headers) return;
		api.headers.splice(idx, 1);
		void store.persistActiveApi();
	}
</script>

{#if api}
	<Modal
		{open}
		{onClose}
		title={api.name}
		subtitle={api.protocol.toUpperCase()}
		size="sm"
	>
		<div class="min-h-0 flex-1 overflow-auto p-5">
			<Field label={m.api_config_name_label()} class="mb-4">
				<Input
					autocomplete="off"
					placeholder={m.api_config_name_placeholder()}
					value={api.name}
					oninput={(e: Event) => {
						api.name = (e.currentTarget as HTMLInputElement).value;
						store.debouncePersist(() => store.persistActiveApi());
					}}
				/>
			</Field>

			<Field label={m.api_config_base_label()} hint={m.api_config_supports({ token: '{cred_key}' })} class="mb-4">
				<Input
					mono
					autocomplete="off"
					spellcheck={false}
					placeholder="https://api.example.com"
					value={api.base}
					oninput={(e: Event) => {
						api.base = (e.currentTarget as HTMLInputElement).value;
						store.debouncePersist(() => store.persistActiveApi());
					}}
				/>
			</Field>

			<div class="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-ink-muted">
				<span>{m.api_config_headers_title()}</span>
				<em class="font-mono text-xs not-italic opacity-90">{m.api_config_supports({ token: '{cred_key}' })}</em>
			</div>

			{#if (api.headers?.length ?? 0) > 0}
				<div class="mb-2 space-y-1.5">
					{#each api.headers ?? [] as apiHeader, hIdx (hIdx)}
						<div class="row-reveal grid grid-cols-row-c3 items-center gap-2">
							<Input
								mono
								aria-label={m.api_config_header_name_aria()}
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
								mono
								aria-label={m.api_config_header_value_aria()}
								placeholder={m.api_config_value_placeholder()}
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
								aria-label={m.api_config_remove_header_aria()}
								tooltip={m.api_config_remove_header_tooltip()}
								onclick={() => removeHeader(hIdx)}
							>
								<PhIcon name="x" />
							</Button>
						</div>
					{/each}
				</div>
			{/if}

			<Button variant="ghost" onclick={addHeader}>
				<PhIcon name="plus" />
				<span>{m.api_config_add_header()}</span>
			</Button>
		</div>

		{#snippet footer()}
			<div class="flex w-full items-center justify-between gap-2">
				<div>
					<Button
						variant="ghost"
						danger
						onclick={() => (confirmDeleteOpen = true)}
					>
						<PhIcon name="trash" size={14} />
						<span>{m.api_config_delete()}</span>
					</Button>
				</div>
				<div class="flex items-center gap-2">
					<Button variant="primary" onclick={onClose}>{m.api_config_done()}</Button>
				</div>
			</div>
		{/snippet}
	</Modal>

	<ConfirmModal
		open={confirmDeleteOpen}
		title={m.api_config_delete_title({ name: api.name })}
		message={m.api_config_delete_message()}
		confirmLabel={m.api_config_delete_confirm()}
		danger
		loading={deleting}
		onCancel={() => (confirmDeleteOpen = false)}
		onConfirm={handleDeleteApi}
	/>
{/if}
