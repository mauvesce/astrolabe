<script lang="ts">
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, Field, Input, Modal, StatusNotice } from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let dirPath = $state<string>('');
	let picking = $state<boolean>(false);
	let saving = $state<boolean>(false);
	let error = $state<string>('');

	async function browseDirectory() {
		picking = true;
		error = '';
		try {
			const res = await fetch('/api/workspace/pick-directory', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{}'
			});
			const raw = await res.text();
			let body: { path?: string | null; cancelled?: boolean; error?: string } = {};
			try {
				body = raw ? (JSON.parse(raw) as typeof body) : {};
			} catch {
				body = { error: raw.trim() || `Folder picker failed (HTTP ${res.status}).` };
			}
			if (body.error) {
				error = body.error;
			} else if (!res.ok) {
				error = `Folder picker failed (HTTP ${res.status}).`;
			} else if (body.path) {
				dirPath = body.path;
			}
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to open folder picker.';
		} finally {
			picking = false;
		}
	}

	async function handleContinue() {
		const trimmed = dirPath.trim();
		if (!trimmed) {
			error = 'Please choose or enter a workspace directory.';
			return;
		}
		saving = true;
		error = '';
		try {
			const result = await store.setWorkspaceDirectory(trimmed);
			if (!result.ok) {
				error = result.error || 'Failed to save workspace directory.';
			}
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to save workspace directory.';
		} finally {
			saving = false;
		}
	}
</script>

<Modal
	open={!store.data.settings.dataDir?.trim()}
	title="Choose Workspace Directory"
	subtitle="Select where Astrolabe should store your APIs, connections, queries, and scripts."
	size="sm"
	closeOnBackdrop={false}
	closeOnEscape={false}
	showClose={false}
>
	<div class="p-5">
		<p class="mb-4 mt-0 text-pretty text-sm text-ink-muted">
			Your workspace files are stored as plain JSON and script files in this folder. App preferences
			and the workspace path are saved in your OS configuration directory.
		</p>

		<Field label="Workspace directory" class="mb-3">
			<div class="flex items-center gap-2">
				<Input
					mono
					class="flex-1"
					placeholder="/path/to/your/workspace"
					value={dirPath}
					oninput={(e: Event) => {
						dirPath = (e.currentTarget as HTMLInputElement).value;
						error = '';
					}}
					onkeydown={(e: KeyboardEvent) => {
						if (e.key === 'Enter' && dirPath.trim() && !saving) {
							void handleContinue();
						}
					}}
				/>
				<Button
					variant="default"
					disabled={picking || saving}
					onclick={browseDirectory}
				>
					<PhIcon name="folder-open" />
					<span>{picking ? 'Opening…' : 'Browse…'}</span>
				</Button>
			</div>
		</Field>

		{#if error}
			<StatusNotice tone="error" compact class="mt-2">
				{error}
			</StatusNotice>
		{/if}
	</div>

	{#snippet footer()}
		<Button
			variant="primary"
			disabled={!dirPath.trim() || saving || picking}
			onclick={handleContinue}
		>
			<span>{saving ? 'Saving…' : 'Continue'}</span>
		</Button>
	{/snippet}
</Modal>
