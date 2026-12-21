<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import {
		BUILTIN_KEYBIND_HINTS,
		KEYBIND_BY_ID,
		KEYBIND_DEFINITIONS,
		KEYBIND_SCOPES,
		KEYBIND_SCOPE_LABELS,
		findKeybindConflicts,
		formatChord,
		isMacPlatform,
		recordKeyboardEvent,
		resolveKeybindChord,
		type KeybindId
	} from '$lib/utils/keybinds';
	import PhIcon from './PhIcon.svelte';
	import { Badge, Button, EmptyState, Kbd, SearchInput } from './ui';

	interface Props {
		store: WorkspaceStore;
	}

	let { store }: Props = $props();

	let search = $state<string>('');
	let recordingId = $state<KeybindId | null>(null);
	let mac = $derived(isMacPlatform());

	let overrides = $derived(store.data.settings.keybinds);
	let customizedCount = $derived(overrides ? Object.keys(overrides).length : 0);
	let conflicts = $derived(findKeybindConflicts(overrides));

	let filteredByScope = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return KEYBIND_SCOPES.map((scope) => {
			const items = KEYBIND_DEFINITIONS.filter((def) => {
				if (def.scope !== scope) return false;
				if (!q) return true;
				const chord = resolveKeybindChord(def.id, overrides);
				const formatted = formatChord(chord, mac).toLowerCase();
				return (
					def.label.toLowerCase().includes(q) ||
					def.description.toLowerCase().includes(q) ||
					chord.toLowerCase().includes(q) ||
					formatted.includes(q)
				);
			});
			return { scope, label: KEYBIND_SCOPE_LABELS[scope], items };
		}).filter((group) => group.items.length > 0);
	});

	let filteredBuiltins = $derived.by(() => {
		const q = search.trim().toLowerCase();
		if (!q) return BUILTIN_KEYBIND_HINTS;
		return BUILTIN_KEYBIND_HINTS.filter(
			(item) =>
				item.label.toLowerCase().includes(q) ||
				item.description.toLowerCase().includes(q) ||
				item.chord.toLowerCase().includes(q)
		);
	});

	function isCustomized(id: KeybindId): boolean {
		return Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, id));
	}

	function startRecording(id: KeybindId) {
		recordingId = recordingId === id ? null : id;
	}

	$effect(() => {
		if (!recordingId) return;
		const targetId = recordingId;

		const handleCapture = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();

			if (e.key === 'Escape') {
				recordingId = null;
				return;
			}

			if (
				(e.key === 'Backspace' || e.key === 'Delete') &&
				!e.metaKey &&
				!e.ctrlKey &&
				!e.altKey &&
				!e.shiftKey
			) {
				recordingId = null;
				void store.setKeybind(targetId, '');
				return;
			}

			const recorded = recordKeyboardEvent(e);
			if (!recorded) return;

			recordingId = null;
			void store.setKeybind(targetId, recorded);
		};

		const handlePointerDown = (e: PointerEvent) => {
			const target = e.target;
			if (target instanceof Element && target.closest(`[data-kb-rec="${targetId}"]`)) {
				return;
			}
			recordingId = null;
		};

		window.addEventListener('keydown', handleCapture, true);
		window.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			window.removeEventListener('keydown', handleCapture, true);
			window.removeEventListener('pointerdown', handlePointerDown, true);
		};
	});

	function formatBuiltinChord(raw: string): string {
		return raw
			.split(' / ')
			.map((part) => (part.includes('Mod+') ? formatChord(part, mac) : part))
			.join(' / ');
	}
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
	<!-- Top Filter & Reset Strip -->
	<div class="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
		<div class="min-w-0 flex-1">
			<div class="text-[13.5px] font-medium text-ink-strong">{m.keybinds_title()}</div>
			<div class="mt-0.5 text-[12px] text-ink-muted">
				{m.keybinds_desc_prefix()} <Kbd>Esc</Kbd> {m.keybinds_desc_mid()} <Kbd>⌫</Kbd> {m.keybinds_desc_suffix()}
			</div>
		</div>
		<div class="flex shrink-0 items-center gap-2">
			<SearchInput
				bind:value={search}
				size="sm"
				class="w-48"
				placeholder={m.keybinds_filter_placeholder()}
				ariaLabel={m.keybinds_filter_placeholder()}
			/>
			{#if customizedCount > 0}
				<Button
					variant="ghost"
					size="sm"
					onclick={() => void store.resetAllKeybinds()}
				>
					<PhIcon name="arrow-counter-clockwise" size={14} />
					<span>{m.keybinds_reset_all({ count: String(customizedCount) })}</span>
				</Button>
			{/if}
		</div>
	</div>

	<!-- Scrollable Shortcut Groups -->
	<div class="min-h-0 flex-1 overflow-auto px-5 py-4">
		{#if filteredByScope.length === 0 && filteredBuiltins.length === 0}
			<EmptyState compact description={m.keybinds_empty()} />
		{:else}
			<div class="space-y-6">
				{#each filteredByScope as group (group.scope)}
					<section>
						<div class="mb-2 flex items-center justify-between text-[12px] font-medium text-ink-muted">
							<span>{group.label}</span>
							<span class="font-mono text-[11px] tabular-nums text-ink-subtle">
								{group.items.length}
							</span>
						</div>

						<div class="divide-y divide-line-subtle overflow-hidden rounded-[10px] border border-line bg-recessed">
							{#each group.items as def (def.id)}
								{@const chord = resolveKeybindChord(def.id, overrides)}
								{@const formatted = formatChord(chord, mac)}
								{@const isRec = recordingId === def.id}
								{@const custom = isCustomized(def.id)}
								{@const conflictIds = conflicts.get(def.id)}
								<div
									class="row-reveal flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-hover"
								>
									<div class="min-w-0 flex-1">
										<div class="flex flex-wrap items-center gap-2">
											<span class="text-[13px] font-medium text-ink-strong">{def.label}</span>
											{#if custom}
												<Badge tone="info">{m.common_custom()}</Badge>
											{/if}
											{#if conflictIds && conflictIds.length > 0}
												<Badge
													tone="warning"
													icon="warning"
													tooltip={m.keybinds_conflict_tip({ names: conflictIds.map((cid) => KEYBIND_BY_ID[cid]?.label ?? cid).join(', ') })}
												>
													{m.keybinds_conflict()}
												</Badge>
											{/if}
										</div>
										<div class="mt-0.5 text-[12px] text-ink-muted">{def.description}</div>
									</div>

									<div class="flex shrink-0 items-center gap-1">
										{#if custom}
											<Button
												variant="ghost"
												size="xs"
												iconOnly
												class="row-action"
												aria-label={m.keybinds_reset_tip({ chord: formatChord(def.defaultChord, mac) })}
												tooltip={m.keybinds_reset_tip({ chord: formatChord(def.defaultChord, mac) })}
												onclick={() => void store.resetKeybind(def.id)}
											>
												<PhIcon name="arrow-counter-clockwise" size={13} />
											</Button>
										{/if}

										{#if chord && !isRec}
											<Button
												variant="ghost"
												size="xs"
												iconOnly
												class="row-action"
												aria-label={m.keybinds_unbind_tip()}
												tooltip={m.keybinds_unbind_tip()}
												onclick={() => void store.setKeybind(def.id, '')}
											>
												<PhIcon name="x" size={13} />
											</Button>
										{/if}

										<button
											type="button"
											data-kb-rec={def.id}
											aria-label={def.label}
											class="inline-flex h-8 min-w-[96px] items-center justify-center gap-1.5 rounded-[8px] border px-2.5 font-mono text-[12px] transition-[background-color,border-color,color] duration-150 ease-ui {isRec
												? 'border-acc-border bg-acc-soft text-acc'
												: chord
													? 'border-line bg-surface-float text-ink-strong hover:border-line-interactive hover:bg-hover'
													: 'border-line-subtle bg-transparent text-ink-subtle hover:border-line-interactive hover:text-ink'}"
											onclick={() => startRecording(def.id)}
										>
											{#if isRec}
												<span class="animate-pulse font-sans text-[12px] font-medium">{m.keybinds_press_keys()}</span>
											{:else if formatted}
												<span>{formatted}</span>
											{:else}
												<span class="font-sans text-[12px] italic">{m.keybinds_unbound()}</span>
											{/if}
										</button>
									</div>
								</div>
							{/each}
						</div>
					</section>
				{/each}

				{#if filteredBuiltins.length > 0}
					<section>
						<div class="mb-2 flex items-center justify-between text-[12px] font-medium text-ink-muted">
							<span>{m.keybinds_builtins_title()}</span>
							<span class="text-[11px] text-ink-subtle">{m.keybinds_builtins_standard()}</span>
						</div>

						<div class="divide-y divide-line-subtle overflow-hidden rounded-[10px] border border-line bg-recessed">
							{#each filteredBuiltins as item (item.id)}
								<div class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
									<div class="min-w-0 flex-1">
										<div class="text-[13px] font-medium text-ink">{item.label}</div>
										<div class="mt-0.5 text-[12px] text-ink-muted">{item.description}</div>
									</div>
									<Kbd class="h-6 px-2 text-[11.5px]">{formatBuiltinChord(item.chord)}</Kbd>
								</div>
							{/each}
						</div>
					</section>
				{/if}
			</div>
		{/if}
	</div>
</div>
