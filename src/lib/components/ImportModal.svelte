<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { ResponsePayload } from '$lib/types/workspace';
	import { Button, CodeMirror, Modal, StatusNotice } from './ui';

	interface Props {
		onImport: (payload: ResponsePayload) => void;
		onClose: () => void;
	}

	let { onImport, onClose }: Props = $props();

	let rawText = $state<string>('');
	let errorMessage = $state<string>('');
	let parsing = $state<boolean>(false);
	let modalRef = $state<Modal | null>(null);

	async function handleFileSelect(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		rawText = await file.text();
		errorMessage = '';
	}

	async function handleSubmit() {
		const trimmed = rawText.trim();
		if (!trimmed) {
			errorMessage = m.import_modal_err_empty();
			return;
		}
		errorMessage = '';

		if (trimmed.startsWith('<')) {
			parsing = true;
			try {
				const res = await fetch('/api/parse-xml', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ raw: trimmed })
				});
				const json = (await res.json()) as { data?: unknown; error?: string };
				if (!res.ok) {
					errorMessage = json.error || m.import_modal_err_xml();
					return;
				}
				onImport({
					status: 0,
					ms: 0,
					format: 'xml',
					rawText: trimmed,
					data: json.data
				});
			} finally {
				parsing = false;
			}
			return;
		}

		try {
			const parsed = JSON.parse(trimmed);
			onImport({
				status: 0,
				ms: 0,
				format: 'json',
				rawText: JSON.stringify(parsed, null, 2),
				data: parsed
			});
		} catch (err) {
			errorMessage =
				m.import_modal_err_invalid({
					error: err instanceof Error ? err.message : String(err)
				});
		}
	}
</script>

<Modal bind:this={modalRef} open={true} {onClose} title={m.import_modal_title()} size="sm" dirty={Boolean(rawText.trim())}>
	<div class="p-5">
		<CodeMirror
			language="auto"
			surface="field"
			compact
			lineWrapping
			class="mb-2.5 h-56"
			placeholder={m.import_modal_placeholder()}
			ariaLabel={m.import_modal_aria()}
			bind:value={rawText}
		/>

		<input
			type="file"
			accept=".json,.xml,application/json,application/xml,text/xml"
			aria-label={m.import_modal_file_aria()}
			class="bench-input h-auto py-1.5"
			onchange={handleFileSelect}
		/>

		{#if errorMessage}
			<StatusNotice tone="error" compact class="mt-2.5">
				{errorMessage}
			</StatusNotice>
		{/if}
	</div>

	{#snippet footer()}
		<Button onclick={() => modalRef?.requestClose()}>{m.import_modal_cancel()}</Button>
		<Button variant="primary" disabled={parsing} onclick={handleSubmit}>
			{parsing ? m.import_modal_parsing() : m.import_modal_view()}
		</Button>
	{/snippet}
</Modal>
