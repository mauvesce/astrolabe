<script lang="ts">
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, Field, Input, Modal } from './ui';

	interface Props {
		store: WorkspaceStore;
		open: boolean;
		onClose: () => void;
	}

	let { store, open, onClose }: Props = $props();

	let api = $derived(store.activeApi);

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
		subtitle={`${api.protocol.toUpperCase()} · Base URL & default headers`}
		size="sm"
	>
		<div class="min-h-0 flex-1 overflow-auto p-5">
			<Field label="Base URL" hint={'supports {cred_key}'} class="mb-4">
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
				<span>API-wide headers</span>
				<em class="font-mono text-xs not-italic opacity-90">supports {'{cred_key}'}</em>
			</div>

			{#if (api.headers?.length ?? 0) === 0}
				<div class="mb-2 rounded-r1 bg-field px-3 py-2 text-xs text-ink-muted">
					No default headers configured for this API.
				</div>
			{:else}
				<div class="mb-2 space-y-1.5">
					{#each api.headers ?? [] as apiHeader, hIdx (hIdx)}
						<div class="row-reveal grid grid-cols-row-c3 items-center gap-2">
							<Input
								mono
								aria-label="API header name"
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
								aria-label="API header value"
								placeholder="value"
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
								aria-label="Remove API header"
								tooltip="Remove header"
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
				<span>Add API header</span>
			</Button>
		</div>

		{#snippet footer()}
			<Button variant="primary" onclick={onClose}>Done</Button>
		{/snippet}
	</Modal>
{/if}
