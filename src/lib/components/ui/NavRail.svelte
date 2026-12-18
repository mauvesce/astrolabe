<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import LogoDark from '$lib/assets/logo_dark.png';
	import Logo from '$lib/assets/logo.png';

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
		if (typeof document === 'undefined') return true;
		return document.documentElement.dataset.theme !== 'light';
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

<div class="relative z-30 w-[38px] flex-none select-none {extraClass}">
	<nav
		aria-label={ariaLabel}
		class="flex h-full w-[38px] flex-col items-center bg-canvas py-1.5"
	>
		<!-- Brand Header -->
		<div
			class="mb-2 flex h-[38px] w-[38px] shrink-0 items-center justify-center"
			data-tip="Astrolabe"
			data-position="right"
		>
			<img src={isDark ? LogoDark : Logo} alt="Astrolabe" class="h-6 w-6 object-contain" />
		</div>

		<!-- Primary Mode Items -->
		<div class="flex flex-1 flex-col items-center gap-1.5 pt-1">
			{#each items as item (item.id)}
				{@const active = value === item.id}
				<button
					type="button"
					aria-current={active ? 'page' : undefined}
					aria-label={item.tooltip || item.label}
					data-tip={item.tooltip || item.label}
					data-position="right"
					class="relative flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] transition-[background-color,color,transform] duration-150 ease-ui active:scale-[0.96] {active
						? 'bg-primary text-primary-ink'
						: 'bg-transparent text-ink-subtle hover:bg-hover hover:text-ink-strong'}"
					onclick={() => onChange?.(item.id)}
				>
					<PhIcon name={item.icon} {active} size={20} />
					{#if item.badge !== undefined && item.badge !== '' && item.badge !== 0}
						<span
							class="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-acc px-1 font-mono text-[10px] font-medium leading-none tabular-nums text-acc-ink"
						>
							{item.badge}
						</span>
					{/if}
				</button>
			{/each}
		</div>

		<!-- Utility Footer Items -->
		{#if footerItems.length > 0 || footer}
			<div class="flex flex-col items-center gap-1.5 pt-2">
				{#each footerItems as item (item.id)}
					<button
						type="button"
						aria-label={item.tooltip || item.label}
						data-tip={item.tooltip || item.label}
						data-position="right"
						class="relative flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] transition-[background-color,color,transform] duration-150 ease-ui active:scale-[0.96] {item.active
							? 'bg-sel text-ink-strong'
							: 'bg-transparent text-ink-subtle hover:bg-hover hover:text-ink-strong'}"
						onclick={() => onFooterClick?.(item.id)}
					>
						<PhIcon name={item.icon} active={Boolean(item.active)} size={20} />
						{#if item.badge !== undefined && item.badge !== '' && item.badge !== 0}
							<span
								class="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-acc px-1 font-mono text-[10px] font-medium leading-none tabular-nums text-acc-ink"
							>
								{item.badge}
							</span>
						{/if}
					</button>
				{/each}
				{#if footer}
					{@render footer()}
				{/if}
			</div>
		{/if}
	</nav>
</div>
