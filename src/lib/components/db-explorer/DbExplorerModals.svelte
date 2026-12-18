<script lang="ts">
	import { untrack } from 'svelte';
	import type { EditorView } from 'codemirror';
	import {
		buildSqlSchemaCatalog,
		createSqlIntelligenceExtension,
		engineToSqlDialect,
		setSqlSchemaEffect
	} from '$lib/codemirror/sql';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import { generateDatabaseDdl } from '$lib/utils/db-explorer-engine';
	import PhIcon from '../PhIcon.svelte';
	import {
		Button,
		Checkbox,
		CodeMirror,
		ConfirmModal,
		Field,
		Input,
		Modal,
		SearchInput,
		Select,
		type SelectOption
	} from '../ui';
	import DbExplorerSchemaView from './DbExplorerSchemaView.svelte';

	interface Props {
		explorer: DbExplorerStore;
	}

	let { explorer }: Props = $props();

	let visFilter = $state<string>('');

	let visibleConn = $derived(
		explorer.visibleDbModal ? explorer.getConnection(explorer.visibleDbModal.connectionId) : undefined
	);

	let filteredVisibleDbs = $derived.by(() => {
		if (!visibleConn) return [];
		const q = visFilter.trim().toLowerCase();
		if (!q) return visibleConn.databases;
		return visibleConn.databases.filter((d) => d.name.toLowerCase().includes(q));
	});

	let dbModalDdl = $derived.by(() => {
		const m = explorer.dbModal;
		if (!m) return '';
		const engine = explorer.getConnection(m.connectionId)?.engine ?? 'postgres';
		return generateDatabaseDdl({
			mode: m.mode,
			engine,
			original:
				m.mode === 'edit'
					? {
							name: m.originalName || m.name,
							encoding: m.originalEncoding ?? m.encoding,
							collation: m.originalCollation ?? m.collation,
							owner: m.originalOwner ?? ''
						}
					: undefined,
			draft: {
				name: m.name,
				encoding: m.encoding,
				collation: m.collation,
				owner: m.owner
			}
		});
	});

	let cfConnOptions = $derived<SelectOption[]>(
		(explorer.workspaceConnections.length > 0 ? explorer.workspaceConnections : explorer.connections).map((c) => ({
			value: c.id,
			label: c.name,
			meta: c.engine.toUpperCase()
		}))
	);

	let cfDbOptions = $derived.by((): SelectOption[] => {
		if (!explorer.customFromModal) return [];
		const conn = explorer.getConnection(explorer.customFromModal.connectionId);
		if (!conn) return [];
		const list = conn.databases.map((d) => ({ value: d.name, label: d.name, mono: true }));
		if (list.length === 0 && conn.defaultDatabase) {
			list.push({ value: conn.defaultDatabase, label: conn.defaultDatabase, mono: true });
		}
		return list;
	});

	function toggleVisibleDb(dbName: string) {
		if (!visibleConn) return;
		const next = visibleConn.visibleDatabases.includes(dbName)
			? visibleConn.visibleDatabases.filter((x) => x !== dbName)
			: [...visibleConn.visibleDatabases, dbName];
		void explorer.saveVisibleDatabases(visibleConn.id, next);
	}

	let cfEditorView = $state<EditorView | null>(null);
	let cfSqlDialect = $derived(
		engineToSqlDialect(
			explorer.customFromModal
				? explorer.getConnection(explorer.customFromModal.connectionId)?.engine
				: undefined
		)
	);
	let cfSqlExtensions = $derived(
		createSqlIntelligenceExtension({ dialect: cfSqlDialect, databases: {} })
	);
	let cfSqlCatalog = $derived(
		buildSqlSchemaCatalog({
			explorer,
			connectionId: explorer.customFromModal?.connectionId,
			defaultDatabase: explorer.customFromModal?.database
		})
	);

	$effect(() => {
		const view = cfEditorView;
		const catalog = cfSqlCatalog;
		if (!view) return;
		view.dispatch({ effects: setSqlSchemaEffect.of(catalog) });
	});

	let schemaModalRef = $state<Modal | null>(null);
	let dbModalRef = $state<Modal | null>(null);
	let cfModalRef = $state<Modal | null>(null);
	let sqModalRef = $state<Modal | null>(null);

	let schemaInitialSnapshot = $state<string>('');
	$effect(() => {
		const m = explorer.schemaModal;
		if (m?.open) {
			schemaInitialSnapshot = untrack(() => JSON.stringify($state.snapshot(m.draft)));
		} else {
			schemaInitialSnapshot = '';
		}
	});

	let schemaModalDirty = $derived.by(() => {
		const m = explorer.schemaModal;
		if (!m?.open) return false;
		if (m.isNew) {
			return JSON.stringify($state.snapshot(m.draft)) !== schemaInitialSnapshot;
		}
		return explorer.hasUnsavedSchemaChanges();
	});

	let dbModalDirty = $derived.by(() => {
		const m = explorer.dbModal;
		if (!m?.open) return false;
		if (m.mode === 'create') {
			return Boolean(m.name.trim() || m.owner.trim());
		}
		return (
			m.name !== (m.originalName ?? '') ||
			m.encoding !== (m.originalEncoding ?? '') ||
			m.collation !== (m.originalCollation ?? '') ||
			m.owner !== (m.originalOwner ?? '')
		);
	});

	let cfInitialSnapshot = $state<string>('');
	$effect(() => {
		const cf = explorer.customFromModal;
		if (cf?.open) {
			cfInitialSnapshot = untrack(() =>
				JSON.stringify({
					name: cf.name,
					connectionId: cf.connectionId,
					database: cf.database,
					description: cf.description,
					sql: cf.sql
				})
			);
		} else {
			cfInitialSnapshot = '';
		}
	});

	let cfModalDirty = $derived.by(() => {
		const cf = explorer.customFromModal;
		if (!cf?.open) return false;
		return (
			JSON.stringify({
				name: cf.name,
				connectionId: cf.connectionId,
				database: cf.database,
				description: cf.description,
				sql: cf.sql
			}) !== cfInitialSnapshot
		);
	});

