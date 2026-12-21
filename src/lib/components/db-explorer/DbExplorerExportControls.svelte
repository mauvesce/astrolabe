<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import type { ExportFormat } from '$lib/types/workspace';
	import PhIcon from '../PhIcon.svelte';
	import { Button, PopoverMenu } from '../ui';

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
	let triggerBtn = $state<HTMLButtonElement | null>(null);

	let formatOptions = $derived<Array<{ value: ExportFormat; label: string; icon: string }>>([
		{ value: 'xlsx', label: m.dbe_export_xlsx(), icon: 'file-xls' },
		{ value: 'csv', label: m.dbe_export_csv(), icon: 'file-csv' },
		{ value: 'json', label: m.dbe_export_json(), icon: 'brackets-curly' },
		{ value: 'zip', label: m.dbe_export_zip(), icon: 'file-zip' }
	]);

	let activeFormat = $derived<ExportFormat>(tab.exportConfig?.format ?? 'xlsx');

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
		onRequestExport({ format: targetFormat, anchorEl: anchor ?? triggerBtn });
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

<Button
	bind:ref={triggerBtn}
	type="button"
	variant="ghost"
	iconOnly={true}
	disabled={isDisabled}
	data-export-menu-trigger
	aria-haspopup="menu"
	aria-expanded={menuOpen}
	aria-label={m.dbe_export_data()}
	tooltip={store.exportRunning ? m.dbe_export_exporting() : m.dbe_export_data()}
	onclick={toggleMenu}
>
	<PhIcon
		name={store.exportRunning ? 'arrows-clockwise' : 'download-simple'}
		size={14}
		class={store.exportRunning ? 'animate-spin text-acc' : ''}
	/>
</Button>

<PopoverMenu
	bind:open={menuOpen}
	position={menuPos}
	widthClass="w-48"
	role="menu"
	ariaLabel={m.dbe_export_options_aria()}
	triggerAttr="data-export-menu-trigger"
>
	<div class="px-2 pb-1 pt-0.5 text-[11px] font-medium text-ink-muted">
		{m.dbe_export_format_heading()}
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
			onclick={() => handleExportTrigger(opt.value, triggerBtn)}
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
		<span class="flex-1 truncate">{m.dbe_export_settings()}</span>
	</button>
</PopoverMenu>
