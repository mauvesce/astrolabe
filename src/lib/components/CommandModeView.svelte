<script lang="ts">
	import { untrack } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { CommandScript, ResponsePayload } from '$lib/types/workspace';
	import PhIcon from './PhIcon.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './ui/transitions';
	import ResponseViewer from './ResponseViewer.svelte';
	import {
		Button,
		CodeMirror,
		EmptyState,
		Input,
		ProgressBar,
		Sheet,
		Sidebar,
		SidebarItem,
		StatusNotice,
		Toolbar
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let script = $derived(store.activeScript);
	let scriptFilter = $state<string>('');
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let searchFocused = $state<boolean>(false);
	let searchHighlightIdx = $state<number>(0);

	let filteredCommands = $derived.by(() => {
		const q = scriptFilter.trim().toLowerCase();
		if (!q) return store.data.commands;
		return store.data.commands.filter(
			(item) => item.filename.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
		);
	});
	let filteredHelpers = $derived.by(() => {
		const q = scriptFilter.trim().toLowerCase();
		if (!q) return store.data.sharedHelpers;
		return store.data.sharedHelpers.filter(
			(item) => item.filename.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
		);
	});
	let allFilteredScripts = $derived([...filteredCommands, ...filteredHelpers]);

	$effect(() => {
		const _len = allFilteredScripts.length;
		if (searchHighlightIdx >= _len) {
			searchHighlightIdx = 0;
		}
	});

	let lastQuickJump = untrack(() => store.quickJumpTrigger);
	$effect(() => {
		const trig = store.quickJumpTrigger;
		if (trig === lastQuickJump) return;
		lastQuickJump = trig;
		requestAnimationFrame(() => {
			searchInputEl?.focus();
			searchInputEl?.select();
		});
	});

	function handleScriptSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			if (allFilteredScripts.length === 0) return;
			e.preventDefault();
			searchHighlightIdx = (searchHighlightIdx + 1) % allFilteredScripts.length;
		} else if (e.key === 'ArrowUp') {
			if (allFilteredScripts.length === 0) return;
			e.preventDefault();
			searchHighlightIdx =
				(searchHighlightIdx - 1 + allFilteredScripts.length) % allFilteredScripts.length;
		} else if (e.key === 'Enter') {
			const hit = allFilteredScripts[searchHighlightIdx];
			if (!hit) return;
			e.preventDefault();
			selectScript(hit);
			scriptFilter = '';
			searchHighlightIdx = 0;
			searchInputEl?.blur();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			scriptFilter = '';
			searchHighlightIdx = 0;
			searchInputEl?.blur();
		}
	}
	let showContextRef = $state<boolean>(false);
	let resultFilter = $state<string>('');
	let resultRaw = $state<boolean>(false);

	let resultPayload = $derived.by((): ResponsePayload | null => {
		const res = store.commandResult;
		if (!res) return null;
		return {
			status: res.ok ? 200 : 500,
			ms: res.durationMs,
			format: 'json',
			rawText: JSON.stringify(res.result, null, 2),
			data: res.result,
			error: res.error
		};
	});

	let visibleLogs = $derived(store.commandResult?.logs ?? store.commandLiveLogs);
	let showOutputSheet = $derived(
		store.commandRunning ||
			store.commandProgressBars.length > 0 ||
			visibleLogs.length > 0 ||
			store.commandResult !== null
	);

	function selectScript(item: CommandScript) {
		store.activeScriptKind = item.kind;
		store.activeScriptFilename = item.filename;
		if (!store.commandRunning) {
			store.clearCommandOutput();
		}
	}

	function createScript(kind: 'command' | 'shared') {
		const slug = `${kind === 'shared' ? 'helper' : 'command'}-${uid()}`;
		const filename = `${slug}.mjs`;
		const template =
			kind === 'shared'
				? `export function helperName(value) {\n  return value;\n}\n`
				: `export default async function run(ctx) {\n  ctx.log('Running ${filename}');\n  return { ok: true, args: ctx.args };\n}\n`;

		const next: CommandScript = {
			name: slug,
			filename,
			kind,
			code: template
		};
		if (kind === 'shared') {
			store.data.sharedHelpers.push(next);
		} else {
			store.data.commands.push(next);
		}
		store.activeScriptKind = kind;
		store.activeScriptFilename = filename;
		void store.persistScript(next);
	}