</script>

<!-- Big Schema Editor Modal (tables & queries stay in tabs; schema opens in modal) -->
{#if explorer.schemaModal?.open}
	<Modal
		bind:this={schemaModalRef}
		open={true}
		size="full"
		showClose={false}
		dirty={schemaModalDirty}
		confirmDiscardTitle={explorer.schemaModal.isNew ? 'Discard new table?' : 'Discard schema changes?'}
		confirmDiscardMessage={explorer.schemaModal.isNew
			? 'Closing the table creator will discard your unsaved table definition.'
			: `"${explorer.schemaModal.draft.name}" has unapplied schema edits that will be lost if you close.`}
		confirmDiscardLabel="Discard & Close"
		onClose={() => explorer.closeSchemaModal(true)}
	>
		<DbExplorerSchemaView
			{explorer}
			modal={explorer.schemaModal}
			onRequestClose={(afterClose) => schemaModalRef?.requestClose(afterClose)}
		/>
	</Modal>
{/if}

<!-- View DDL Modal -->
{#if explorer.ddlModal?.open}
	{@const ddl = explorer.ddlModal}
	<Modal
		open={true}
		title={ddl.title}
		subtitle={ddl.subtitle}
		size="md"
		onClose={() => (explorer.ddlModal = null)}
	>
		<div class="flex h-96 flex-col overflow-hidden">
			<CodeMirror
				value={ddl.sql}
				language="sql"
				readonly
				surface="transparent"
				lineWrapping
				class="min-h-0 flex-1"
			/>
		</div>
		{#snippet footer()}
			<Button
				onclick={async () => {
					await navigator.clipboard?.writeText(ddl.sql);
					explorer.showToast('Copied DDL to clipboard', 'info');
				}}
			>
				<PhIcon name="copy" size={14} />
				<span>Copy SQL</span>
			</Button>
			<Button
				variant="primary"
				onclick={() => {
					explorer.openConsoleTab({
						connectionId: ddl.connectionId,
						database: ddl.database,
						sql: ddl.sql
					});
					explorer.ddlModal = null;
				}}
			>
				<PhIcon name="terminal" size={14} />
				<span>Open in console</span>
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Create / Edit Database Modal -->
{#if explorer.dbModal?.open}
	{@const m = explorer.dbModal}
	<Modal
		bind:this={dbModalRef}
		open={true}
		title={m.mode === 'create' ? 'Create database' : `Edit database · ${m.originalName}`}
		size="sm"
		dirty={dbModalDirty}
		onClose={() => (explorer.dbModal = null)}
	>
		<div class="space-y-3 p-5">
			<Field label="Database name">
				<Input mono placeholder="e.g. analytics_eu" bind:value={m.name} />
			</Field>
			<div class="grid grid-cols-2 gap-3">
				<Field label="Encoding / Charset">
					<Input mono bind:value={m.encoding} />
				</Field>
				<Field label="Collation">
					<Input mono bind:value={m.collation} />
				</Field>
			</div>
			<Field label="Owner (optional)">
				<Input mono bind:value={m.owner} />
			</Field>
			<div class="pt-1">
				<div class="mb-1 text-xs font-medium text-ink-muted">DDL Preview</div>
				<pre class="overflow-auto rounded-r1 bg-field p-2.5 font-mono text-xs text-ink">{dbModalDdl}</pre>
			</div>
		</div>
		{#snippet footer()}
			<Button onclick={() => dbModalRef?.requestClose()}>Cancel</Button>
			<Button
				variant="primary"
				disabled={!m.name.trim()}
				onclick={() => explorer.saveDatabaseModal()}
			>
				{m.mode === 'create' ? 'Create database' : 'Save changes'}
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Visible Databases Filter Modal -->
{#if explorer.visibleDbModal?.open && visibleConn}
	<Modal
		open={true}
		title={`Visible databases · ${visibleConn.name}`}
		size="xs"
		onClose={() => {
			visFilter = '';
			explorer.visibleDbModal = null;
		}}
	>
		<div class="space-y-2.5 p-4">
			{#if visibleConn.databases.length > 5}
				<SearchInput
					bind:value={visFilter}
					size="sm"
					placeholder="Filter databases…"
					ariaLabel="Filter databases"
				/>
			{/if}
			<div class="max-h-64 divide-y divide-line overflow-y-auto rounded-r1 bg-field px-2">
				{#if visibleConn.loadingDatabases}
					<div class="py-4 text-center text-xs text-ink-muted">Loading databases…</div>
				{:else if filteredVisibleDbs.length === 0}
					<div class="py-4 text-center text-xs text-ink-muted">No databases found.</div>
				{:else}
					{#each filteredVisibleDbs as d (d.name)}
						<label class="flex cursor-pointer items-center justify-between gap-2 py-2 text-xs">
							<span class="flex items-center gap-2 font-mono text-ink">
								<Checkbox
									checked={visibleConn.visibleDatabases.length === 0 ||
										visibleConn.visibleDatabases.includes(d.name)}
									onChange={() => {
										if (visibleConn.visibleDatabases.length === 0) {
											const allExcept = visibleConn.databases
												.map((x) => x.name)
												.filter((n) => n !== d.name);
											void explorer.saveVisibleDatabases(visibleConn.id, allExcept);
										} else {
											toggleVisibleDb(d.name);
										}
									}}
								/>
								<span>{d.name}</span>
							</span>
							<span class="font-mono text-method tabular-nums text-ink-muted">
								{d.sizeLabel}
							</span>
						</label>
					{/each}
				{/if}
			</div>
		</div>
		{#snippet footer()}
			<Button
				variant="ghost"
				onclick={() => {
					if (visibleConn) {
						void explorer.saveVisibleDatabases(
							visibleConn.id,
							visibleConn.databases.map((d) => d.name)
						);
					}
				}}
			>
				Show all
			</Button>
			<Button
				variant="primary"
				onclick={() => {
					visFilter = '';
					explorer.visibleDbModal = null;
				}}
			>
				Done
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Custom "From" (Local Virtual Join / Query) Modal -->
{#if explorer.customFromModal?.open}
	{@const cf = explorer.customFromModal}
	<Modal
		bind:this={cfModalRef}
		open={true}
		title={cf.mode === 'create' ? 'New Custom From' : `Edit Custom From · ${cf.name}`}
		size="md"
		dirty={cfModalDirty}
		onClose={() => (explorer.customFromModal = null)}
	>
		<div class="space-y-3 p-5">
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<Field label="Virtual table name">
					<Input mono placeholder="e.g. orders_with_users" bind:value={cf.name} />
				</Field>
				<Field label="Connection">
					<Select
						searchable
						options={cfConnOptions}
						value={cf.connectionId}
						onChange={(v) => {
							cf.connectionId = v;
							const nextConn = explorer.getConnection(v);
							cf.database = nextConn?.databases[0]?.name ?? nextConn?.defaultDatabase ?? '';
							if (nextConn && !nextConn.databasesLoaded && !nextConn.loadingDatabases) {
								void explorer.loadDatabases(v).then((dbs) => {
									if (explorer.customFromModal?.connectionId === v && !explorer.customFromModal.database && dbs[0]) {
										explorer.customFromModal.database = dbs[0].name;
									}
								});
							}
						}}
					/>
				</Field>
				<Field label="Database">
					<Select
						mono
						searchable
						options={cfDbOptions}
						value={cf.database}
						onChange={(v) => (cf.database = v)}
					/>
				</Field>
			</div>

			<Field label="Description">
				<Input placeholder="Optional note about this join" bind:value={cf.description} />
			</Field>

			<div>
				<div class="mb-1 text-xs font-medium text-ink-muted">SQL</div>
				<CodeMirror
					bind:value={cf.sql}
					bind:view={cfEditorView}
					language="text"
					extensions={cfSqlExtensions}
					surface="field"
					lineWrapping
					class="h-44"
					ariaLabel="Custom from SQL definition"
				/>
			</div>
		</div>
		{#snippet footer()}
			<Button onclick={() => cfModalRef?.requestClose()}>Cancel</Button>
			<Button
				variant="primary"
				disabled={!cf.name.trim() || !cf.sql.trim()}
				onclick={() => explorer.saveCustomFromModal()}
			>
				{cf.mode === 'create' ? 'Save & Open' : 'Save changes'}
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Save SQL Query Modal -->
{#if explorer.saveQueryModal?.open}
	{@const sq = explorer.saveQueryModal}
	<Modal
		bind:this={sqModalRef}
		open={true}
		title="Save SQL query"
		size="xs"
		dirty={Boolean(sq.name.trim())}
		onClose={() => (explorer.saveQueryModal = null)}
	>
		<form
			class="p-5"
			onsubmit={(e) => {
				e.preventDefault();
				explorer.confirmSaveQuery();
			}}
		>
			<Field label="Query name">
				<Input placeholder="e.g. Active enterprise accounts" bind:value={sq.name} />
			</Field>
			<div class="mt-4 flex justify-end gap-2">
				<Button onclick={() => sqModalRef?.requestClose()}>Cancel</Button>
				<Button type="submit" variant="primary" disabled={!sq.name.trim()}>Save</Button>
			</div>
		</form>
	</Modal>
{/if}

<!-- Confirmation Dialog for destructive actions (rendered last to overlay schema & other modals) -->
{#if explorer.confirmModal}
	<ConfirmModal
		open={true}
		title={explorer.confirmModal.title}
		message={explorer.confirmModal.message}
		detail={explorer.confirmModal.detail}
		codeSnippet={explorer.confirmModal.codeSnippet}
		confirmLabel={explorer.confirmModal.confirmLabel}
		danger={explorer.confirmModal.danger}
		onCancel={() => (explorer.confirmModal = null)}
		onConfirm={() => explorer.confirmModal?.onConfirm()}
	/>
{/if}
