<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import LogoDark from "$lib/assets/logo_dark.png"
	import Logo from "$lib/assets/logo.png"

	export interface NavRailItem {
		id: string;
		label: string;
		icon: string;
		badge?: number | string;
		active?: boolean;
		tooltip?: string;
	}

	interface Props {
		items: NavRailItem[];
		value: string;
		ariaLabel?: string;
		onChange?: (id: string) => void;
		footerItems?: NavRailItem[];
		onFooterClick?: (id: string) => void;
		footer?: Snippet;
		class?: string;
	}

	let {
		items,
		value,
		ariaLabel = 'Primary navigation',
		onChange,
		footerItems = [],
		onFooterClick,
		footer,
		class: extraClass = ''
	}: Props = $props();

	function detectDarkTheme(): boolean {
		if (typeof document === 'undefined') return false;
		return document.documentElement.dataset.theme === 'dark';
	}

	let isDark = $state(detectDarkTheme());

	$effect(() => {
		isDark = detectDarkTheme();
		if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
		const observer = new MutationObserver(() => {
			isDark = detectDarkTheme();
		});
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme']
		});
		return () => observer.disconnect();
	});
</script>

<div class="relative z-30 w-12 flex-none select-none {extraClass}">
	<nav
		aria-label={ariaLabel}
		class="group/rail absolute inset-y-0 left-0 flex w-12 flex-col overflow-hidden bg-sheet py-2 shadow-inset-right transition-[width,box-shadow] duration-150 ease-ui hover:w-44 hover:shadow-pop"
	>
		<div class="mb-2 flex items-center px-1.5">
			<div class="flex h-9 w-full items-center gap-2 overflow-hidden px-1.5">
				<span class="flex w-6 shrink-0 items-center justify-center">
					<img src={isDark ? LogoDark : Logo} alt="Astrolabe" class="h-6 w-6 object-contain" />
				</span>
				<span
					class="whitespace-nowrap text-sm font-semibold tracking-tight opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100 {isDark
						? 'text-[#cfa0c7]'
						: 'text-[#8a5a7f]'}"
				>
					Astrolabe
				</span>
			</div>
		</div>

		<div class="flex flex-1 flex-col gap-1 px-1.5 shadow-inset-top pt-2">
			{#each items as item (item.id)}
				{@const active = value === item.id}
				<button
					type="button"
					aria-current={active ? 'page' : undefined}
					aria-label={item.label}
					class="relative flex h-9 w-full items-center gap-2.5 overflow-hidden rounded-r2 px-2 text-left text-xs font-medium transition-[background-color,color,transform] duration-150 ease-ui active:scale-[0.96] {active
						? 'bg-acc-soft text-acc font-semibold'
						: 'text-ink-muted hover:bg-hover hover:text-ink'}"
					onclick={() => onChange?.(item.id)}
				>
					<span class="relative flex w-5 shrink-0 items-center justify-center">
						<PhIcon name={item.icon} {active} size={18} />
						{#if item.badge !== undefined && item.badge !== '' && item.badge !== 0}
							<span
								class="pointer-events-none absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-acc px-1 font-mono text-method font-semibold tabular-nums text-acc-ink"
							>
								{item.badge}
							</span>
						{/if}
					</span>
					<span
						class="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100"
					>
						{item.label}
					</span>
				</button>
			{/each}
		</div>

		{#if footerItems.length > 0 || footer}
			<div class="flex flex-col gap-1 px-1.5 pt-2 shadow-inset-top">
				{#each footerItems as item (item.id)}
					<button
						type="button"
						aria-label={item.tooltip || item.label}
						class="relative flex h-9 w-full items-center gap-2.5 overflow-hidden rounded-r2 px-2 text-left text-xs font-medium transition-[background-color,color,transform] duration-150 ease-ui active:scale-[0.96] {item.active
							? 'bg-acc-soft text-acc font-semibold'
							: 'text-ink-muted hover:bg-hover hover:text-ink'}"
						onclick={() => onFooterClick?.(item.id)}
					>
						<span class="relative flex w-5 shrink-0 items-center justify-center">
							<PhIcon name={item.icon} active={Boolean(item.active)} size={18} />
							{#if item.badge !== undefined && item.badge !== '' && item.badge !== 0}
								<span
									class="pointer-events-none absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-acc px-1 font-mono text-method font-semibold tabular-nums text-acc-ink"
								>
									{item.badge}
								</span>
							{/if}
						</span>
						<span
							class="flex min-w-0 flex-1 items-center justify-between gap-2 whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100"
						>
							<span class="truncate">{item.label}</span>
							{#if item.badge !== undefined && item.badge !== '' && item.badge !== 0}
								<span class="font-mono text-method tabular-nums text-acc">
									{item.badge}
								</span>
							{/if}
						</span>
					</button>
				{/each}
				{#if footer}
					{@render footer()}
				{/if}
			</div>
		{/if}
	</nav>
</div>
