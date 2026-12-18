<script lang="ts">
	import { tick } from 'svelte';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button, SearchInput } from '../ui';
	import { MENU_IN, MENU_OUT, subtleShift } from '../ui/transitions';

	interface Props {
		explorer: DbExplorerStore;
		activeTabId?: string | null;
		getTabLabel?: (tab: DbExplorerTab) => string;
	}

	let { explorer, activeTabId = null, getTabLabel }: Props = $props();

	let open = $state<boolean>(false);
	let query = $state<string>('');
	let activeIdx = $state<number>(0);
	let triggerEl = $state<HTMLButtonElement | null>(null);
	let menuEl = $state<HTMLDivElement | null>(null);
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);
	let pos = $state<{ top: number; right: number }>({ top: 0, right: 12 });

	function tabIcon(kind: DbExplorerTab['kind']): string {
		if (kind === 'view') return 'eyeglasses';
		if (kind === 'custom_from') return 'git-merge';
		if (kind === 'console') return 'terminal';
		return 'table';
	}

	function resolveLabel(tab: DbExplorerTab): string {
		return getTabLabel ? getTabLabel(tab) : tab.title;
	}

	let filteredTabs = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return explorer.tabs;
		const tokens = q.split(/\s+/).filter(Boolean);
		return explorer.tabs.filter((tab) => {
			const connName = explorer.getConnection(tab.connectionId)?.name ?? '';
			const hay = `${resolveLabel(tab)} ${tab.title} ${tab.database} ${connName} ${tab.objectName}`.toLowerCase();
			return tokens.every((tok) => hay.includes(tok));
		});
	});

	$effect(() => {
		if (activeIdx >= filteredTabs.length) {
			activeIdx = Math.max(0, filteredTabs.length - 1);
		}
	});

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	function updatePosition() {
		if (!triggerEl) return;
		const rect = triggerEl.getBoundingClientRect();
		const vw = window.innerWidth;
		pos = {
			top: Math.round(rect.bottom + 6),
			right: Math.max(8, Math.round(vw - rect.right))
		};
	}

	async function openMenu() {
		if (explorer.tabs.length === 0) return;
		query = '';
		const currentIdx = explorer.tabs.findIndex((t) => t.id === activeTabId);
		activeIdx = currentIdx >= 0 ? currentIdx : 0;
		updatePosition();
		open = true;
		await tick();
		if (explorer.tabs.length > 5) {
			searchInputEl?.focus();
		} else {
			menuEl?.focus();
		}
		scrollActiveIntoView();
	}

	function closeMenu(restoreFocus = false) {
		if (!open) return;
		open = false;
		query = '';
		if (restoreFocus) triggerEl?.focus();
	}

	function selectTab(tab: DbExplorerTab) {
		explorer.selectTab(tab.id);
		closeMenu(false);
	}

	function closeOtherTabs() {
		if (!activeTabId) return;
		const toClose = explorer.tabs.filter((t) => t.id !== activeTabId).map((t) => t.id);
		for (const id of toClose) {
			explorer.closeTab(id);
		}
		if (explorer.tabs.length <= 1) closeMenu(false);
	}

	function closeAllTabs() {
		const ids = explorer.tabs.map((t) => t.id);
		for (const id of ids) {
			explorer.closeTab(id);
		}
		closeMenu(false);
	}

	function scrollActiveIntoView() {
		if (!listEl) return;
		const el = listEl.querySelector<HTMLElement>(`[data-tab-opt-idx="${activeIdx}"]`);
		el?.scrollIntoView({ block: 'nearest' });
	}

	function handleMenuKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (filteredTabs.length > 0) {
				activeIdx = (activeIdx + 1) % filteredTabs.length;
				scrollActiveIntoView();
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (filteredTabs.length > 0) {
				activeIdx = (activeIdx - 1 + filteredTabs.length) % filteredTabs.length;
				scrollActiveIntoView();
			}
		} else if (e.key === 'Enter') {
			const picked = filteredTabs[activeIdx];
			if (picked) {
				e.preventDefault();
				selectTab(picked);
			}
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			closeMenu(true);
		}
	}

	$effect(() => {
		if (!open) return;

		const handlePointerDown = (e: PointerEvent) => {
			const target = e.target;
			if (!(target instanceof Node)) {
				closeMenu(false);
				return;
			}
			if (triggerEl?.contains(target) || menuEl?.contains(target)) return;
			closeMenu(false);
		};

		const handleKeyDownCapture = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				closeMenu(true);
			}
		};

		const handleViewportChange = () => updatePosition();

		window.addEventListener('pointerdown', handlePointerDown, true);
		window.addEventListener('keydown', handleKeyDownCapture, true);
		window.addEventListener('resize', handleViewportChange);
		return () => {
			window.removeEventListener('pointerdown', handlePointerDown, true);
			window.removeEventListener('keydown', handleKeyDownCapture, true);
			window.removeEventListener('resize', handleViewportChange);
		};
	});