</script>

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 transition-[grid-template-columns] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none {store.sidebarCollapsed.command
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Commands & Shared Helpers Sidebar -->
	<Sidebar
		collapsed={store.sidebarCollapsed.command}
		onToggleCollapse={() => store.toggleSidebar('command')}
		expandLabel={m.cmd_expand_sidebar()}
		collapseLabel={m.cmd_collapse_sidebar()}
		title={m.cmd_title()}
		addLabel={m.cmd_new_command()}
		onAdd={() => createScript('command')}
		bind:search={scriptFilter}
		bind:searchInputEl
		onSearchKeydown={handleScriptSearchKeydown}
		onSearchFocus={() => {
			searchFocused = true;
			searchHighlightIdx = 0;
		}}
		onSearchBlur={() => (searchFocused = false)}
		searchPlaceholder={m.cmd_search_placeholder()}
		searchAriaLabel={m.cmd_search_aria()}
	>
		{#if filteredCommands.length === 0 && scriptFilter.trim()}
			<EmptyState compact description={m.cmd_no_matching_commands()} />
		{:else}
			{#each filteredCommands as item, idx (item.filename)}
				{@const isKbHighlighted = searchFocused && idx === searchHighlightIdx}
				<SidebarItem
					active={store.activeScriptKind === 'command' && item.filename === store.activeScriptFilename}
					class={isKbHighlighted ? 'bg-hover ring-1 ring-inset ring-acc-border' : ''}
					onclick={() => selectScript(item)}
				>
					{#snippet leading()}
						<PhIcon name="file-code" size={15} class="flex-none text-ink-muted" />
					{/snippet}
					<span class="block truncate text-xs">{item.filename}</span>
				</SidebarItem>
			{/each}
		{/if}

		<div class="mt-4 flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-1 text-xs font-semibold text-ink-muted">
			<span>{m.cmd_shared_helpers()}</span>
			<Button
				variant="ghost"
				iconOnly
				aria-label={m.cmd_new_helper()}
				tooltip={m.cmd_new_helper()}
				onclick={() => createScript('shared')}
			>
				<PhIcon name="plus" />
			</Button>
		</div>

		{#if filteredHelpers.length === 0 && scriptFilter.trim()}
			<EmptyState compact description={m.cmd_no_matching_helpers()} />
		{:else}
			{#each filteredHelpers as item, idx (item.filename)}
				{@const isKbHighlighted =
					searchFocused && filteredCommands.length + idx === searchHighlightIdx}
				<SidebarItem
					active={store.activeScriptKind === 'shared' && item.filename === store.activeScriptFilename}
					class={isKbHighlighted ? 'bg-hover ring-1 ring-inset ring-acc-border' : ''}
					onclick={() => selectScript(item)}
				>
					{#snippet leading()}
						<PhIcon name="code" size={15} class="flex-none text-ink-muted" />
					{/snippet}
					<span class="block truncate text-xs">{item.filename}</span>
				</SidebarItem>
			{/each}
		{/if}
	</Sidebar>

	<!-- Command Workspace -->
	{#if script}
		<div class="grid min-h-0 min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-2">
			<!-- Editor Sheet -->
			<Sheet>
				<Toolbar borderBottom class="!justify-start">
					<Input
						variant="title"
						mono
						class="-ml-1.5 h-8 min-w-28 flex-1 text-[13.5px] font-medium"
						aria-label={m.cmd_filename_aria()}
						value={script.filename}
						oninput={(e: Event) => {
							script.filename = (e.currentTarget as HTMLInputElement).value;
							script.name = script.filename.replace(/\.mjs$/, '');
							store.activeScriptFilename = script.filename;
							store.debouncePersist(() => store.persistScript(script));
						}}
					/>

					<div class="ml-auto flex shrink-0 items-center gap-1">
						<Button
							variant="ghost"
							iconOnly={true}
							active={showContextRef}
							aria-label={m.cmd_context_ref_aria()}
							tooltip={m.cmd_context_ref_tip()}
							onclick={() => (showContextRef = !showContextRef)}
						>
							<PhIcon name="question-mark" />
						</Button>

						{#if script.kind === 'command'}
							{#if store.commandRunning}
								<Button danger onclick={() => store.stopCommand()}>
									<PhIcon name="stop" size={14} />
									<span>{m.cmd_stop()}</span>
								</Button>
							{/if}
							<Button
								variant="accent"
								disabled={store.commandRunning}
								onclick={() => store.runCommand()}
							>
								<PhIcon name="play" size={15} class="translate-x-[0.5px]" />
								<span>{store.commandRunning ? m.cmd_running() : m.cmd_run()}</span>
							</Button>
						{/if}

						<Button
							variant="ghost"
							iconOnly
							danger
							aria-label={m.cmd_delete_script()}
							tooltip={m.cmd_delete_script()}
							onclick={() => store.deleteScript(script)}
						>
							<PhIcon name="trash" />
						</Button>
					</div>
				</Toolbar>

				{#if showContextRef}
					<div
						in:subtleShift={PANEL_IN}
						out:subtleShift={PANEL_OUT}
						class="bg-field px-4 py-3 text-xs shadow-inset-line"
					>
						<div class="mb-1.5 font-semibold text-ink">{m.cmd_context_ref_heading_prefix()}<code class="font-mono">ctx</code>{m.cmd_context_ref_heading_suffix()}</div>
						<div class="grid grid-cols-1 gap-1 font-mono text-ink-muted md:grid-cols-2">
							<div>ctx.db(connId).query(sql, params)</div>
							<div>ctx.ssh(connId).exec(cmd)</div>
							<div>ctx.api(slug, credId?).call(ep, inputs)</div>
							<div>ctx.import.run(&#123; connectionId, table, rows | content &#125;)</div>
							<div>ctx.import.runPreset(preset, &#123; rows | content &#125;)</div>
							<div>ctx.shared.* (from workspace shared/)</div>
							<div>ctx.args (parsed JSON below)</div>
							<div>ctx.log(...args)</div>
							<div>const p = ctx.progress(label, &#123; total?, detail? &#125;)</div>
							<div>p.update(n, detail?) · p.increment(n?) · p.complete() · p.fail() · p.remove()</div>
							<div>ctx.signal (AbortSignal from Stop button)</div>
						</div>
					</div>
				{/if}

				<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
					<CodeMirror
						language="javascript"
						surface="transparent"
						class="min-h-0 flex-1"
						ariaLabel={m.cmd_script_source_aria()}
						value={script.code}
						onChange={(val) => {
							script.code = val;
							store.debouncePersist(() => store.persistScript(script));
						}}
						onModEnter={() => {
							if (script.kind === 'command' && !store.commandRunning) {
								void store.runCommand();
							}
						}}
					/>

					{#if script.kind === 'command'}
						<div class="flex shrink-0 flex-col shadow-inset-top">
							<div class="flex items-center justify-between bg-field px-3 py-1.5 text-xs font-medium text-ink-muted shadow-inset-line">
								<span>{m.cmd_args_heading_prefix()}<code class="font-mono">ctx.args</code>{m.cmd_args_heading_suffix()}</span>
							</div>
							<CodeMirror
								language="json"
								surface="transparent"
								compact
								lineNumbers={false}
								class="h-28"
								ariaLabel={m.cmd_args_aria()}
								bind:value={store.commandArgsJson}
								onModEnter={() => {
									if (!store.commandRunning) {
										void store.runCommand();
									}
								}}
							/>
						</div>
					{/if}
				</div>
			</Sheet>

			<!-- Output, Progress & Logs Sheet -->
			<div class="flex min-h-0 min-w-0 flex-col gap-2.5">
				{#if showOutputSheet}
					<Sheet minHeight={false} class="flex-none p-3">
						<div class="mb-2 flex items-center justify-between text-xs font-semibold text-ink-muted">
							<div class="flex items-center gap-1.5">
								{#if store.commandRunning}
									<PhIcon name="arrows-clockwise" size={13} class="animate-spin text-acc" />
									<span>{m.cmd_running_command()}</span>
								{:else}
									<span>{m.cmd_console_output()}</span>
								{/if}
							</div>
							{#if store.commandResult}
							<span class="tabular-nums">{store.commandResult.durationMs} ms</span>
							{/if}
						</div>

						{#if store.commandProgressBars.length > 0}
							<div class="mb-2.5 max-h-48 space-y-2.5 overflow-auto rounded-r1 bg-field px-3 py-2.5">
								{#each store.commandProgressBars as bar (bar.id)}
									<ProgressBar
										label={bar.label}
										detail={bar.detail}
										current={bar.current}
										total={bar.total}
										status={bar.status}
										compact
									/>
								{/each}
							</div>
						{/if}

						{#if store.commandResult?.error}
							<StatusNotice tone="error" compact class="mb-2">
								{store.commandResult.error}
							</StatusNotice>
						{/if}

						{#if visibleLogs.length > 0}
							<div class="max-h-40 overflow-auto rounded-r1 bg-field px-3 py-2 font-mono text-xs leading-relaxed">
								{#each visibleLogs as entry, idx (idx)}
									<div class={entry.level === 'error' ? 'text-danger' : entry.level === 'warn' ? 'text-method-put' : 'text-ink'}>
										<span class="text-ink-muted">[{entry.level}]</span> {entry.message}
									</div>
								{/each}
							</div>
						{:else if !store.commandRunning && store.commandProgressBars.length === 0}
							<div class="text-xs text-ink-muted">{m.cmd_no_logs()}</div>
						{/if}
					</Sheet>
				{/if}

				<div class="flex min-h-0 flex-1 flex-col">
					<ResponseViewer
						response={resultPayload}
						loading={store.commandRunning}
						filter={resultFilter}
						rawView={resultRaw}
						showImport={false}
						onFilterChange={(v) => (resultFilter = v)}
						onRawToggle={(v) => (resultRaw = v)}
					/>
				</div>
			</div>
		</div>
	{:else}
		<Sheet class="grid place-items-center p-8 text-center text-ink-muted">
			<EmptyState>
				<div>
					{m.cmd_empty_prefix()}<code class="font-mono">commands/</code>{m.cmd_empty_suffix()}
				</div>
			</EmptyState>
		</Sheet>
	{/if}
</main>
