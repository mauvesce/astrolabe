<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { DbExplorerStore } from '$lib/stores/db-explorer.svelte';
	import type { DbExplorerTab } from '$lib/types/db-explorer';
	import {
		BUILTIN_COPY_FORMATS,
		parseCustomCopyFormatFilename,
		toCustomCopyFormatId
	} from '$lib/utils/db-explorer-copy';
	import PhIcon from '../PhIcon.svelte';
	import { PopoverMenu } from '../ui';

	interface Props {
		explorer: DbExplorerStore;
		tab: DbExplorerTab;
		class?: string;
	}

	let { explorer, tab, class: extraClass = '' }: Props = $props();

	let scriptFileInput = $state<HTMLInputElement | null>(null);
	let menuOpen = $state<boolean>(false);

	let activeLabel = $derived.by(() => {
		const builtin = BUILTIN_COPY_FORMATS.find((f) => f.id === explorer.selectedCopyFormat);
		if (builtin) return builtin.label;
		const fn = parseCustomCopyFormatFilename(explorer.selectedCopyFormat);
		if (fn) {
			const custom = explorer.copyScripts.find((s) => s.filename === fn);
			if (custom) return custom.name;
		}
		return 'CSV';
	});

	async function handleScriptFileUpload(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input.files ? Array.from(input.files) : [];
		input.value = '';
		for (const file of files) {
			if (!file.name.toLowerCase().endsWith('.mjs')) {
				explorer.showToast(m.dbe_copy_must_be_mjs({ name: file.name }), 'error');
				continue;
			}
			const content = await file.text();
			await explorer.uploadCopyScript(file.name, content);
		}
	}
</script>

<div class="relative flex h-8 min-w-0 items-center px-1 text-xs {extraClass}">
	<input
		bind:this={scriptFileInput}
		type="file"
		accept=".mjs"
		multiple
		class="hidden"
		onchange={handleScriptFileUpload}
	/>

	<button
		type="button"
		data-extractor-trigger
		aria-haspopup="menu"
		aria-expanded={menuOpen}
		aria-label={m.dbe_copy_extractor_aria()}
		data-tip={m.dbe_copy_extractor_tip({ label: activeLabel })}
		class="flex h-7 max-w-[138px] items-center gap-1.5 rounded-r1 px-2 text-xs text-ink-muted transition-[background-color,color,transform] duration-100 ease-ui hover:bg-hover hover:text-ink-strong active:scale-[0.98] {menuOpen
			? 'bg-hover text-ink-strong'
			: ''}"
		onclick={() => (menuOpen = !menuOpen)}
	>
		<span class="min-w-0 flex-1 truncate font-medium">{activeLabel}</span>
		<svg
			width="8"
			height="6"
			viewBox="0 0 8 6"
			fill="currentColor"
			aria-hidden="true"
			class="shrink-0 opacity-65 transition-transform duration-150 ease-ui {menuOpen
				? 'rotate-180'
				: ''}"
		>
			<path d="M4 6L0 0h8L4 6z" />
		</svg>
	</button>

	<PopoverMenu
		bind:open={menuOpen}
		align="right"
		widthClass="w-52"
		triggerAttr="data-extractor-trigger"
		ariaLabel={m.dbe_copy_extractors_aria()}
	>
		<div class="px-2 pb-1 pt-0.5 text-[10.5px] font-medium uppercase tracking-wider text-ink-subtle">
			{m.dbe_copy_extractor_heading()}
		</div>

		{#each BUILTIN_COPY_FORMATS as opt (opt.id)}
			{@const isSelected = explorer.selectedCopyFormat === opt.id}
			<button
				type="button"
				class="flex w-full items-center justify-between gap-2 rounded-r1 px-2 py-1.5 text-left text-xs transition-colors duration-100 ease-ui hover:bg-hover {isSelected
					? 'text-acc'
					: 'text-ink'}"
				onclick={() => {
					explorer.setCopyFormat(opt.id);
					menuOpen = false;
				}}
			>
				<span class="truncate">{opt.label}</span>
				{#if isSelected}
					<PhIcon name="check" size={13} weight="bold" class="shrink-0 text-acc" />
				{/if}
			</button>
		{/each}

		{#if explorer.copyScripts.length > 0}
			<div class="my-1 h-px bg-line"></div>
			<div class="px-2 pb-1 pt-0.5 text-[10.5px] font-medium uppercase tracking-wider text-ink-subtle">
				{m.common_custom()}
			</div>
			{#each explorer.copyScripts as script (script.filename)}
				{@const customId = toCustomCopyFormatId(script.filename)}
				{@const isSelected = explorer.selectedCopyFormat === customId}
				<div
					class="group/ext flex items-center gap-1 rounded-r1 px-2 py-1 transition-colors duration-100 ease-ui hover:bg-hover"
				>
					<button
						type="button"
						class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs {isSelected
							? 'text-acc'
							: 'text-ink'}"
						onclick={() => {
							explorer.setCopyFormat(customId);
							menuOpen = false;
						}}
					>
						<span class="min-w-0 flex-1 truncate">{script.name}</span>
						<span class="shrink-0 font-mono text-[10px] text-ink-subtle">MJS</span>
						{#if isSelected}
							<PhIcon name="check" size={13} weight="bold" class="shrink-0 text-acc" />
						{/if}
					</button>
					<button
						type="button"
						class="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-subtle opacity-0 transition-[background-color,color,opacity] duration-100 ease-ui hover:bg-sheet-hover hover:text-danger group-hover/ext:opacity-100 focus-visible:opacity-100"
						aria-label={m.dbe_copy_remove_aria({ name: script.name })}
						data-tip={m.dbe_copy_remove_tip({ name: script.name })}
						onclick={(e) => {
							e.stopPropagation();
							void explorer.deleteCopyScript(script.filename);
						}}
					>
						<PhIcon name="trash" size={12} />
					</button>
				</div>
			{/each}
		{/if}

		<div class="my-1 h-px bg-line"></div>
		<button
			type="button"
			class="flex w-full items-center gap-2 rounded-r1 px-2 py-1.5 text-left text-xs text-ink-muted transition-colors duration-100 ease-ui hover:bg-hover hover:text-ink-strong"
			onclick={() => {
				menuOpen = false;
				scriptFileInput?.click();
			}}
		>
			<PhIcon name="upload-simple" size={14} />
			<span>{m.dbe_copy_upload()}</span>
		</button>
	</PopoverMenu>
</div>