</script>

{#if explorer.tabs.length > 0}
	<button
		bind:this={triggerEl}
		type="button"
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label={`Open tabs (${explorer.tabs.length})`}
		data-tip={`Open tabs (${explorer.tabs.length})`}
		class="inline-flex h-6 items-center gap-1 rounded-r1 px-1.5 font-mono text-[11px] tabular-nums transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] {open
			? 'bg-sel text-ink'
			: 'text-ink-muted hover:bg-hover hover:text-ink'}"
		onclick={() => {
			if (open) {
				closeMenu(false);
			} else {
				void openMenu();
			}
		}}
	>
		<PhIcon name="stack" size={12} />
		<span>{explorer.tabs.length}</span>
	</button>
{/if}

{#if open}
	<div
		use:portal
		bind:this={menuEl}
		role="dialog"
		aria-label="Open tabs"
		tabindex="-1"
		in:subtleShift={MENU_IN}
		out:subtleShift={MENU_OUT}
		class="fixed z-50 flex w-72 max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-r2 bg-sheet shadow-pop focus:outline-none"
		style:transform-origin="top right"
		style:top="{pos.top}px"
		style:right="{pos.right}px"
		onkeydown={handleMenuKeydown}
	>
		{#if explorer.tabs.length > 5}
			<div class="shrink-0 p-1.5 shadow-inset-line">
				<SearchInput
					bind:value={query}
					bind:inputEl={searchInputEl}
					size="sm"
					placeholder="Filter tabs…"
					ariaLabel="Filter open tabs"
				/>
			</div>
		{/if}

		<div
			bind:this={listEl}
			role="listbox"
			aria-label="Open tabs"
			class="max-h-72 overflow-y-auto p-1"
		>
			{#if filteredTabs.length === 0}
				<div class="px-3 py-4 text-center text-xs text-ink-muted">No matching tabs.</div>
			{:else}
				{#each filteredTabs as tab, idx (tab.id)}
					{@const isCurrent = tab.id === activeTabId}
					{@const isHighlighted = idx === activeIdx}
					{@const dirty = explorer.hasUnsavedChanges(tab)}
					<div
						role="option"
						tabindex="-1"
						aria-selected={isCurrent}
						data-tab-opt-idx={idx}
						class="row-reveal flex items-center gap-1 rounded-r1 pr-1 transition-colors duration-100 ease-ui {isHighlighted
							? 'bg-sel text-ink'
							: 'text-ink hover:bg-hover'}"
						onmouseenter={() => (activeIdx = idx)}
					>
						<button
							type="button"
							class="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs"
							onclick={() => selectTab(tab)}
						>
							<PhIcon
								name={tabIcon(tab.kind)}
								active={isCurrent}
								size={13}
								class="shrink-0 {isCurrent ? 'text-acc' : 'text-ink-muted'}"
							/>
							<span class="min-w-0 flex-1 truncate {isCurrent ? 'font-medium text-ink' : 'text-ink'}">
								{resolveLabel(tab)}
							</span>
							{#if dirty}
								<span class="shrink-0 font-mono text-[11px] font-medium text-warn" title="Unsaved changes">*</span>
							{/if}
						</button>

						<Button
							variant="ghost"
							size="xs"
							iconOnly
							class="row-action shrink-0 text-ink-muted hover:text-ink"
							aria-label={`Close ${tab.title}`}
							onclick={(e) => {
								e.stopPropagation();
								explorer.closeTab(tab.id);
								if (explorer.tabs.length === 0) closeMenu(false);
							}}
						>
							<PhIcon name="x" size={11} />
						</Button>
					</div>
				{/each}
			{/if}
		</div>

		{#if explorer.tabs.length > 1}
			<div class="flex items-center justify-end gap-1 px-1.5 py-1 shadow-inset-top">
				{#if activeTabId}
					<Button variant="ghost" size="xs" onclick={closeOtherTabs}>Close others</Button>
				{/if}
				<Button variant="ghost" size="xs" danger onclick={closeAllTabs}>Close all</Button>
			</div>
		{/if}
	</div>
{/if}
