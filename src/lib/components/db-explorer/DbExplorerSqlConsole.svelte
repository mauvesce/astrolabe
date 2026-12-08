<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import {
		Button,
		CodeMirror,
		EmptyState,
		Select,
		Tabs,
		Toolbar,
		type SelectOption,
		type TabItem
	} from '../ui';
	import DbExplorerCopyControls from './DbExplorerCopyControls.svelte';
	import DbExplorerDataGrid from './DbExplorerDataGrid.svelte';
	import DbExplorerTxControls from './DbExplorerTxControls.svelte';

	interface Props {
		explorer: DbExplorerStore;
		tab: DbExplorerTab;
		onOpenInExporter?: () => void;
	}

	let { explorer, tab, onOpenInExporter }: Props = $props();

	let connOptions = $derived.by((): SelectOption[] => {
		const list = [...explorer.workspaceConnections];
		const current = explorer.getConnection(tab.connectionId);
		if (current && !list.some((c) => c.id === current.id)) {
			list.unshift(current);
		}
		return list.map((c) => ({
			value: c.id,
			label: c.name,
			meta: c.engine.toUpperCase()
		}));
	});

	let activeConn = $derived(explorer.getConnection(tab.connectionId));
	let dbOptions = $derived.by((): SelectOption[] => {
		const list = (activeConn?.databases ?? []).map((d) => ({
			value: d.name,
			label: d.name,
			mono: true
		}));
		if (list.length === 0 && activeConn?.defaultDatabase) {
			list.push({
				value: activeConn.defaultDatabase,
				label: activeConn.defaultDatabase,
				mono: true
			});
		}
		return list;
	});

	let resultTabs = $derived<TabItem[]>([
		{
			id: 'results',
			label: 'Results',
			count: tab.result?.rows.length
		},
		{
			id: 'sql',
			label: 'SQL Preview'
		},
		{
			id: 'messages',
			label: 'Messages',
			count: tab.consoleMessages.length
		}
	]);

	let previewSqlText = $derived.by(() => {
		const currentSql = tab.sql.trim();
		const sections: string[] = [];
		if (tab.lastExecutedSql) {
			sections.push(`-- Last executed SQL\n${tab.lastExecutedSql}`);
		}
		if (currentSql && `${currentSql.replace(/;+$/, '')};` !== tab.lastExecutedSql?.replace(/^--.*\n/, '')) {
			const normalized = currentSql.endsWith(';') ? currentSql : `${currentSql};`;
			const nextSql =
				!tab.autoCommit && !tab.inTransaction
					? `-- Next execution (will begin manual transaction)\nBEGIN;\n${normalized}`
					: tab.inTransaction
						? `-- Next execution (inside active transaction)\n${normalized}`
						: `-- Next execution (auto-commit)\n${normalized}`;
			sections.push(nextSql);
		}
		return sections.join('\n\n') || '-- Write SQL in the editor above to preview execution.';
	});

	function formatSqlBasic() {
		tab.sql = tab.sql
			.replace(/\s+/g, ' ')
			.replace(
				/\b(SELECT|FROM|WHERE|INNER JOIN|LEFT JOIN|RIGHT JOIN|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|VALUES|SET)\b/gi,
				'\n$1'
			)
			.trim();
	}
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
	<!-- Icon-first Console Toolbar -->
	<Toolbar borderBottom density="sm">
		<div class="flex flex-wrap items-center gap-1">
			<Button
				variant="primary"
				size="sm"
				iconOnly
				disabled={tab.loading || !tab.sql.trim()}
				aria-label="Execute SQL (Cmd+Enter)"
				tooltip="Execute SQL (⌘↵)"
				onclick={() => explorer.executeConsoleSql(tab.id)}
			>
				<PhIcon name="play" size={14} class="translate-x-[1px]" />
			</Button>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				disabled={!tab.loading}
				aria-label="Stop query"
				tooltip="Stop execution"
				onclick={() => explorer.stopTabQuery(tab.id)}
			>
				<PhIcon name="stop" size={14} />
			</Button>

			<span class="mx-1 h-4 w-px bg-line"></span>

			<!-- Unified Transaction Controls matching Table Explorer -->
			<DbExplorerTxControls {explorer} {tab} />

			<span class="mx-1 h-4 w-px bg-line"></span>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Format SQL"
				tooltip="Format SQL"
				onclick={formatSqlBasic}
			>
				<PhIcon name="magic-wand" size={14} />
			</Button>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Save query"
				tooltip="Save query to sidebar"
				onclick={() => explorer.openSaveQueryModal(tab.id)}
			>
				<PhIcon name="floppy-disk" size={14} />
			</Button>

			<Button
				variant="ghost"
				size="sm"
				iconOnly
				aria-label="Clear editor"
				tooltip="Clear SQL"
				onclick={() => (tab.sql = '')}
			>
				<PhIcon name="eraser" size={14} />
			</Button>

			{#if onOpenInExporter}
				<span class="mx-1 h-4 w-px bg-line"></span>
				<Button
					variant="ghost"
					size="sm"
					disabled={!tab.sql.trim() && !tab.lastExecutedSql?.trim()}
					aria-label="Export"
					tooltip="Open current query in Exporter"
					onclick={onOpenInExporter}
				>
					<PhIcon name="export" size={14} />
					<span>Export</span>
				</Button>
			{/if}
		</div>

		<div class="flex flex-wrap items-center gap-1.5">
			<Select
				size="sm"
				searchable
				class="w-40"
				aria-label="Console connection"
				options={connOptions}
				value={tab.connectionId}
				onChange={(val) => {
					tab.connectionId = val;
					const nextConn = explorer.getConnection(val);
					tab.database = nextConn?.databases[0]?.name ?? nextConn?.defaultDatabase ?? '';
					if (nextConn && !nextConn.databasesLoaded && !nextConn.loadingDatabases) {
						void explorer.loadDatabases(val).then((dbs) => {
							if (tab.connectionId === val && !tab.database && dbs[0]) {
								tab.database = dbs[0].name;
							}
						});
					}
				}}
			/>
			<Select
				size="sm"
				mono
				searchable
				class="w-36"
				aria-label="Console database"
				options={dbOptions}
				value={tab.database}
				onChange={(val) => (tab.database = val)}
			/>
		</div>
	</Toolbar>

	<!-- Flush SQL Editor (no box-in-box) -->
	<div class="flex h-48 min-h-32 flex-none flex-col overflow-hidden shadow-inset-line lg:h-56">
		<CodeMirror
			bind:value={tab.sql}
			language="sql"
			surface="transparent"
			lineWrapping
			placeholder="Write SQL query… Press Cmd/Ctrl + Enter to run"
			ariaLabel="SQL console editor"
			class="min-h-0 flex-1"
			onModEnter={() => {
				if (!tab.loading && tab.sql.trim()) {
					void explorer.executeConsoleSql(tab.id);
				}
			}}
		/>
	</div>

	<!-- Results / SQL Preview / Messages -->
	<Tabs
		size="sm"
		class="px-3"
		items={resultTabs}
		value={tab.consoleResultTab}
		onChange={(id) => (tab.consoleResultTab = id as typeof tab.consoleResultTab)}
	>
		{#snippet right()}
			<div class="flex items-center gap-2 pb-1 font-mono text-xs tabular-nums text-ink-muted">
				{#if tab.consoleResultTab === 'results' && tab.result && tab.result.rows.length > 0}
					<DbExplorerCopyControls {explorer} {tab} class="!h-7 !px-0" />
					<span aria-hidden="true">·</span>
				{/if}
				{#if tab.result}
					<span>{tab.result.durationMs} ms</span>
					<span aria-hidden="true">·</span>
					<span>{tab.result.rows.length} of {tab.result.totalRows} rows</span>
				{:else if tab.consoleAffectedRows !== null}
					<span>{tab.consoleAffectedRows} affected</span>
				{/if}
				{#if tab.inTransaction}
					<span aria-hidden="true">·</span>
					<span class="text-method-put">TX active</span>
				{/if}
			</div>
		{/snippet}
	</Tabs>

	<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
		{#if tab.consoleResultTab === 'results'}
			<DbExplorerDataGrid {explorer} {tab} readOnlyOverride={true} />
		{:else if tab.consoleResultTab === 'sql'}
			<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
				<div class="flex flex-none items-center justify-between px-3 py-1.5 text-xs text-ink-muted shadow-inset-line">
					<span>Executed & pending SQL preview</span>
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						aria-label="Copy SQL preview"
						tooltip="Copy SQL preview"
						onclick={async () => {
							await navigator.clipboard?.writeText(previewSqlText);
							explorer.showToast('Copied SQL preview', 'info');
						}}
					>
						<PhIcon name="copy" size={13} />
					</Button>
				</div>
				<CodeMirror
					value={previewSqlText}
					language="sql"
					readonly
					surface="transparent"
					lineWrapping
					class="min-h-0 flex-1"
				/>
			</div>
		{:else}
			<div class="min-h-0 flex-1 divide-y divide-line overflow-auto px-3 py-1 font-mono text-xs">
				{#if tab.consoleMessages.length === 0}
					<EmptyState compact description="No execution messages yet." />
				{:else}
					{#each tab.consoleMessages as msg, idx (idx)}
						<div class="flex items-start gap-2.5 py-2">
							<span class="shrink-0 tabular-nums text-ink-muted">{msg.time}</span>
							<span
								class="min-w-0 flex-1 break-words {msg.level === 'error'
									? 'text-danger'
									: msg.level === 'warn'
										? 'text-method-put'
										: 'text-ink'}"
							>
								{msg.text}
							</span>
						</div>
					{/each}
				{/if}
			</div>
		{/if}
	</div>
</div>
