<script lang="ts">
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import type { ExportFormat } from '$lib/types/workspace';
	import PhIcon from '../PhIcon.svelte';
	import { PopoverMenu } from '../ui';

	interface Props {
		store: WorkspaceStore;
		explorer: DbExplorerStore;
		tab: DbExplorerTab;
		disabled?: boolean;
		onRequestExport: (opts?: { format?: ExportFormat; anchorEl?: HTMLElement | null }) => void;
		onOpenSettings: (opts?: { promptZipExport?: boolean }) => void;
	}

	let {
		store,
		explorer,
		tab,
		disabled = false,
		onRequestExport,
		onOpenSettings
	}: Props = $props();

	let menuOpen = $state<boolean>(false);
	let menuPos = $state<{ top: number; left: number }>({ top: 0, left: 0 });
	let exportBtn = $state<HTMLButtonElement | null>(null);
	let triggerBtn = $state<HTMLButtonElement | null>(null);

	const formatOptions: Array<{ value: ExportFormat; label: string; icon: string }> = [
		{ value: 'xlsx', label: 'Excel (.xlsx)', icon: 'file-xls' },
		{ value: 'csv', label: 'CSV (.csv)', icon: 'file-csv' },
		{ value: 'json', label: 'JSON (.json)', icon: 'brackets-curly' },
		{ value: 'zip', label: 'ZIP archive (.zip)', icon: 'file-zip' }
	];

	let activeFormat = $derived<ExportFormat>(tab.exportConfig?.format ?? 'xlsx');
	let formatShortLabel = $derived(activeFormat.toUpperCase());

	let formatIcon = $derived.by(() => {
		if (activeFormat === 'csv') return 'file-csv';
		if (activeFormat === 'json') return 'brackets-curly';
		if (activeFormat === 'zip') return 'file-zip';
		return 'file-xls';
	});

	let isDisabled = $derived(
		disabled ||
			store.exportRunning ||
			!tab.connectionId ||
			(tab.kind === 'console' && !tab.sql.trim() && !tab.lastExecutedSql?.trim())
	);

	function handleExportTrigger(fmt?: ExportFormat, anchor?: HTMLElement | null) {
		const targetFormat = fmt ?? activeFormat;
		const cfg = explorer.ensureTabExportConfig(tab);
		if (fmt && cfg.format !== fmt) {
			cfg.format = fmt;
			void explorer.persistSavedQueryFromTab(tab.id);
		}
		menuOpen = false;
		onRequestExport({ format: targetFormat, anchorEl: anchor ?? exportBtn });
	}

	function toggleMenu() {
		if (menuOpen) {
			menuOpen = false;
			return;
		}
		if (!triggerBtn) return;
		const rect = triggerBtn.getBoundingClientRect();
		const menuWidth = 196;
		const menuHeight = 204;
		const openUpward = rect.bottom + menuHeight > window.innerHeight - 8;
		menuPos = {
			left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)),
			top: openUpward ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4
		};
		menuOpen = true;
	}
</script>

<div class="inline-flex h-7 shrink-0 items-center rounded-r1 bg-transparent">
	<button
		bind:this={exportBtn}
		type="button"
		disabled={isDisabled}
		class="inline-flex h-7 items-center gap-1 rounded-l-r1 border-0 px-2 text-xs font-medium text-ink transition-[background-color,color,transform] duration-100 ease-ui hover:bg-hover active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45"
		aria-label="Export as {formatShortLabel}"
		data-tip="Export as {formatShortLabel}"
		onclick={(e) => handleExportTrigger(undefined, e.currentTarget as HTMLElement)}
	>
		<PhIcon
			name={store.exportRunning ? 'arrows-clockwise' : formatIcon}
			size={14}
			class={store.exportRunning ? 'animate-spin text-acc' : 'text-ink-muted'}
		/>
		<span>Export</span>
		<span class="font-mono text-[10px] font-normal text-ink-muted">{formatShortLabel}</span>
	</button>

	<span class="my-1.5 h-3.5 w-px shrink-0 bg-line" aria-hidden="true"></span>

	<button
		bind:this={triggerBtn}
		type="button"
		disabled={isDisabled}
		data-export-menu-trigger
		aria-haspopup="menu"
		aria-expanded={menuOpen}
		aria-label="Export format & settings"
		data-tip="Export format & settings"
		class="grid h-7 w-7 shrink-0 place-items-center rounded-r-r1 border-0 text-ink-muted transition-[background-color,color,transform] duration-100 ease-ui hover:bg-hover hover:text-ink active:scale-[0.95] disabled:pointer-events-none disabled:opacity-45"
		onclick={toggleMenu}
	>
		<PhIcon name="caret-down" size={11} />
	</button>
</div>

<PopoverMenu
	bind:open={menuOpen}
	position={menuPos}
	widthClass="w-48"
	role="menu"
	ariaLabel="Export options"
	triggerAttr="data-export-menu-trigger"
>
	<div class="px-2 pb-1 pt-0.5 text-[11px] font-medium text-ink-muted">
		Export format
	</div>
	{#each formatOptions as opt (opt.value)}
		{@const isSelected = activeFormat === opt.value}
		<button
			type="button"
			role="menuitemradio"
			aria-checked={isSelected}
			class="flex h-8 w-full items-center gap-2 rounded-r1 px-2 text-left text-xs transition-[background-color,color,transform] duration-100 ease-ui active:scale-[0.985] {isSelected
				? 'bg-sel font-medium text-ink'
				: 'text-ink-muted hover:bg-hover hover:text-ink'}"
			onclick={() => handleExportTrigger(opt.value, exportBtn)}
		>
			<PhIcon name={opt.icon} size={14} class="shrink-0" />
			<span class="flex-1 truncate">{opt.label}</span>
			{#if isSelected}
				<PhIcon name="check" size={13} class="shrink-0 text-acc" />
			{/if}
		</button>
	{/each}

	<div class="my-1 border-t border-line"></div>

	<button
		type="button"
		role="menuitem"
		class="flex h-8 w-full items-center gap-2 rounded-r1 px-2 text-left text-xs text-ink-muted transition-[background-color,color,transform] duration-100 ease-ui hover:bg-hover hover:text-ink active:scale-[0.985]"
		onclick={() => {
			menuOpen = false;
			onOpenSettings();
		}}
	>
		<PhIcon name="sliders-horizontal" size={14} class="shrink-0" />
		<span class="flex-1 truncate">Export settings…</span>
	</button>
</PopoverMenu>
