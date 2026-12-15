<script lang="ts">
	import type { DbExplainResult, ExplainSeverity } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button, StatusNotice } from '../ui';
	import { PANEL_IN, PANEL_OUT, subtleShift } from '../ui/transitions';

	interface Props {
		result?: DbExplainResult | null;
		loading?: boolean;
		error?: string | null;
		onInsertSql?: (sql: string) => void;
	}

	let { result = null, loading = false, error = null, onInsertSql }: Props = $props();

	let showRaw = $state<boolean>(false);
	let copiedId = $state<string>('');

	function dotClass(severity: ExplainSeverity): string {
		if (severity === 'critical') return 'bg-danger';
		if (severity === 'warn') return 'bg-method-put';
		return 'bg-method-get';
	}

	function formatCount(n?: number): string {
		if (n === undefined || !Number.isFinite(n)) return '—';
		return Math.round(n).toLocaleString('en-US');
	}

	async function copySql(id: string, sql: string) {
		try {
			await navigator.clipboard?.writeText(sql);
			copiedId = id;
			setTimeout(() => {
				if (copiedId === id) copiedId = '';
			}, 1500);
		} catch {
			// clipboard unavailable
		}
	}
</script>

<div class="min-h-0 flex-1 overflow-auto p-4">
	{#if loading}
		<div class="flex items-center justify-center gap-2 py-12 text-xs text-ink-muted">
			<PhIcon name="arrows-clockwise" size={14} class="animate-spin text-acc" />
			<span>Analyzing query plan…</span>
		</div>
	{:else if error}
		<div class="mx-auto max-w-3xl">
			<StatusNotice tone="error" compact>
				{error}
			</StatusNotice>
		</div>
	{:else if result}
		<div in:subtleShift={{ y: 4, duration: 140 }} class="mx-auto max-w-3xl space-y-5">
			<!-- Verdict -->
			<div class="flex flex-wrap items-center justify-between gap-3 rounded-r2 bg-field px-3.5 py-2.5">
				<div class="flex min-w-0 flex-1 items-center gap-2.5">
					<span
						class="h-2 w-2 shrink-0 rounded-full {dotClass(result.health)}"
						aria-hidden="true"
					></span>
					<div class="min-w-0">
						<div class="truncate text-sm font-semibold text-ink">{result.headline}</div>
						<div class="mt-0.5 truncate text-xs text-ink-muted">{result.summary}</div>
					</div>
				</div>

				<div class="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums text-ink-muted">
					{#if result.totalCost !== undefined}
						<span>cost {result.totalCost}</span>
					{/if}
					<span>{result.durationMs} ms</span>
				</div>
			</div>

			<!-- Proposed Changes -->
			{#if result.recommendations.length > 0}
				<section class="space-y-2">
					<div class="text-xs font-semibold text-ink-muted">Suggested changes</div>
					<div class="divide-y divide-line rounded-r2 bg-field px-3.5">
						{#each result.recommendations as rec (rec.id)}
							<div class="py-3">
								<div class="flex items-start gap-2">
									<span
										class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full {dotClass(rec.severity)}"
										aria-hidden="true"
									></span>
									<div class="min-w-0 flex-1">
										<div class="text-xs font-semibold text-ink">{rec.title}</div>
										<p class="mb-0 mt-0.5 text-pretty text-xs text-ink-muted">{rec.reason}</p>
									</div>
								</div>

								{#if rec.proposedSql}
									<div class="mt-2 ml-3.5 flex items-start justify-between gap-2 rounded-r1 bg-sheet px-2.5 py-2 shadow-elev-s">
										<pre class="m-0 min-w-0 flex-1 overflow-x-auto font-mono text-[11.5px] leading-relaxed text-ink select-text">{rec.proposedSql}</pre>
										<div class="flex shrink-0 items-center gap-0.5">
											<Button
												variant="ghost"
												size="xs"
												iconOnly
												aria-label="Copy SQL"
												tooltip={copiedId === rec.id ? 'Copied' : 'Copy SQL'}
												onclick={() => void copySql(rec.id, rec.proposedSql!)}
											>
												<PhIcon
													name="copy"
													activeName="check"
													active={copiedId === rec.id}
													size={13}
												/>
											</Button>
											{#if onInsertSql}
												<Button
													variant="ghost"
													size="xs"
													iconOnly
													aria-label="Append to SQL console"
													tooltip="Append to console"
													onclick={() => onInsertSql(rec.proposedSql!)}
												>
													<PhIcon name="plus" size={13} />
												</Button>
											{/if}
										</div>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</section>
			{/if}

			<!-- Step-by-step Plan -->
			{#if result.steps.length > 0}
				<section class="space-y-1.5">
					<div class="text-xs font-semibold text-ink-muted">Execution steps</div>
					<div class="divide-y divide-line rounded-r2 bg-field px-3.5">
						{#each result.steps as step (step.id)}
							<div
								class="py-2.5"
								style:padding-left={`${Math.min(step.depth, 6) * 14}px`}
							>
								<div class="flex flex-wrap items-center justify-between gap-2">
									<div class="flex min-w-0 items-center gap-2">
										<span
											class="h-1.5 w-1.5 shrink-0 rounded-full {dotClass(step.severity)}"
											aria-hidden="true"
										></span>
										<span class="truncate text-xs font-medium text-ink">{step.title}</span>
										{#if step.index}
											<span class="truncate rounded bg-acc-soft px-1.5 py-0.5 font-mono text-[10.5px] text-acc">
												{step.index}
											</span>
										{/if}
										{#if step.badges}
											{#each step.badges as badge (badge)}
												<span class="shrink-0 rounded bg-sheet px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted">
													{badge}
												</span>
											{/each}
										{/if}
									</div>

									{#if step.estimatedRows !== undefined}
										<span class="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
											~{formatCount(step.estimatedRows)} rows
										</span>
									{/if}
								</div>

								<p class="mb-0 mt-1 pl-3.5 text-pretty text-xs text-ink-muted">
									{step.explanation}
								</p>

								{#if step.filter}
									<div class="mt-1 truncate pl-3.5 font-mono text-[11px] text-ink-muted/80">
										{step.filter}
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</section>
			{/if}

			<!-- Collapsible Raw Plan -->
			<div>
				<button
					type="button"
					class="inline-flex items-center gap-1 rounded-r1 border-0 bg-transparent px-1.5 py-1 -ml-1.5 text-xs font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-hover hover:text-ink active:scale-[0.97]"
					aria-expanded={showRaw}
					onclick={() => (showRaw = !showRaw)}
				>
					<PhIcon
						name="caret-right"
						size={11}
						class="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] {showRaw ? 'rotate-90' : ''}"
					/>
					<span>{showRaw ? 'Hide raw plan' : 'Raw EXPLAIN'}</span>
				</button>

				{#if showRaw}
					<pre
						in:subtleShift={PANEL_IN}
						out:subtleShift={PANEL_OUT}
						class="mt-1.5 max-h-64 overflow-auto rounded-r2 bg-field p-3 font-mono text-[11px] leading-relaxed text-ink select-text"
					>{JSON.stringify(result.rawPlan, null, 2)}</pre>
				{/if}
			</div>
		</div>
	{/if}
</div>
