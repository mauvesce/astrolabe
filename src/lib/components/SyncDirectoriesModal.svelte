<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { SyncTarget, SyncTargetType, SyncWorkspace } from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import {
		Button,
		ConfirmModal,
		EmptyState,
		Field,
		Input,
		Modal,
		SegmentedControl,
		Select,
		SidebarItem,
		StatusNotice,
		ToggleChip,
		type SegmentedItem,
		type SelectOption
	} from './ui';

	interface Props {
		open: boolean;
		store: WorkspaceStore;
		workspace: SyncWorkspace;
		initialTargetId?: string;
		onClose: () => void;
	}

	let { open, store, workspace, initialTargetId = '', onClose }: Props = $props();

	let selectedTargetId = $state<string>('');
	let pickingLocalDir = $state<boolean>(false);
	let pickerError = $state<string>('');

	let targetTypeItems = $derived<SegmentedItem[]>([
		{ id: 'ssh', label: m.sync_ssh_server() },
		{ id: 'local', label: m.sync_local_folder() }
	]);

	let sshList = $derived(store.sshConnections);

	function jumpLabelFor(viaId?: string): string {
		if (!viaId) return '';
		const found = sshList.find((c) => c.id === viaId);
		return found?.name || viaId;
	}

	function jumpRouteFor(conn?: (typeof sshList)[number]): string {
		if (!conn?.via) return '';
		const hops: string[] = [];
		const seen = new Set<string>([conn.id]);
		let cursor: string | undefined = conn.via;
		while (cursor && !seen.has(cursor)) {
			seen.add(cursor);
			const parent = sshList.find((c) => c.id === cursor);
			if (!parent) {
				hops.push(cursor);
				break;
			}
			hops.push(parent.name || parent.id);
			cursor = parent.via;
		}
		return [...hops.reverse(), conn.name || conn.host].join(' → ');
	}

	let sshConnectionOptions = $derived<SelectOption[]>([
		{ value: '', label: m.sync_dirs_select_ssh() },
		...sshList.map((ssh) => ({
			value: ssh.id,
			label: ssh.via
				? m.sync_dirs_ssh_via({
						name: ssh.name,
						user: ssh.user,
						host: ssh.host,
						via: jumpLabelFor(ssh.via)
					})
				: `${ssh.name} (${ssh.user}@${ssh.host})`,
			keywords: `${ssh.name} ${ssh.user} ${ssh.host}`
		}))
	]);

	function isLocalTarget(target: SyncTarget): boolean {
		return target.type === 'local';
	}

	function isTargetConfigured(target: SyncTarget): boolean {
		return isLocalTarget(target) ? Boolean(target.workingDir.trim()) : Boolean(target.connectionId && target.workingDir.trim());
	}

	function connFor(target: SyncTarget) {
		return isLocalTarget(target) ? undefined : sshList.find((c) => c.id === target.connectionId);
	}

	function targetTitle(target: SyncTarget): string {
		if (target.label.trim()) return target.label.trim();
		if (isLocalTarget(target)) return target.workingDir.trim() || m.sync_local_folder();
		return connFor(target)?.name || m.sync_ssh_server();
	}

	function targetSubline(target: SyncTarget): string {
		if (isLocalTarget(target)) {
			return target.workingDir.trim() || m.sync_dirs_no_folder_selected();
		}
		const conn = connFor(target);
		const dir = target.workingDir.trim();
		if (conn && dir) return `${conn.host}:${dir}`;
		if (conn) return m.sync_dirs_host_no_dir({ host: conn.host });
		return dir || m.sync_dirs_no_ssh_selected();
	}

	$effect(() => {
		if (!open) return;
		pickerError = '';
		if (initialTargetId && workspace.targets.some((t) => t.id === initialTargetId)) {
			selectedTargetId = initialTargetId;
		} else if (!workspace.targets.some((t) => t.id === selectedTargetId)) {
			selectedTargetId = workspace.masterTargetId || workspace.targets[0]?.id || '';
		}
	});

	let selectedTarget = $derived(
		workspace.targets.find((t) => t.id === selectedTargetId) ?? workspace.targets[0]
	);

	function persistAndRefresh() {
		void store.persistSyncWorkspace(workspace);
		void store.refreshSyncCompare();
	}

	function addTarget(type: SyncTargetType) {
		const idx = workspace.targets.length + 1;
		const nextTarget: SyncTarget = {
			id: `tgt_${uid()}`,
			label:
				type === 'local'
					? m.sync_dirs_default_local_label({ index: String(idx) })
					: m.sync_dirs_default_server_label({ index: String(idx) }),
			type,
			connectionId: '',
			workingDir: '',
			enabled: workspace.targets.length > 0
		};
		workspace.targets.push(nextTarget);
		if (!workspace.masterTargetId) {
			workspace.masterTargetId = nextTarget.id;
		}
		store.normalizeSyncSelections();
		selectedTargetId = nextTarget.id;
		pickerError = '';
		void store.persistSyncWorkspace(workspace);
	}

	function removeTarget(targetId: string) {
		if (workspace.targets.length <= 1) return;
		workspace.targets = workspace.targets.filter((t) => t.id !== targetId);
		store.normalizeSyncSelections();
		if (selectedTargetId === targetId) {
			selectedTargetId = workspace.masterTargetId || workspace.targets[0]?.id || '';
		}
		pickerError = '';
		persistAndRefresh();
	}

	function setAsMaster(targetId: string) {
		if (workspace.masterTargetId === targetId) return;
		workspace.masterTargetId = targetId;
		store.normalizeSyncSelections();
		store.syncPushResult = null;
		persistAndRefresh();
	}

	function toggleEnabled(target: SyncTarget) {
		target.enabled = !target.enabled;
		void store.persistSyncWorkspace(workspace);
	}

	async function pickLocalDir(target: SyncTarget) {
		if (pickingLocalDir) return;
		pickingLocalDir = true;
		pickerError = '';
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
				body = {
					error: raw.trim() || m.sync_dirs_picker_failed_http({ status: String(res.status) })
				};
			}
			if (body.error) {
				pickerError = body.error;
			} else if (!res.ok) {
				pickerError = m.sync_dirs_picker_failed_http({ status: String(res.status) });
			} else if (body.path) {
				target.workingDir = body.path;
				if (!target.label.trim() || /^(Local|Server|Servidor|Target) \d+$/.test(target.label.trim())) {
					const base = body.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
					if (base) target.label = base;
				}
				persistAndRefresh();
			}
		} catch (err) {
			pickerError = err instanceof Error ? err.message : m.sync_dirs_picker_failed();
		} finally {
			pickingLocalDir = false;
		}
	}

	function openSshSettings() {
		onClose();
		store.settingsSection = 'connections';
		store.modal = 'settings';
	}

	let confirmDeleteOpen = $state<boolean>(false);
	let deleting = $state<boolean>(false);

	async function handleDeleteWorkspace() {
		deleting = true;
		try {
			await store.deleteSyncWorkspace(workspace.id);
			confirmDeleteOpen = false;
			onClose();
		} finally {
			deleting = false;
		}
	}
