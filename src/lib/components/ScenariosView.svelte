<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { uid, type WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type {
		ApiDefinition,
		DbWriteMode,
		EndpointDefinition,
		KeyValuePair,
		ScenarioAction,
		ScenarioDbAction,
		ScenarioDefinition,
		ScenarioStep
	} from '$lib/types/workspace';
	import { buildCurlCommand } from '$lib/utils/curl';
	import CredentialPicker from './CredentialPicker.svelte';
	import PhIcon from './PhIcon.svelte';
	import { PANEL_IN, PANEL_OUT, subtleShift } from './ui/transitions';
	import ResponseViewer from './ResponseViewer.svelte';
	import VariableAutocompleteInput from './VariableAutocompleteInput.svelte';
	import WorkspaceSidebarHeader from './WorkspaceSidebarHeader.svelte';
	import {
		Button,
		CodeMirror,
		EmptyState,
		Field,
		Input,
		Select,
		Sheet,
		Sidebar,
		SidebarItem,
		StatusNotice,
		type SelectOption
	} from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let api = $derived(store.activeApi);
	let scenarios = $derived(store.apiScenarios);
	let scenarioFilter = $state<string>('');
	let filteredScenarios = $derived.by(() => {
		const q = scenarioFilter.trim().toLowerCase();
		if (!q) return scenarios;
		return scenarios.filter((item) => item.name.toLowerCase().includes(q));
	});
	let scenario = $derived(store.activeScenario);
	let creds = $derived(store.apiCreds);
	let dbConns = $derived(store.dbConnections);
	let runResult = $derived(scenario ? store.scenarioRuns[scenario.id] : undefined);
	let breakpointIdx = $derived(scenario ? store.scenarioBreakpoints[scenario.id] ?? null : null);
	let running = $state<boolean>(false);
	let stepViewerState = $state<Record<string, { filter: string; rawView: boolean }>>({});
	let stepHeadersOpen = $state<Record<string, boolean>>({});

	function isStepHeadersOpen(stepKey: string, step: ScenarioStep, ep?: EndpointDefinition): boolean {
		if (stepKey in stepHeadersOpen) return stepHeadersOpen[stepKey];
		return (step.headers?.length ?? ep?.headers?.length ?? 0) > 0;
	}

	function toggleStepHeaders(stepKey: string, current: boolean) {
		stepHeadersOpen[stepKey] = !current;
	}

	function getStepHeaders(step: ScenarioStep, ep?: EndpointDefinition): KeyValuePair[] {
		return step.headers ?? ep?.headers ?? [];
	}

	function ensureStepHeaders(step: ScenarioStep, ep?: EndpointDefinition): KeyValuePair[] {
		if (!step.headers) {
			step.headers = ep?.headers ? ep.headers.map((h) => ({ ...h })) : [];
		}
		return step.headers;
	}

	function getStepViewer(stepKey: string): { filter: string; rawView: boolean } {
		return stepViewerState[stepKey] ?? { filter: '', rawView: false };
	}

	function setStepFilter(stepKey: string, filter: string) {
		const prev = getStepViewer(stepKey);
		stepViewerState[stepKey] = { ...prev, filter };
	}

	function setStepRawView(stepKey: string, rawView: boolean) {
		const prev = getStepViewer(stepKey);
		stepViewerState[stepKey] = { ...prev, rawView };
	}

	const MODES = $derived<Array<{ value: DbWriteMode; label: string }>>([
		{ value: 'insert', label: m.scenarios_mode_insert() },
		{ value: 'insert-many', label: m.scenarios_mode_insert_many() },
		{ value: 'upsert-many', label: m.scenarios_mode_upsert_many() },
		{ value: 'update', label: m.scenarios_mode_update() }
	]);

	const dbModeOptions = $derived<SelectOption[]>(
		MODES.map((mode) => ({
			value: mode.value,
			label: mode.label
		}))
	);

	let endpointOptions = $derived<SelectOption[]>(
		(api?.endpoints ?? []).map((epOpt, j) => ({
			value: j,
			label: `${epOpt.method}  ${epOpt.name}`,
			meta: epOpt.path,
			keywords: `${epOpt.method} ${epOpt.name} ${epOpt.path}`
		}))
	);

	let dbConnOptions = $derived<SelectOption[]>(
		dbConns.map((db) => ({
			value: db.id,
			label: db.name,
			meta: db.engine,
			keywords: `${db.name} ${db.engine}`
		}))
	);

	function extractTypedPaths(
		obj: unknown,
		prefix = ''
	): Array<{ path: string; type: string }> {
		if (obj === null) return [{ path: prefix, type: 'null' }];
		if (typeof obj === 'object') {
			if (Array.isArray(obj)) {
				if (obj.length === 0) return [{ path: prefix, type: 'array[0]' }];
				return [
					...(prefix ? [{ path: prefix, type: `array[${obj.length}]` }] : []),
					...extractTypedPaths(obj[0], `${prefix}[0]`)
				];
			}
			const keys = Object.keys(obj as Record<string, unknown>);
			return keys.flatMap((k) =>
				extractTypedPaths((obj as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k)
			);
		}
		return [{ path: prefix, type: typeof obj }];
	}

	function sampleOf(a: ApiDefinition, ep: EndpointDefinition): unknown {
		return { success: true, endpoint: ep.path, data: a.sample };
	}

	function inferStepVariables(
		sc: ScenarioDefinition,
		upToStep: number
	): { suggestions: string[]; typeMap: Record<string, string> } {
		if (!api) return { suggestions: [], typeMap: {} };
		const typeMap: Record<string, string> = {};
		const suggestions: string[] = [];
		const seen = new Set<string>();
		const runSteps = runResult?.steps ?? [];

		for (let j = 0; j < upToStep; j++) {
			const st = sc.steps[j];
			if (!st) continue;
			const liveStep = runSteps.find((r) => r.stepIndex === j);
			if (liveStep?.inferredFields?.length) {
				for (const field of liveStep.inferredFields.slice(0, 20)) {
					if (!field.path || seen.has(field.path)) continue;
					seen.add(field.path);
					suggestions.push(field.path);
					typeMap[field.path] = field.type;
				}
				continue;
			}
			const ep = api.endpoints[st.endpointIndex] ?? api.endpoints[0];
			if (!ep) continue;
			for (const entry of extractTypedPaths(sampleOf(api, ep)).slice(0, 16)) {
				if (!entry.path) continue;
				const fullPath = `s${j + 1}.${entry.path}`;
				if (seen.has(fullPath)) continue;
				seen.add(fullPath);
				suggestions.push(fullPath);
				typeMap[fullPath] = entry.type;
			}
		}

		return { suggestions, typeMap };
	}

	function syncInputsWithEndpoint(
		inputs: KeyValuePair[],
		ep: EndpointDefinition | undefined
	): KeyValuePair[] {
		if (!ep) return inputs;
		return ep.params.map((p) => ({
			key: p.key,
			value: inputs.find((x) => x.key === p.key)?.value ?? p.value
		}));
	}

	function sqlPreview(act: ScenarioDbAction): string {
		const cols = act.columns.map((c) => c.key).filter(Boolean);
		const table = act.table || 'table';
		const many = act.mode.includes('many');
		const tuple = `(${cols.map((c) => `:${c}`).join(', ')})`;
		const keyCol = act.keyColumn || 'id';

		if (act.mode === 'update') {
			return `UPDATE ${table}\nSET ${cols
				.filter((c) => c !== keyCol)
				.map((c) => `${c} = :${c}`)
				.join(', ')}\nWHERE ${keyCol} = :${keyCol}`;
		}

		let sql =
			`INSERT INTO ${table} (${cols.join(', ')})\nVALUES ${tuple}` +
			(many ? `,\n       ${tuple},\n       ${m.scenarios_sql_tuple_comment()}` : '');
		if (act.mode === 'upsert-many') {
			sql += `\nON CONFLICT (${keyCol}) DO UPDATE SET ${cols
				.filter((c) => c !== keyCol)
				.map((c) => `${c} = EXCLUDED.${c}`)
				.join(', ')}`;
		}
		return sql;
	}

	function createScenario() {
		if (!api) return;
		const item: ScenarioDefinition = {
			id: `s_${uid()}`,
			api: api.id,
			name: m.scenarios_default_name(),
			credentialId: creds[0]?.id || '',
			steps: []
		};
		store.data.scenarios.push(item);
		store.scSel = item.id;
		void store.persistScenario(item);
	}

	function addStep() {
		if (!scenario || !api) return;
		const ep = api.endpoints[0];
		scenario.steps.push({
			id: `st_${uid()}`,
			endpointIndex: 0,
			credentialId: '',
			inputs: ep ? ep.params.map((p) => ({ ...p })) : [],
			headers: ep?.headers ? ep.headers.map((h) => ({ ...h })) : undefined,
			body: ep?.body,
			then: []
		});
		void store.persistScenario(scenario);
	}

	function removeStep(index: number) {
		if (!scenario) return;
		scenario.steps.splice(index, 1);
		const bp = store.scenarioBreakpoints[scenario.id];
		if (typeof bp === 'number') {
			if (bp === index) store.scenarioBreakpoints[scenario.id] = null;
			else if (bp > index) store.scenarioBreakpoints[scenario.id] = bp - 1;
		}
		void store.persistScenario(scenario);
	}

	function moveStep(index: number, delta: number) {
		if (!scenario) return;
		const target = index + delta;
		if (target < 0 || target >= scenario.steps.length) return;
		const copy = [...scenario.steps];
		[copy[index], copy[target]] = [copy[target], copy[index]];
		scenario.steps = copy;
		const bp = store.scenarioBreakpoints[scenario.id];
		if (bp === index) store.scenarioBreakpoints[scenario.id] = target;
		else if (bp === target) store.scenarioBreakpoints[scenario.id] = index;
		void store.persistScenario(scenario);
	}

	function addCallAction(stepIndex: number) {
		if (!scenario || !api) return;
		const ep = api.endpoints[0];
		const act: ScenarioAction = {
			id: `act_${uid()}`,
			type: 'call',
			open: true,
			endpointIndex: 0,
			inputs: ep ? ep.params.map((p) => ({ ...p })) : []
		};
		scenario.steps[stepIndex].then.push(act);
		void store.persistScenario(scenario);
	}

	function addDbAction(stepIndex: number) {
		if (!scenario) return;
		const act: ScenarioAction = {
			id: `act_${uid()}`,
			type: 'db',
			open: true,
			connectionId: dbConns[0]?.id || '',
			mode: 'insert-many',
			table: '',
			path: '$.data.items[*]',
			keyColumn: '',
			columns: [{ key: '', value: '' }]
		};
		scenario.steps[stepIndex].then.push(act);
		void store.persistScenario(scenario);
	}

	function removeAction(stepIndex: number, actionIndex: number) {
		if (!scenario) return;
		scenario.steps[stepIndex].then.splice(actionIndex, 1);
		void store.persistScenario(scenario);
	}

	let copiedStepCurl = $state<string>('');

	async function copyStepCurl(stepIndex: number) {
		if (!api || !scenario) return;
		const step = scenario.steps[stepIndex];
		if (!step) return;
		const ep = api.endpoints[step.endpointIndex] ?? api.endpoints[0];
		if (!ep) return;

		const credId = step.credentialId || scenario.credentialId;
		const credTag = step.credentialId ? step.credentialTag : scenario.credentialTag;
		const cred = creds.find((c) => c.id === credId);
		const credValues = store.resolvedCredValues(cred, credTag || undefined);

		const cmd = buildCurlCommand({
			api,
			endpoint: ep,
			credential: cred,
			credValues,
			params: syncInputsWithEndpoint(step.inputs, ep),
			headers: step.headers ?? ep.headers,
			body: step.body ?? ep.body
		});

		const key = step.id || String(stepIndex);
		try {
			await navigator.clipboard?.writeText(cmd);
			copiedStepCurl = key;
			setTimeout(() => {
				if (copiedStepCurl === key) copiedStepCurl = '';
			}, 1400);
		} catch {
			// clipboard unavailable
		}
	}

	async function handleRun() {
		if (!scenario) return;
		running = true;
		try {
			await store.runScenario(scenario.id);
		} finally {
			running = false;
		}
	}
</script>

<main
	class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 transition-[grid-template-columns] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none {store.sidebarCollapsed.scenarios
		? 'lg:grid-cols-split-collapsed'
		: 'lg:grid-cols-split'}"
>
	<!-- Scenarios list -->
	<Sidebar
		collapsed={store.sidebarCollapsed.scenarios}
		onToggleCollapse={() => store.toggleSidebar('scenarios')}
		expandLabel={m.scenarios_expand_sidebar()}
		collapseLabel={m.scenarios_collapse_sidebar()}
		title={m.scenarios_title()}
		addLabel={m.scenarios_new()}
		onAdd={createScenario}
		bind:search={scenarioFilter}
		searchPlaceholder={m.scenarios_search_placeholder()}
		searchAriaLabel={m.scenarios_search_aria()}
	>
		{#snippet top()}
			<WorkspaceSidebarHeader {store} />
		{/snippet}
		{#if filteredScenarios.length === 0 && scenarioFilter.trim()}
			<EmptyState compact description={m.scenarios_no_matches()} />
		{:else}
			{#each filteredScenarios as item (item.id)}
				<SidebarItem active={item.id === store.scSel} onclick={() => (store.scSel = item.id)}>
					<div class="min-w-0 truncate">
						{item.name}
						<small class="block text-xs font-normal text-ink-muted">
							{item.steps.length === 1
								? m.scenarios_step_count_one({ count: String(item.steps.length) })
								: m.scenarios_step_count_other({ count: String(item.steps.length) })}
						</small>
					</div>
				</SidebarItem>
			{/each}
		{/if}
	</Sidebar>

	<!-- Scenario Flow Stage -->
	<section class="min-w-0 overflow-auto rounded-lg border border-line bg-surface-float">
		{#if scenario && api}
			<div class="px-5 py-4">
				<div class="flex flex-wrap items-center gap-2 pb-3">
					<Input
						variant="title"
						size="lg"
						class="-ml-2 min-w-40 flex-1 text-[16px]"
						aria-label={m.scenarios_name_aria()}
						value={scenario.name}
						oninput={(e: Event) => {
							scenario.name = (e.currentTarget as HTMLInputElement).value;
							store.debouncePersist(() => store.persistScenario(scenario));
						}}
					/>

					<div class="w-scen-cred flex-none">
						<CredentialPicker
							{store}
							credentialId={scenario.credentialId}
							credentialTag={scenario.credentialTag}
							adhocQueryId={scenario.adhocQueryId}
							adhocQueryParams={scenario.adhocQueryParams}
							adhocQueryTag={scenario.adhocQueryTag}
							ariaLabel={m.scenarios_credential_aria()}
							onChange={(next) => {
								scenario.credentialId = next.credentialId;
								scenario.credentialTag = next.credentialTag;
								scenario.adhocQueryId = next.adhocQueryId;
								scenario.adhocQueryParams = next.adhocQueryParams;
								scenario.adhocQueryTag = next.adhocQueryTag;
								void store.persistScenario(scenario);
							}}
						/>
					</div>

					<Button variant="accent" disabled={running} onclick={handleRun}>
						<PhIcon name="play" size={15} class="translate-x-[0.5px]" />
						<span>{running ? m.scenarios_running() : m.scenarios_run()}</span>
					</Button>

					{#if runResult}
						<Button
							onclick={() => {
								delete store.scenarioRuns[scenario.id];
							}}
						>
							{m.scenarios_clear()}
						</Button>
					{/if}

					<Button
						variant="ghost"
						iconOnly
						aria-label={m.scenarios_delete()}
						tooltip={m.scenarios_delete()}
						onclick={() => store.deleteScenario(scenario.id)}
					>
						<PhIcon name="trash" />
					</Button>
				</div>

				{#if runResult && !runResult.ok && runResult.error}
					<StatusNotice tone="error" class="mb-2.5 rounded-r2 bg-sheet px-3.5 py-2.5 shadow-elev">
						{runResult.error}
					</StatusNotice>
				{/if}

				{#if runResult && typeof runResult.stoppedAtBreakpointStep === 'number'}
					<StatusNotice
						tone="warning"
						icon="stop-circle"
						class="mb-2.5 rounded-r2 bg-sheet px-3.5 py-2 text-ink shadow-elev"
					>
						{m.scenarios_paused_breakpoint({ step: String(runResult.stoppedAtBreakpointStep + 1) })}
						{#snippet actions()}
							<Button
								size="sm"
								onclick={() => store.toggleScenarioBreakpoint(scenario.id, runResult.stoppedAtBreakpointStep!)}
							>
								{m.scenarios_remove_breakpoint()}
							</Button>
						{/snippet}
					</StatusNotice>
				{/if}

				{#if scenario.steps.length === 0}
					<Sheet minHeight={false}>
						<EmptyState description={m.scenarios_empty_steps()} />
					</Sheet>
				{/if}

				{#each scenario.steps as step, i (step.id || i)}
					{@const ep = api.endpoints[step.endpointIndex] ?? api.endpoints[0]}
					{@const stepVarData = inferStepVariables(scenario, i)}
					{@const stepVars = stepVarData.suggestions}
					{@const stepTypeMap = stepVarData.typeMap}
					{@const stepRefOptions = stepVars.map((refOpt) => ({
						value: `{{${refOpt}}}`,
						label: refOpt,
						mono: true
					}))}
					{@const actionVarData = inferStepVariables(scenario, i + 1)}
					{@const actionVars = actionVarData.suggestions}
					{@const actionTypeMap = actionVarData.typeMap}
					{@const actionRefOptions = actionVars.map((refOpt) => ({
						value: `{{${refOpt}}}`,
						label: refOpt,
						mono: true
					}))}
					{@const stepRun = runResult?.steps.find((r) => r.stepIndex === i)}
					{@const viewerKey = step.id || String(i)}
					{@const viewerState = getStepViewer(viewerKey)}
					{@const hasBreakpoint = breakpointIdx === i}
					{@const skippedByBreakpoint =
						runResult &&
						typeof runResult.stoppedAtBreakpointStep === 'number' &&
						i > runResult.stoppedAtBreakpointStep}

					{#if i > 0}
						<div class="ml-5 h-3.5 w-0.5 rounded-sm bg-field-line"></div>
					{/if}

					<div class="grid grid-cols-1 items-start gap-2 lg:grid-cols-scenario-step">
						<Sheet
							as="div"
							surface="panel"
							minHeight={false}
							class="rounded-[10px] border border-line {skippedByBreakpoint ? 'opacity-60' : ''}"
						>
							<div class="flex flex-wrap items-center gap-1.5 p-2">
								<span class="ml-1 grid h-6 w-6 flex-none place-items-center rounded-full bg-sel font-mono text-xs font-semibold">
									{i + 1}
								</span>

								<div class="min-w-40 flex-1">
									<Select
										searchable
										searchPlaceholder={m.scenarios_search_endpoints()}
										class="font-semibold"
										aria-label={m.scenarios_endpoint()}
										options={endpointOptions}
										value={step.endpointIndex}
										onChange={(val) => {
											const nextIdx = Number(val);
											step.endpointIndex = nextIdx;
											const nextEp = api.endpoints[nextIdx];
											step.inputs = syncInputsWithEndpoint(step.inputs, nextEp);
											step.headers = nextEp?.headers ? nextEp.headers.map((h) => ({ ...h })) : undefined;
											step.body = nextEp?.body;
											void store.persistScenario(scenario);
										}}
									/>
								</div>

								<div class="flex flex-none items-center gap-0.5">
									<CredentialPicker
										{store}
										compact={true}
										allowInherit={true}
										credentialId={step.credentialId}
										credentialTag={step.credentialTag}
										adhocQueryId={step.adhocQueryId}
										adhocQueryParams={step.adhocQueryParams}
										adhocQueryTag={step.adhocQueryTag}
										ariaLabel={m.scenarios_step_credential_aria({ step: String(i + 1) })}
										onChange={(next) => {
											step.credentialId = next.credentialId;
											step.credentialTag = next.credentialTag;
											step.adhocQueryId = next.adhocQueryId;
											step.adhocQueryParams = next.adhocQueryParams;
											step.adhocQueryTag = next.adhocQueryTag;
											void store.persistScenario(scenario);
										}}
									/>

									<Button
										variant="ghost"
										iconOnly
										class={copiedStepCurl === viewerKey ? 'text-acc' : 'text-ink-muted'}
										aria-label={m.scenarios_copy_curl_aria({ step: String(i + 1) })}
										tooltip={copiedStepCurl === viewerKey ? m.scenarios_copied_curl() : m.scenarios_copy_curl()}
										onclick={() => copyStepCurl(i)}
									>
										<PhIcon name={copiedStepCurl === viewerKey ? 'check' : 'terminal'} />
									</Button>

									<Button
										variant="ghost"
										iconOnly
										active={hasBreakpoint}
										class={hasBreakpoint ? 'text-danger' : 'text-ink-muted'}
										aria-label={hasBreakpoint
											? m.scenarios_clear_breakpoint_aria({ step: String(i + 1) })
											: m.scenarios_set_breakpoint_aria({ step: String(i + 1) })}
										aria-pressed={hasBreakpoint}
										tooltip={hasBreakpoint
											? m.scenarios_breakpoint_active_tooltip()
											: m.scenarios_break_after_tooltip()}
										onclick={() => store.toggleScenarioBreakpoint(scenario.id, i)}
									>
										<PhIcon name="stop-circle" />
									</Button>

									<Button
										variant="ghost"
										iconOnly
										aria-label={m.scenarios_move_up()}
										tooltip={m.scenarios_move_up()}
										disabled={i === 0}
										onclick={() => moveStep(i, -1)}
									>
										<PhIcon name="caret-up" />
									</Button>

									<Button
										variant="ghost"
										iconOnly
										aria-label={m.scenarios_move_down()}
										tooltip={m.scenarios_move_down()}
										disabled={i === scenario.steps.length - 1}
										onclick={() => moveStep(i, 1)}
									>
										<PhIcon name="caret-down" />
									</Button>

									<Button
										variant="ghost"
										iconOnly
										aria-label={m.scenarios_remove_step()}
										tooltip={m.scenarios_remove_step()}
										onclick={() => removeStep(i)}
									>
										<PhIcon name="trash" />
									</Button>
								</div>
							</div>

							<div class="h-px bg-line"></div>

							<div class="px-4 pb-1 pt-3">
								{#if ep}
									{@const syncedInputs = syncInputsWithEndpoint(step.inputs, ep)}
									{#if syncedInputs.length > 0}
										<div class="mb-2">
											{#each syncedInputs as inpItem, j (j)}
												<div class="mb-1.5 grid grid-cols-row-step items-center gap-2">
													<span class="truncate font-mono text-code-ui text-ink-muted">
														{inpItem.key}
													</span>
													<VariableAutocompleteInput
														value={inpItem.value}
														suggestions={stepVars}
														typeMap={stepTypeMap}
														ariaLabel={inpItem.key}
														onChange={(val) => {
															const next = syncedInputs.map((x) => ({ ...x }));
															next[j].value = val;
															step.inputs = next;
															store.debouncePersist(() => store.persistScenario(scenario));
														}}
													/>
													{#if stepVars.length > 0}
														<Select
															variant="ref"
															resetOnSelect
															placeholder={'{}'}
															searchable={stepVars.length > 6}
															searchPlaceholder={m.scenarios_search_variables()}
															class="bg-none !px-0 text-center font-mono text-ink-muted"
															aria-label={m.scenarios_insert_from_step()}
															tooltip={m.scenarios_insert_from_step()}
															options={stepRefOptions}
															onChange={(v) => {
																if (!v) return;
																const next = syncedInputs.map((x) => ({ ...x }));
																next[j].value = (next[j].value || '') + v;
																step.inputs = next;
																void store.persistScenario(scenario);
															}}
														/>
													{:else}
														<span></span>
													{/if}
												</div>
											{/each}
										</div>
									{/if}

									{#if ep.method !== 'GET'}
										<CodeMirror
											language={api.protocol === 'soap' ? 'xml' : 'auto'}
											surface="field"
											compact
											lineNumbers={false}
											lineWrapping
											class="mb-2 min-h-24 max-h-56"
											ariaLabel={m.scenarios_body()}
											value={step.body ?? ep.body ?? ''}
											onChange={(val) => {
												step.body = val;
												store.debouncePersist(() => store.persistScenario(scenario));
											}}
										/>
									{/if}

									{@const stepHeaders = getStepHeaders(step, ep)}
									{@const headersExpanded = isStepHeadersOpen(viewerKey, step, ep)}
									<div class="mb-2 py-1.5 shadow-inset-top">
										<div class="flex items-center justify-between gap-2">
											<button
												type="button"
												class="flex items-center gap-1.5 border-0 bg-transparent py-0.5 text-left text-xs font-medium text-ink-muted hover:text-ink"
												aria-expanded={headersExpanded}
												onclick={() => toggleStepHeaders(viewerKey, headersExpanded)}
											>
												<span class="inline-grid transition-transform duration-150 ease-ui {headersExpanded ? 'rotate-90' : ''}">
													<PhIcon name="caret-right" size={12} />
												</span>
												<span>
													{m.scenarios_headers()} <span class="tabular-nums">{stepHeaders.length}</span>
													{#if (api.headers?.length ?? 0) > 0}
														<span class="ml-1 font-normal opacity-80">{m.scenarios_api_headers_extra({ count: String(api.headers?.length ?? 0) })}</span>
													{/if}
												</span>
											</button>

											<Button
												variant="ghost"
												size="sm"
												class="!px-2"
												onclick={() => {
													const list = ensureStepHeaders(step, ep);
													list.push({ key: '', value: '' });
													stepHeadersOpen[viewerKey] = true;
													void store.persistScenario(scenario);
												}}
											>
												<PhIcon name="plus" size={12} />
												<span>{m.scenarios_add_header()}</span>
											</Button>
										</div>

										{#if headersExpanded}
											<div
												in:subtleShift={PANEL_IN}
												out:subtleShift={PANEL_OUT}
												class="mt-2"
											>
												{#if stepHeaders.length === 0}
													<div class="text-xs text-ink-muted">
														{(api.headers?.length ?? 0) > 0
															? m.scenarios_no_step_headers_api()
															: m.scenarios_no_step_headers()}
													</div>
												{:else}
													{#each stepHeaders as hdr, hj (hj)}
														<div class="row-reveal mb-1.5 grid grid-cols-row-c4 items-center gap-2">
															<Input
																mono
																aria-label={m.scenarios_step_header_name_aria()}
																placeholder="Header-Name"
																autocomplete="off"
																spellcheck={false}
																value={hdr.key}
																oninput={(e: Event) => {
																	const list = ensureStepHeaders(step, ep);
																	list[hj].key = (e.currentTarget as HTMLInputElement).value;
																	store.debouncePersist(() => store.persistScenario(scenario));
																}}
															/>
															<VariableAutocompleteInput
																value={hdr.value}
																suggestions={stepVars}
																typeMap={stepTypeMap}
																ariaLabel={hdr.key || m.scenarios_step_header_n_aria({ n: String(hj + 1) })}
																onChange={(val) => {
																	const list = ensureStepHeaders(step, ep);
																	list[hj].value = val;
																	store.debouncePersist(() => store.persistScenario(scenario));
																}}
															/>
															{#if stepVars.length > 0}
																<Select
																	variant="ref"
																	resetOnSelect
																	placeholder={'{}'}
																	searchable={stepVars.length > 6}
																	searchPlaceholder={m.scenarios_search_variables()}
																	class="bg-none !px-0 text-center font-mono text-ink-muted"
																	aria-label={m.scenarios_insert_from_step()}
																	tooltip={m.scenarios_insert_from_step()}
																	options={stepRefOptions}
																	onChange={(v) => {
																		if (!v) return;
																		const list = ensureStepHeaders(step, ep);
																		list[hj].value = (list[hj].value || '') + v;
																		void store.persistScenario(scenario);
																	}}
																/>
															{:else}
																<span></span>
															{/if}
															<Button
																variant="ghost"
																iconOnly
																class="row-action"
																aria-label={m.scenarios_remove_step_header_aria()}
																tooltip={m.scenarios_remove_header()}
																onclick={() => {
																	const list = ensureStepHeaders(step, ep);
																	list.splice(hj, 1);
																	void store.persistScenario(scenario);
																}}
															>
																<PhIcon name="x" />
															</Button>
														</div>
													{/each}
												{/if}
											</div>
										{/if}
									</div>
								{/if}

								{#each step.then as act, k (act.id || k)}
									{@const isCall = act.type === 'call'}
									{@const actEp = isCall
										? (api.endpoints[act.endpointIndex] ?? api.endpoints[0])
										: undefined}
									<div class="py-3 shadow-inset-top">
										<div class="flex items-center gap-2">
											<button
												type="button"
												class="flex flex-1 items-center gap-2 border-0 bg-transparent py-0.5 text-left font-medium"
												aria-expanded={act.open}
												onclick={() => {
													act.open = !act.open;
													void store.persistScenario(scenario);
												}}
											>
												<span
													class="inline-grid transition-transform duration-150 ease-ui {act.open ? 'rotate-90' : ''}"
												>
													<PhIcon name="caret-right" size={14} />
												</span>
												<span>
													{isCall
														? m.scenarios_call_action({ name: actEp?.name || m.scenarios_call_fallback() })
														: m.scenarios_write_action({ table: act.table || m.scenarios_write_fallback() })}
												</span>
												{#if !isCall}
													<small class="font-normal text-ink-muted">
														{MODES.find((mode) => mode.value === act.mode)?.label || ''}
													</small>
												{/if}
											</button>

											<Button
												variant="ghost"
												iconOnly
												aria-label={m.scenarios_remove_action()}
												tooltip={m.scenarios_remove_action()}
												onclick={() => removeAction(i, k)}
											>
												<PhIcon name="trash" />
											</Button>
										</div>

										{#if act.open}
											<div
												in:subtleShift={PANEL_IN}
												out:subtleShift={PANEL_OUT}
												class="pl-6 pt-3"
											>
												{#if act.type === 'call'}
													<Field label={m.scenarios_endpoint()} class="mb-3">
														<Select
															searchable
															searchPlaceholder={m.scenarios_search_endpoints()}
															aria-label={m.scenarios_action_endpoint_aria()}
															options={endpointOptions}
															value={act.endpointIndex}
															onChange={(val) => {
																const nextEpIdx = Number(val);
																act.endpointIndex = nextEpIdx;
																act.inputs = syncInputsWithEndpoint(act.inputs, api.endpoints[nextEpIdx]);
																void store.persistScenario(scenario);
															}}
														/>
													</Field>

													{#if actEp}
														{@const actInputs = syncInputsWithEndpoint(act.inputs, actEp)}
														{#each actInputs as inpItem, j (j)}
															<div class="mb-1.5 grid grid-cols-row-step items-center gap-2">
																<span class="truncate font-mono text-code-ui text-ink-muted">
																	{inpItem.key}
																</span>
																<VariableAutocompleteInput
																	value={inpItem.value}
																	suggestions={actionVars}
																	typeMap={actionTypeMap}
																	ariaLabel={inpItem.key}
																	onChange={(val) => {
																		const next = actInputs.map((x) => ({ ...x }));
																		next[j].value = val;
																		act.inputs = next;
																		store.debouncePersist(() => store.persistScenario(scenario));
																	}}
																/>
																<Select
																	variant="ref"
																	resetOnSelect
																	placeholder={'{}'}
																	searchable={actionVars.length > 6}
																	searchPlaceholder={m.scenarios_search_variables()}
																	disabled={actionRefOptions.length === 0}
																	class="bg-none !px-0 text-center font-mono text-ink-muted"
																	aria-label={m.scenarios_insert_from_step()}
																	options={actionRefOptions}
																	onChange={(v) => {
																		if (!v) return;
																		const next = actInputs.map((x) => ({ ...x }));
																		next[j].value = (next[j].value || '') + v;
																		act.inputs = next;
																		void store.persistScenario(scenario);
																	}}
																/>
															</div>
														{/each}
													{/if}
												{:else}
													{@const isMany = act.mode.includes('many')}
													{@const needsKey = act.mode === 'update' || act.mode === 'upsert-many'}
													<div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
														<Field label={m.scenarios_database()} class="mb-3">
															<Select
																searchable
																searchPlaceholder={m.scenarios_search_connections()}
																aria-label={m.scenarios_database()}
																options={dbConnOptions}
																value={act.connectionId}
																onChange={(val) => {
																	act.connectionId = val;
																	void store.persistScenario(scenario);
																}}
															/>
														</Field>

														<Field label={m.scenarios_operation()} class="mb-3">
															<Select
																aria-label={m.scenarios_operation()}
																options={dbModeOptions}
																value={act.mode}
																onChange={(val) => {
																	act.mode = val as DbWriteMode;
																	void store.persistScenario(scenario);
																}}
															/>
														</Field>

														<Field label={m.scenarios_table()} class="mb-3">
															<Input
																mono
																value={act.table}
																oninput={(e: Event) => {
																	act.table = (e.currentTarget as HTMLInputElement).value;
																	store.debouncePersist(() => store.persistScenario(scenario));
																}}
															/>
														</Field>

														{#if isMany}
															<Field label={m.scenarios_rows_from()} hint={m.scenarios_rows_from_hint()} class="mb-3">
																<Input
																	mono
																	placeholder="$.data.items[*]"
																	value={act.path}
																	oninput={(e: Event) => {
																		act.path = (e.currentTarget as HTMLInputElement).value;
																		store.debouncePersist(() => store.persistScenario(scenario));
																	}}
																/>
															</Field>
														{/if}

														{#if needsKey}
															<Field label={m.scenarios_key_column()} class="mb-3">
																<Input
																	mono
																	value={act.keyColumn}
																	oninput={(e: Event) => {
																		act.keyColumn = (e.currentTarget as HTMLInputElement).value;
																		store.debouncePersist(() => store.persistScenario(scenario));
																	}}
																/>
															</Field>
														{/if}
													</div>

													<div class="mb-2 mt-1 text-xs font-semibold text-ink-muted">{m.scenarios_columns()}</div>
													<div>
														{#each act.columns as col, ci (ci)}
															<div class="row-reveal mb-1.5 grid grid-cols-row-c4 items-center gap-2">
																<Input
																	mono
																	aria-label={m.scenarios_column_aria()}
																	value={col.key}
																	oninput={(e: Event) => {
																		col.key = (e.currentTarget as HTMLInputElement).value;
																		store.debouncePersist(() => store.persistScenario(scenario));
																	}}
																/>
																<VariableAutocompleteInput
																	value={col.value}
																	suggestions={actionVars}
																	typeMap={actionTypeMap}
																	ariaLabel={m.scenarios_value_aria()}
																	onChange={(val) => {
																		col.value = val;
																		store.debouncePersist(() => store.persistScenario(scenario));
																	}}
																/>
																<Select
																	variant="ref"
																	resetOnSelect
																	placeholder={'{}'}
																	searchable={actionVars.length > 6}
																	searchPlaceholder={m.scenarios_search_variables()}
																	disabled={actionRefOptions.length === 0}
																	class="bg-none !px-0 text-center font-mono text-ink-muted"
																	aria-label={m.scenarios_insert_from_step()}
																	options={actionRefOptions}
																	onChange={(v) => {
																		if (!v) return;
																		col.value = (col.value || '') + v;
																		void store.persistScenario(scenario);
																	}}
																/>
																<Button
																	variant="ghost"
																	iconOnly
																	class="row-action"
																	aria-label={m.scenarios_remove_column()}
																	onclick={() => {
																		act.columns.splice(ci, 1);
																		void store.persistScenario(scenario);
																	}}
																>
																	<PhIcon name="x" />
																</Button>
															</div>
														{/each}
													</div>

													<div class="flex flex-wrap items-center gap-2">
														<Button
															variant="ghost"
															onclick={() => {
																act.columns.push({ key: '', value: '' });
																void store.persistScenario(scenario);
															}}
														>
															<PhIcon name="plus" />
															<span>{m.scenarios_add_column()}</span>
														</Button>
														<span class="text-xs text-ink-muted">
															{#if isMany}
																<code class="font-mono">$.field</code>{m.scenarios_reads_each_row_suffix()}
															{/if}
															<code class="font-mono">{'{{s1.path}}'}</code>{m.scenarios_reads_step_response_suffix()}
														</span>
													</div>

													<div class="mb-2 mt-4 text-xs font-semibold text-ink-muted">
														{m.scenarios_sql_that_will_run()}
													</div>
													<pre
														class="m-0 overflow-auto rounded-r1 bg-field px-3 py-2.5 font-mono text-xs leading-relaxed"
													>{sqlPreview(act)}</pre>
												{/if}
											</div>
										{/if}
									</div>
								{/each}

								<div class="flex gap-2 py-3 shadow-inset-top">
									<Button variant="ghost" onclick={() => addCallAction(i)}>
										<PhIcon name="plus" />
										<span>{m.scenarios_call_endpoint()}</span>
									</Button>
									<Button variant="ghost" onclick={() => addDbAction(i)}>
										<PhIcon name="plus" />
										<span>{m.scenarios_write_database()}</span>
									</Button>
								</div>
							</div>
						</Sheet>

						<!-- Separated Explorer-style Response container for this step -->
						<ResponseViewer
							response={stepRun?.response ?? null}
							loading={running && !stepRun}
							showImport={false}
							headerLabel={m.scenarios_step_header_label({
								step: String(i + 1),
								name: ep?.name || m.scenarios_endpoint_fallback()
							})}
							emptyMessage={m.scenarios_no_response({ step: String(i + 1) })}
							filter={viewerState.filter}
							rawView={viewerState.rawView}
							copyPathWrapper={(p) => `{{s${i + 1}.data.${p}}}`}
							actionSummaries={stepRun?.actionSummaries ?? []}
							class="min-h-sheet-sm max-h-step-res lg:sticky lg:top-0"
							onFilterChange={(v) => setStepFilter(viewerKey, v)}
							onRawToggle={(v) => setStepRawView(viewerKey, v)}
						/>
					</div>

					{#if hasBreakpoint}
						<div class="mt-2 flex items-center gap-2">
							<div class="h-px flex-1 bg-danger"></div>
							<div class="flex items-center gap-1.5 rounded-r2 bg-sheet px-2.5 py-1 text-xs font-medium text-danger shadow-elev-s">
								<PhIcon name="stop-circle" size={14} />
								<span>{m.scenarios_breakpoint_after({ step: String(i + 1) })}</span>
								<button
									type="button"
									class="ml-1 text-ink-muted hover:text-ink"
									aria-label={m.scenarios_clear_breakpoint()}
									onclick={() => store.toggleScenarioBreakpoint(scenario.id, i)}
								>
									<PhIcon name="x" size={12} />
								</button>
							</div>
							<div class="h-px flex-1 bg-danger"></div>
						</div>
					{/if}
				{/each}

				<div class="ml-5 h-3.5 w-0.5 rounded-sm bg-field-line"></div>
				<Button onclick={addStep}>
					<PhIcon name="plus" />
					<span>{m.scenarios_add_step()}</span>
				</Button>
			</div>
		{:else}
			<EmptyState description={m.scenarios_no_scenarios()}>
				<Button onclick={createScenario}>
					<PhIcon name="plus" />
					<span>{m.scenarios_new()}</span>
				</Button>
			</EmptyState>
		{/if}
	</section>
</main>
