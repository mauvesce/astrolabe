<script lang="ts">
	import { untrack } from 'svelte';
	import type { EditorView } from 'codemirror';
	import * as m from '$lib/paraglide/messages';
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
		const dbm = explorer.dbModal;
		if (!dbm) return '';
		const engine = explorer.getConnection(dbm.connectionId)?.engine ?? 'postgres';
		return generateDatabaseDdl({
			mode: dbm.mode,
			engine,
			original:
				dbm.mode === 'edit'
					? {
							name: dbm.originalName || dbm.name,
							encoding: dbm.originalEncoding ?? dbm.encoding,
							collation: dbm.originalCollation ?? dbm.collation,
							owner: dbm.originalOwner ?? ''
						}
					: undefined,
			draft: {
				name: dbm.name,
				encoding: dbm.encoding,
				collation: dbm.collation,
				owner: dbm.owner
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
		const sm = explorer.schemaModal;
		if (sm?.open) {
			schemaInitialSnapshot = untrack(() => JSON.stringify($state.snapshot(sm.draft)));
		} else {
			schemaInitialSnapshot = '';
		}
	});

	let schemaModalDirty = $derived.by(() => {
		const sm = explorer.schemaModal;
		if (!sm?.open) return false;
		if (sm.isNew) {
			return JSON.stringify($state.snapshot(sm.draft)) !== schemaInitialSnapshot;
		}
		return explorer.hasUnsavedSchemaChanges();
	});

	let dbModalDirty = $derived.by(() => {
		const dbm = explorer.dbModal;
		if (!dbm?.open) return false;
		if (dbm.mode === 'create') {
			return Boolean(dbm.name.trim() || dbm.owner.trim());
		}
		return (
			dbm.name !== (dbm.originalName ?? '') ||
			dbm.encoding !== (dbm.originalEncoding ?? '') ||
			dbm.collation !== (dbm.originalCollation ?? '') ||
			dbm.owner !== (dbm.originalOwner ?? '')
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
		confirmDiscardTitle={explorer.schemaModal.isNew
			? m.dbe_modal_discard_new_table_title()
			: m.dbe_modal_discard_schema_title()}
		confirmDiscardMessage={explorer.schemaModal.isNew
			? m.dbe_modal_discard_new_table_msg()
			: m.dbe_modal_discard_schema_msg({ name: explorer.schemaModal.draft.name })}
		confirmDiscardLabel={m.dbe_modal_discard_close()}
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
					explorer.showToast(m.dbe_modal_copied_ddl_toast(), 'info');
				}}
			>
				<PhIcon name="copy" size={14} />
				<span>{m.dbe_explain_copy_sql()}</span>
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
				<span>{m.dbe_view_open_in_console()}</span>
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Create / Edit Database Modal -->
{#if explorer.dbModal?.open}
	{@const dbm = explorer.dbModal}
	<Modal
		bind:this={dbModalRef}
		open={true}
		title={dbm.mode === 'create'
			? m.dbe_modal_create_db_title()
			: m.dbe_modal_edit_db_title({ name: dbm.originalName ?? '' })}
		size="sm"
		dirty={dbModalDirty}
		onClose={() => (explorer.dbModal = null)}
	>
		<div class="space-y-3 p-5">
			<Field label={m.dbe_modal_db_name_label()}>
				<Input mono placeholder={m.dbe_modal_db_name_placeholder()} bind:value={dbm.name} />
			</Field>
			<div class="grid grid-cols-2 gap-3">
				<Field label={m.dbe_modal_encoding_label()}>
					<Input mono bind:value={dbm.encoding} />
				</Field>
				<Field label={m.dbe_modal_collation_label()}>
					<Input mono bind:value={dbm.collation} />
				</Field>
			</div>
			<Field label={m.dbe_modal_owner_label()}>
				<Input mono bind:value={dbm.owner} />
			</Field>
			<div class="pt-1">
				<div class="mb-1 text-xs font-medium text-ink-muted">{m.dbe_modal_ddl_preview()}</div>
				<pre class="overflow-auto rounded-r1 bg-field p-2.5 font-mono text-xs text-ink">{dbModalDdl}</pre>
			</div>
		</div>
		{#snippet footer()}
			<Button onclick={() => dbModalRef?.requestClose()}>{m.common_cancel()}</Button>
			<Button
				variant="primary"
				disabled={!dbm.name.trim()}
				onclick={() => explorer.saveDatabaseModal()}
			>
				{dbm.mode === 'create' ? m.dbe_modal_create_db_title() : m.db_ws_save_btn()}
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Visible Databases Filter Modal -->
{#if explorer.visibleDbModal?.open && visibleConn}
	<Modal
		open={true}
		title={m.dbe_modal_visible_dbs_title({ name: visibleConn.name })}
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
					placeholder={m.dbe_modal_filter_dbs_placeholder()}
					ariaLabel={m.dbe_modal_filter_dbs_aria()}
				/>
			{/if}
			<div class="max-h-64 divide-y divide-line overflow-y-auto rounded-r1 bg-field px-2">
				{#if visibleConn.loadingDatabases}
					<div class="py-4 text-center text-xs text-ink-muted">{m.dbe_sb_loading_dbs()}</div>
				{:else if filteredVisibleDbs.length === 0}
					<div class="py-4 text-center text-xs text-ink-muted">{m.dbe_modal_no_dbs_found()}</div>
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
				{m.dbe_modal_show_all()}
			</Button>
			<Button
				variant="primary"
				onclick={() => {
					visFilter = '';
					explorer.visibleDbModal = null;
				}}
			>
				{m.sql_export_done()}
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
		title={cf.mode === 'create'
			? m.dbe_modal_new_cf_title()
			: m.dbe_modal_edit_cf_title({ name: cf.name })}
		size="md"
		dirty={cfModalDirty}
		onClose={() => (explorer.customFromModal = null)}
	>
		<div class="space-y-3 p-5">
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<Field label={m.dbe_modal_virtual_table_label()}>
					<Input mono placeholder={m.dbe_modal_virtual_table_placeholder()} bind:value={cf.name} />
				</Field>
				<Field label={m.db_imp_connection()}>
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
				<Field label={m.db_imp_database()}>
					<Select
						mono
						searchable
						options={cfDbOptions}
						value={cf.database}
						onChange={(v) => (cf.database = v)}
					/>
				</Field>
			</div>

			<Field label={m.dbe_modal_description_label()}>
				<Input placeholder={m.dbe_modal_cf_desc_placeholder()} bind:value={cf.description} />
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
					ariaLabel={m.dbe_modal_cf_sql_aria()}
				/>
			</div>
		</div>
		{#snippet footer()}
			<Button onclick={() => cfModalRef?.requestClose()}>{m.common_cancel()}</Button>
			<Button
				variant="primary"
				disabled={!cf.name.trim() || !cf.sql.trim()}
				onclick={() => explorer.saveCustomFromModal()}
			>
				{cf.mode === 'create' ? m.dbe_modal_save_open() : m.db_ws_save_btn()}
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
		title={m.dbe_modal_save_query_title()}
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
			<Field label={m.dbe_modal_query_name_label()}>
				<Input placeholder={m.dbe_modal_query_name_placeholder()} bind:value={sq.name} />
			</Field>
			<div class="mt-4 flex justify-end gap-2">
				<Button onclick={() => sqModalRef?.requestClose()}>{m.common_cancel()}</Button>
				<Button type="submit" variant="primary" disabled={!sq.name.trim()}>{m.common_save()}</Button>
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
