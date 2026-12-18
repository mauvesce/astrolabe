<script lang="ts">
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
			errorMessage = 'Paste JSON or XML, or select a file first.';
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
					errorMessage = json.error || 'That is not valid XML.';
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
				'That is not valid JSON or XML: ' + (err instanceof Error ? err.message : String(err));
		}
	}
</script>

<Modal bind:this={modalRef} open={true} {onClose} title="Import JSON / XML" size="sm" dirty={Boolean(rawText.trim())}>
	<div class="p-5">
		<CodeMirror
			language="auto"
			surface="field"
			compact
			lineWrapping
			class="mb-2.5 h-56"
			placeholder="Paste a JSON or XML response, or choose a file below"
			ariaLabel="JSON or XML response"
			bind:value={rawText}
		/>

		<input
			type="file"
			accept=".json,.xml,application/json,application/xml,text/xml"
			aria-label="Choose a JSON or XML file"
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
		<Button onclick={() => modalRef?.requestClose()}>Cancel</Button>
		<Button variant="primary" disabled={parsing} onclick={handleSubmit}>
			{parsing ? 'Parsing…' : 'View response'}
		</Button>
	{/snippet}
</Modal>
