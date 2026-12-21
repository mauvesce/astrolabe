<script lang="ts">
	import { untrack } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, Checkbox, Field, Input, Modal, SearchInput } from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let connFilter = $state<string>('');

	interface UnifiedDbConnItem {
		id: string;
		name: string;
		host: string;
		port: string | number;
		engine: string;
		dbCount?: number;
	}

	let allConnections = $derived.by<UnifiedDbConnItem[]>(() => {
		const map = new Map<string, UnifiedDbConnItem>();
		for (const c of store.dbExplorer.connections) {
			map.set(c.id, {
				id: c.id,
				name: c.name,
				host: c.host,
				port: c.port,
				engine: c.engine,
				dbCount: c.databases.length
			});
		}
		for (const c of store.dbConnections) {
			if (!map.has(c.id)) {
				map.set(c.id, {
					id: c.id,
					name: c.name,
					host: c.host,
					port: c.port,
					engine: c.engine
				});
			}
		}
		return Array.from(map.values());
	});

	let filteredConnections = $derived.by(() => {
		const q = connFilter.trim().toLowerCase();
		if (!q) return allConnections;
		return allConnections.filter(
			(c) =>
				c.name.toLowerCase().includes(q) ||
				c.host.toLowerCase().includes(q) ||
				c.engine.toLowerCase().includes(q)
		);
	});

	function toggleConnection(connId: string) {
		const modal = store.dbWorkspaceModal;
		if (!modal) return;
		if (modal.connectionIds.includes(connId)) {
			modal.connectionIds = modal.connectionIds.filter((id) => id !== connId);
		} else {
			modal.connectionIds = [...modal.connectionIds, connId];
		}
	}

	let modalRef = $state<Modal | null>(null);
	let initialSnapshot = $state<string>('');

	$effect(() => {
		const modal = store.dbWorkspaceModal;
		if (modal?.open) {
			initialSnapshot = untrack(() =>
				JSON.stringify({ name: modal.name, connectionIds: [...modal.connectionIds].sort() })
			);
		} else {
			initialSnapshot = '';
		}
	});

	let isDirty = $derived.by(() => {
		const modal = store.dbWorkspaceModal;
		if (!modal?.open) return false;
		return (
			JSON.stringify({ name: modal.name, connectionIds: [...modal.connectionIds].sort() }) !==
			initialSnapshot
		);
	});

	function close() {
		connFilter = '';
		store.dbWorkspaceModal = null;
	}
</script>

{#if store.dbWorkspaceModal?.open}
	{@const wm = store.dbWorkspaceModal}
	<Modal
		bind:this={modalRef}
		open={true}
		title={wm.mode === 'create' ? m.db_ws_new_title() : wm.name || m.db_ws_edit_title()}
		size="sm"
		dirty={isDirty}
		onClose={close}
	>
		<div class="space-y-3 p-5">
			<Field label={m.db_ws_name_label()}>
				<Input placeholder={m.db_ws_name_placeholder()} bind:value={wm.name} />
			</Field>

			<div class="space-y-2">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-medium tabular-nums text-ink-muted">
						{m.db_ws_connections_count({
							selected: String(wm.connectionIds.length),
							total: String(allConnections.length)
						})}
					</span>
					<div class="flex items-center gap-1">
						<Button
							variant="ghost"
							size="xs"
							onclick={() => (wm.connectionIds = allConnections.map((c) => c.id))}
						>
							{m.db_ws_all()}
						</Button>
						<Button variant="ghost" size="xs" onclick={() => (wm.connectionIds = [])}>
							{m.db_ws_none()}
						</Button>
					</div>
				</div>

				{#if allConnections.length > 5}
					<SearchInput
						bind:value={connFilter}
						size="sm"
						placeholder={m.db_ws_filter_placeholder()}
						ariaLabel={m.db_ws_filter_aria()}
					/>
				{/if}

				<div class="max-h-60 divide-y divide-line overflow-y-auto rounded-r1 bg-field px-2.5">
					{#if filteredConnections.length === 0}
						<div class="py-4 text-center text-xs text-ink-muted">{m.db_ws_no_matching()}</div>
					{:else}
						{#each filteredConnections as conn (conn.id)}
							<label class="flex cursor-pointer items-center justify-between gap-2 py-2 text-xs">
								<span class="flex min-w-0 items-center gap-2">
									<Checkbox
										checked={wm.connectionIds.includes(conn.id)}
										onChange={() => toggleConnection(conn.id)}
									/>
									<span class="min-w-0">
										<span class="block truncate font-medium text-ink">{conn.name}</span>
										<span class="block truncate font-mono text-method tabular-nums text-ink-muted">
											{conn.host}:{conn.port}{#if conn.dbCount !== undefined}
												{conn.dbCount === 1
													? m.db_ws_db_count_one()
													: m.db_ws_db_count_other({ count: String(conn.dbCount) })}
											{/if}
										</span>
									</span>
								</span>
								<span class="shrink-0 font-mono text-method uppercase text-ink-muted">
									{conn.engine}
								</span>
							</label>
						{/each}
					{/if}
				</div>
			</div>
		</div>

		{#snippet footer()}
			<div class="flex w-full items-center justify-between gap-2">
				<div>
					{#if wm.mode === 'edit' && wm.id && store.data.exportWorkspaces.length > 1}
						<Button
							variant="ghost"
							danger
							onclick={() => {
								if (wm.id) {
									connFilter = '';
									void store.deleteExportWorkspace(wm.id);
								}
							}}
						>
							<PhIcon name="trash" size={14} />
							<span>{m.common_delete()}</span>
						</Button>
					{/if}
				</div>
				<div class="flex items-center gap-2">
					<Button onclick={() => modalRef?.requestClose()}>{m.common_cancel()}</Button>
					<Button
						variant="primary"
						disabled={!wm.name.trim()}
						onclick={() => {
							connFilter = '';
							store.saveDbWorkspaceModal();
						}}
					>
						{wm.mode === 'create' ? m.db_ws_create_btn() : m.db_ws_save_btn()}
					</Button>
				</div>
			</div>
		{/snippet}
	</Modal>
{/if}