</script>

<Modal
	{open}
	{onClose}
	title={m.sync_dirs_title()}
	subtitle={workspace.name || m.sync_dirs_subtitle_fallback()}
	size="lg"
>
	<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
		<!-- Left Column: Workspace Name & Directory List -->
		<div class="flex max-h-64 flex-none flex-col overflow-hidden p-3 shadow-inset-line lg:max-h-none lg:w-modal-side lg:shadow-inset-right">
			<Field label={m.sync_dirs_workspace_name()} class="mb-3 border-b border-line pb-3">
				<Input
					size="sm"
					aria-label={m.sync_dirs_workspace_name_aria()}
					placeholder={m.sync_dirs_workspace_name_aria()}
					value={workspace.name}
					oninput={(e: Event) => {
						workspace.name = (e.currentTarget as HTMLInputElement).value;
						store.debouncePersist(() => store.persistSyncWorkspace(workspace));
					}}
				/>
			</Field>

			<div class="flex items-center justify-between pb-1.5 pl-2.5 pr-1 text-xs font-semibold text-ink-muted">
				<span>{m.sync_dirs_directories_count({ count: String(workspace.targets.length) })}</span>
				<Button
					variant="ghost"
					size="xs"
					iconOnly
					aria-label={m.sync_dirs_add_directory()}
					tooltip={m.sync_dirs_add_directory()}
					onclick={() => addTarget(sshList.length > 0 ? 'ssh' : 'local')}
				>
					<PhIcon name="plus" size={14} />
				</Button>
			</div>

			<div class="min-h-0 flex-1 overflow-auto">
				{#if workspace.targets.length === 0}
					<EmptyState compact description={m.sync_dirs_no_directories()} />
				{:else}
					<div class="space-y-0.5">
						{#each workspace.targets as target (target.id)}
							{@const isMaster = workspace.masterTargetId === target.id}
							{@const isLocal = isLocalTarget(target)}
							{@const configured = isTargetConfigured(target)}
							<SidebarItem
								active={selectedTarget?.id === target.id}
								onclick={() => {
									selectedTargetId = target.id;
									pickerError = '';
								}}
								class="py-1.5"
							>
								{#snippet leading()}
									{#if isMaster}
										<PhIcon
											name="crown"
											weight="fill"
											size={13}
											class="shrink-0 {configured ? 'text-acc' : 'text-method-put'}"
										/>
									{:else}
										<PhIcon
											name={configured && target.enabled ? 'check-circle' : !configured ? 'warning-circle' : 'minus-circle'}
											size={14}
											class="shrink-0 {configured && target.enabled
												? 'text-acc'
												: !configured
													? 'text-warn'
													: 'text-ink-subtle'}"
										/>
									{/if}
								{/snippet}
								<span class="flex items-center gap-1.5">
									{#if isLocal}
										<PhIcon name="folder" size={12} class="shrink-0 text-ink-muted" />
									{/if}
									<span class="truncate">{targetTitle(target)}</span>
								</span>
								<small class="block truncate font-mono text-xs font-normal text-ink-muted">
									{targetSubline(target)}
								</small>
							</SidebarItem>
						{/each}
					</div>
				{/if}
			</div>
		</div>

		<!-- Right Column: Selected Directory Editor -->
		<div class="min-h-0 flex-1 overflow-auto p-5">
			{#if selectedTarget}
				{@const target = selectedTarget}
				{@const isMaster = workspace.masterTargetId === target.id}
				{@const isLocal = isLocalTarget(target)}
				{@const conn = connFor(target)}
				<div class="max-w-narrow space-y-5">
					<!-- Header: Name + Role/Enabled Controls -->
					<div class="flex flex-wrap items-center gap-2 pb-4 shadow-inset-line">
						<Input
							variant="title"
							size="lg"
							class="-ml-2 min-w-[160px] flex-1"
							aria-label={m.sync_dirs_dir_label_aria()}
							placeholder={isLocal ? m.sync_dirs_local_folder_name() : m.sync_dirs_server_label()}
							value={target.label}
							oninput={(e: Event) => {
								target.label = (e.currentTarget as HTMLInputElement).value;
								store.debouncePersist(() => store.persistSyncWorkspace(workspace));
							}}
						/>

						{#if isMaster}
							<span class="inline-flex h-7 items-center gap-1.5 rounded-r1 bg-acc-soft px-2.5 text-xs font-medium text-acc">
								<PhIcon name="crown" weight="fill" size={13} />
								<span>{m.sync_source_master()}</span>
							</span>
						{:else}
							<Button
								variant="ghost"
								size="sm"
								onclick={() => setAsMaster(target.id)}
							>
								<PhIcon name="crown" size={13} />
								<span>{m.sync_dirs_set_as_master()}</span>
							</Button>

							<ToggleChip
								size="sm"
								active={target.enabled}
								label={target.enabled ? m.sync_dirs_enabled() : m.sync_dirs_disabled()}
								tooltip={target.enabled
									? m.sync_dirs_enabled_tip()
									: m.sync_dirs_disabled_tip()}
								onclick={() => toggleEnabled(target)}
							/>
						{/if}
					</div>

					<!-- Target Type -->
					<Field label={m.sync_dirs_target_type()}>
						<div>
							<SegmentedControl
								items={targetTypeItems}
								value={isLocal ? 'local' : 'ssh'}
								ariaLabel={m.sync_dirs_target_type_aria()}
								onChange={(id) => {
									target.type = id as SyncTargetType;
									if (id === 'local') {
										target.connectionId = '';
									}
									pickerError = '';
									persistAndRefresh();
								}}
							/>
						</div>
					</Field>

					{#if isLocal}
						<!-- Local Folder -->
						<Field label={m.sync_local_folder()} hint={m.sync_dirs_supports_tilde()}>
							<div class="flex items-center gap-1.5">
								<Input
									mono
									class="min-w-0 flex-1"
									placeholder="~/projects/app"
									autocomplete="off"
									spellcheck={false}
									value={target.workingDir}
									oninput={(e: Event) => {
										target.workingDir = (e.currentTarget as HTMLInputElement).value;
										pickerError = '';
										store.debouncePersist(() => store.persistSyncWorkspace(workspace));
									}}
									onblur={() => void store.refreshSyncCompare()}
								/>
								<Button
									size="sm"
									disabled={pickingLocalDir}
									onclick={() => void pickLocalDir(target)}
								>
									<PhIcon name="folder-open" size={14} />
									<span>{pickingLocalDir ? m.sync_dirs_opening() : m.sync_dirs_browse()}</span>
								</Button>
							</div>
						</Field>

						{#if pickerError}
							<StatusNotice tone="error" compact>{pickerError}</StatusNotice>
						{/if}
					{:else}
						<!-- SSH Connection -->
						{#if sshList.length === 0}
							<Field label={m.sync_dirs_ssh_connection()}>
								<StatusNotice tone="warning" compact>
									{m.sync_dirs_no_ssh_configured()}
									{#snippet actions()}
										<Button size="xs" onclick={openSshSettings}>{m.sync_dirs_configure_ssh()}</Button>
									{/snippet}
								</StatusNotice>
							</Field>
						{:else}
							<Field label={m.sync_dirs_ssh_connection()}>
								{#snippet hintSlot()}
									<button
										type="button"
										class="border-0 bg-transparent p-0 text-xs text-acc hover:underline"
										onclick={openSshSettings}
									>
										{m.sync_dirs_configure_ssh()}
									</button>
								{/snippet}
								<Select
									searchable
									searchPlaceholder={m.sync_dirs_search_ssh()}
									placeholder={m.sync_dirs_select_ssh()}
									aria-label={m.sync_dirs_ssh_connection()}
									options={sshConnectionOptions}
									value={target.connectionId}
									onChange={(val) => {
										target.connectionId = val;
										persistAndRefresh();
									}}
								/>
								{#if conn?.via}
									<div class="mt-1 truncate font-mono text-xs text-ink-muted">
										{m.sync_dirs_jump_route({ route: jumpRouteFor(conn) })}
									</div>
								{/if}
							</Field>
						{/if}

						<!-- Remote Working Directory -->
						<Field label={m.sync_dirs_working_dir()} hint={m.sync_dirs_remote_path()}>
							<Input
								mono
								placeholder="/var/www/app"
								autocomplete="off"
								spellcheck={false}
								value={target.workingDir}
								oninput={(e: Event) => {
									target.workingDir = (e.currentTarget as HTMLInputElement).value;
									store.debouncePersist(() => store.persistSyncWorkspace(workspace));
								}}
								onblur={() => void store.refreshSyncCompare()}
							/>
						</Field>
					{/if}

					<!-- Quiet Destructive Action -->
					<div class="flex items-center justify-end pt-4 shadow-inset-top">
						<Button
							variant="ghost"
							size="sm"
							danger
							disabled={workspace.targets.length <= 1}
							tooltip={workspace.targets.length > 1
								? m.sync_dirs_remove_tip()
								: m.sync_dirs_remove_min_tip()}
							onclick={() => removeTarget(target.id)}
						>
							<PhIcon name="trash" size={14} />
							<span>{m.sync_dirs_remove()}</span>
						</Button>
					</div>
				</div>
			{:else}
				<EmptyState
					title={m.sync_dirs_empty_title()}
					description={m.sync_dirs_empty_desc()}
				>
					<div class="flex items-center gap-2">
						<Button size="sm" variant="primary" onclick={() => addTarget('ssh')}>
							<PhIcon name="plus" size={14} />
							<span>{m.sync_dirs_add_ssh()}</span>
						</Button>
						<Button size="sm" onclick={() => addTarget('local')}>
							<PhIcon name="folder" size={14} />
							<span>{m.sync_dirs_add_local()}</span>
						</Button>
					</div>
				</EmptyState>
			{/if}
		</div>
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
					<span>{m.common_delete()}</span>
				</Button>
			</div>
			<div class="flex items-center gap-2">
				<Button variant="primary" onclick={onClose}>{m.sync_dirs_done()}</Button>
			</div>
		</div>
	{/snippet}
</Modal>

<ConfirmModal
	open={confirmDeleteOpen}
	title={m.sync_dirs_delete_title({ name: workspace.name || m.sync_dirs_title() })}
	message={m.sync_dirs_delete_message()}
	confirmLabel={m.sync_dirs_delete_confirm()}
	danger
	loading={deleting}
	onCancel={() => (confirmDeleteOpen = false)}
	onConfirm={handleDeleteWorkspace}
/>
