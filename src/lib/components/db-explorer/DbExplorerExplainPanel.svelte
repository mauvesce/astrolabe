<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { DbExplainResult, ExplainSeverity } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button, StatusNotice } from '../ui';
	import { PANEL_IN, PANEL_OUT, subtleShift } from '../ui/transitions';

	interface Props {
		open: boolean;
		result?: DbExplainResult | null;
		loading?: boolean;
		error?: string | null;
		onRerun?: () => void;
		onClose?: () => void;
		onInsertSql?: (sql: string) => void;
	}

	let {
		open = false,
		result = null,
		loading = false,
		error = null,
		onRerun,
		onClose,
		onInsertSql
	}: Props = $props();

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

<div
	class="explain-rail-shell shrink-0"
	data-open={open ? '' : undefined}
	inert={!open}
	aria-hidden={!open}
>
	<div class="explain-rail-clip">
		<aside
			aria-label={m.dbe_explain_aria()}
			class="explain-rail-body flex max-h-72 min-h-0 w-full flex-col border-t border-line bg-sheet lg:h-full lg:max-h-none lg:w-[380px] lg:border-l lg:border-t-0 xl:w-[420px]"
			data-open={open ? '' : undefined}
		>
			<!-- Rail Header -->
			<div class="flex flex-none items-center justify-between gap-2 px-3.5 py-2 shadow-inset-line">
				<div class="flex min-w-0 items-center gap-2">
					<PhIcon
						name={result && !loading
							? result.health === 'critical'
								? 'warning-circle'
								: result.health === 'warn'
									? 'warning'
									: 'check-circle'
							: 'gauge'}
						size={15}
						class="shrink-0 {result && !loading
							? result.health === 'critical'
								? 'text-danger'
								: result.health === 'warn'
									? 'text-warn'
									: 'text-acc'
							: 'text-ink-muted'}"
					/>
					<span class="truncate text-xs font-semibold text-ink">{m.dbe_explain_title()}</span>
					{#if result && !loading}
						<span class="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
							{result.durationMs} ms
						</span>
					{/if}
				</div>

				<div class="flex shrink-0 items-center gap-0.5">
					{#if onRerun}
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							disabled={loading}
							aria-label={m.dbe_explain_rerun()}
							tooltip={m.dbe_explain_rerun()}
							onclick={onRerun}
						>
							<PhIcon
								name="arrows-clockwise"
								size={13}
								class={loading ? 'animate-spin text-acc' : ''}
							/>
						</Button>
					{/if}
					{#if onClose}
						<Button
							variant="ghost"
							size="xs"
							iconOnly
							aria-label={m.dbe_explain_close_aria()}
							tooltip={m.common_close()}
							onclick={onClose}
						>
							<PhIcon name="x" size={13} />
						</Button>
					{/if}
				</div>
			</div>

			<!-- Rail Body -->
			<div class="min-h-0 flex-1 overflow-auto p-3.5">
				{#if loading}
					<div class="flex items-center justify-center gap-2 py-12 text-xs text-ink-muted">
						<PhIcon name="arrows-clockwise" size={14} class="animate-spin text-acc" />
						<span>{m.dbe_explain_analyzing()}</span>
					</div>
				{:else if error}
					<StatusNotice tone="error" compact>
						{error}
					</StatusNotice>
				{:else if result}
					<div in:subtleShift={{ y: 4, duration: 140 }} class="space-y-4">
						<!-- Verdict -->
						<div class="rounded-r2 bg-field px-3 py-2.5">
							<div class="text-xs font-semibold text-ink">{result.headline}</div>
							<div class="mt-0.5 text-pretty text-xs text-ink-muted">{result.summary}</div>
							{#if result.totalCost !== undefined}
								<div class="mt-1.5 font-mono text-[11px] tabular-nums text-ink-muted/85">
									{m.dbe_explain_plan_cost({ cost: String(result.totalCost) })}
								</div>
							{/if}
						</div>

						<!-- Proposed Changes -->
						{#if result.recommendations.length > 0}
							<section class="space-y-1.5">
								<div class="text-xs font-semibold text-ink-muted">{m.dbe_explain_suggested_changes()}</div>
								<div class="divide-y divide-line rounded-r2 bg-field px-3">
									{#each result.recommendations as rec (rec.id)}
										<div class="py-2.5">
											<div class="flex items-start gap-2">
												<PhIcon
													name={rec.severity === 'critical'
														? 'warning-circle'
														: rec.severity === 'warn'
															? 'warning'
															: 'info'}
													size={14}
													class="mt-0.5 shrink-0 {rec.severity === 'critical'
														? 'text-danger'
														: rec.severity === 'warn'
															? 'text-warn'
															: 'text-acc'}"
												/>
												<div class="min-w-0 flex-1">
													<div class="text-xs font-semibold text-ink">{rec.title}</div>
													<p class="mb-0 mt-0.5 text-pretty text-xs text-ink-muted">
														{rec.reason}
													</p>
												</div>
											</div>

											{#if rec.proposedSql}
												<div class="mt-2 ml-3.5 flex items-start justify-between gap-1.5 rounded-r1 bg-sheet px-2.5 py-2 shadow-elev-s">
													<pre class="m-0 min-w-0 flex-1 overflow-x-auto font-mono text-[11px] leading-relaxed text-ink select-text">{rec.proposedSql}</pre>
													<div class="flex shrink-0 items-center gap-0.5">
														<Button
															variant="ghost"
															size="xs"
															iconOnly
															aria-label={m.dbe_explain_copy_sql()}
															tooltip={copiedId === rec.id ? m.common_copied() : m.dbe_explain_copy_sql()}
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
																aria-label={m.dbe_explain_append_aria()}
																tooltip={m.dbe_explain_append_tip()}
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
								<div class="text-xs font-semibold text-ink-muted">{m.dbe_explain_steps()}</div>
								<div class="divide-y divide-line rounded-r2 bg-field px-3">
									{#each result.steps as step (step.id)}
										<div
											class="py-2.5"
											style:padding-left={`${Math.min(step.depth, 5) * 12}px`}
										>
											<div class="flex items-start justify-between gap-2">
												<div class="flex min-w-0 flex-wrap items-center gap-1.5">
													<PhIcon
														name={step.severity === 'critical'
															? 'warning-circle'
															: step.severity === 'warn'
																? 'warning'
																: 'check-circle'}
														size={13}
														class="shrink-0 {step.severity === 'critical'
															? 'text-danger'
															: step.severity === 'warn'
																? 'text-warn'
																: 'text-acc'}"
													/>
													<span class="text-xs font-medium text-ink">{step.title}</span>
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
														~{formatCount(step.estimatedRows)}r
													</span>
												{/if}
											</div>

											<p class="mb-0 mt-1 pl-3 text-pretty text-xs text-ink-muted">
												{step.explanation}
											</p>

											{#if step.filter}
												<div class="mt-1 truncate pl-3 font-mono text-[11px] text-ink-muted/80">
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
								<span>{showRaw ? m.dbe_explain_hide_raw() : m.dbe_explain_raw()}</span>
							</button>

							{#if showRaw}
								<pre
									in:subtleShift={PANEL_IN}
									out:subtleShift={PANEL_OUT}
									class="mt-1.5 max-h-64 overflow-auto rounded-r2 bg-field p-2.5 font-mono text-[11px] leading-relaxed text-ink select-text"
								>{JSON.stringify(result.rawPlan, null, 2)}</pre>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		</aside>
	</div>
</div>

<style>
	/* Interruptible CSS grid shell smoothly pushes sibling editor + grid without snapping */
	.explain-rail-shell {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows 200ms cubic-bezier(0.32, 0.72, 0, 1);
	}

	.explain-rail-shell[data-open] {
		grid-template-rows: 1fr;
		transition: grid-template-rows 240ms cubic-bezier(0.32, 0.72, 0, 1);
	}

	.explain-rail-clip {
		min-width: 0;
		min-height: 0;
		overflow: hidden;
	}

	.explain-rail-body {
		opacity: 0;
		transform: translateY(8px);
		transition:
			opacity 110ms cubic-bezier(0.23, 1, 0.32, 1),
			transform 180ms cubic-bezier(0.32, 0.72, 0, 1);
	}

	.explain-rail-body[data-open] {
		opacity: 1;
		transform: translate3d(0, 0, 0);
		transition:
			opacity 180ms cubic-bezier(0.23, 1, 0.32, 1) 40ms,
			transform 240ms cubic-bezier(0.32, 0.72, 0, 1);
	}

	@media (min-width: 1024px) {
		.explain-rail-shell {
			height: 100%;
			grid-template-rows: 1fr;
			grid-template-columns: 0fr;
			transition: grid-template-columns 200ms cubic-bezier(0.32, 0.72, 0, 1);
		}

		.explain-rail-shell[data-open] {
			grid-template-columns: 1fr;
			transition: grid-template-columns 240ms cubic-bezier(0.32, 0.72, 0, 1);
		}

		.explain-rail-body {
			transform: translateX(12px);
		}

		.explain-rail-body[data-open] {
			transform: translate3d(0, 0, 0);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.explain-rail-shell,
		.explain-rail-shell[data-open] {
			transition-duration: 0ms;
		}

		.explain-rail-body,
		.explain-rail-body[data-open] {
			transform: none;
			transition: opacity 120ms ease;
		}
	}
</style>
