<script lang="ts">
	import { tick } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import SearchInput from './SearchInput.svelte';
	import { MENU_IN, MENU_OUT, subtleShift } from './transitions';

	export interface SelectOption {
		value: string | number;
		label: string;
		icon?: string;
		mono?: boolean;
		disabled?: boolean;
		meta?: string;
		keywords?: string;
	}

	type SelectVariant = 'default' | 'elevated' | 'sheet' | 'ref' | 'ghost';
	type SelectSize = 'sm' | 'md' | 'lg';

	interface Props {
		options: SelectOption[];
		value?: string | number;
		variant?: SelectVariant;
		size?: SelectSize;
		mono?: boolean;
		iconOnly?: boolean;
		searchable?: boolean;
		searchPlaceholder?: string;
		emptyText?: string;
		placeholder?: string;
		triggerLabel?: string;
		disabled?: boolean;
		tooltip?: string;
		ariaLabel?: string;
		id?: string;
		resetOnSelect?: boolean;
		wrapperClass?: string;
		class?: string;
		menuClass?: string;
		onChange?: (value: string) => void;
		[key: string]: unknown;
	}

	let {
		options,
		value = $bindable(),
		variant = 'default',
		size = 'md',
		mono = false,
		iconOnly = false,
		searchable = false,
		searchPlaceholder = 'Search…',
		emptyText = 'No matches found.',
		placeholder = 'Select…',
		triggerLabel,
		disabled = false,
		tooltip,
		ariaLabel,
		id,
		resetOnSelect = false,
		wrapperClass = '',
		class: extraClass = '',
		menuClass = '',
		onChange,
		...rest
	}: Props = $props();

	let open = $state<boolean>(false);
	let searchQuery = $state<string>('');
	let highlightedIndex = $state<number>(-1);
	let triggerEl = $state<HTMLButtonElement | null>(null);
	let menuEl = $state<HTMLDivElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);
	let searchInputEl = $state<HTMLInputElement | null>(null);

	let menuStyle = $state<{
		left: number;
		top?: number;
		bottom?: number;
		minWidth: number;
		maxWidth: number;
		maxListHeight: number;
	}>({
		left: 0,
		top: 0,
		minWidth: 160,
		maxWidth: 380,
		maxListHeight: 240
	});

	let resolvedAriaLabel = $derived(
		ariaLabel ?? (rest['aria-label'] as string | undefined) ?? undefined
	);

	let strValue = $derived(value === undefined || value === null ? '' : String(value));

	let selectedOption = $derived(options.find((o) => String(o.value) === strValue));

	let displayLabel = $derived.by(() => {
		if (triggerLabel !== undefined) return triggerLabel;
		if (resetOnSelect) return placeholder;
		if (selectedOption) return selectedOption.label;
		if (strValue !== '') return strValue;
		return placeholder;
	});

	let isMutedPlaceholder = $derived(
		triggerLabel === undefined &&
			variant !== 'ref' &&
			!resetOnSelect &&
			(!selectedOption || strValue === '')
	);

	let filteredOptions = $derived.by(() => {
		const q = searchable ? searchQuery.trim().toLowerCase() : '';
		if (!q) return options;
		return options.filter((opt) => {
			if (opt.label.toLowerCase().includes(q)) return true;
			if (String(opt.value).toLowerCase().includes(q)) return true;
			if (opt.meta && opt.meta.toLowerCase().includes(q)) return true;
			if (opt.keywords && opt.keywords.toLowerCase().includes(q)) return true;
			return false;
		});
	});

	let sizeClass = $derived.by(() => {
		if (variant === 'elevated' || variant === 'ref') return '';
		if (variant === 'ghost') {
			return size === 'sm' ? 'h-8 px-2 text-[12.5px]' : 'h-9 px-2.5 text-[13px]';
		}
		if (size === 'sm') return '!h-8 !rounded-[8px] !pl-2.5 !pr-2 text-[12.5px]';
		if (size === 'lg') return '!h-10 !rounded-[9px] !pl-3 !pr-2.5 text-[13.5px]';
		return '!h-9 !rounded-[9px] text-[13px]';
	});

	let variantClass = $derived.by(() => {
		if (variant === 'elevated') {
			return 'inline-flex h-9 min-w-api-select items-center justify-between gap-2 rounded-[9px] border border-line-subtle bg-recessed pl-3 pr-2.5 text-left text-[13px] font-medium text-ink-strong transition-[background-color,border-color,transform] duration-150 ease-ui hover:border-line-interactive hover:bg-field-hover active:enabled:scale-[0.98] disabled:pointer-events-none disabled:opacity-45';
		}
		if (variant === 'ghost') {
			return 'inline-flex items-center justify-between gap-1.5 rounded-[8px] border border-transparent bg-transparent text-left text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover hover:text-ink-strong active:enabled:scale-[0.98] disabled:pointer-events-none disabled:opacity-45';
		}
		if (variant === 'sheet') {
			return 'bench-select';
		}
		if (variant === 'ref') {
			return 'bench-select w-ref-select flex-none justify-center !px-0 text-center';
		}
		return 'bench-select';
	});

	let mergedClass = $derived(
		[variantClass, sizeClass, mono ? 'font-mono' : '', extraClass].filter(Boolean).join(' ')
	);

	function updatePosition() {
		if (!triggerEl) return;
		const rect = triggerEl.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const margin = 8;

		const baseMin = variant === 'ref' ? 200 : iconOnly ? 120 : searchable ? 220 : 136;
		const minWidth = Math.min(Math.max(Math.round(rect.width), baseMin), vw - margin * 2);
		const maxWidth = Math.min(Math.max(minWidth + 80, 380), vw - margin * 2);

		let left = rect.left;
		if (left + minWidth > vw - margin) {
			left = rect.right - minWidth;
		}
		left = Math.max(margin, Math.min(left, vw - minWidth - margin));

		const spaceBelow = vh - rect.bottom - 10;
		const spaceAbove = rect.top - 10;
		const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow;
		const searchChrome = searchable ? 44 : 8;
		const availHeight = Math.max(120, Math.min(320, openUpward ? spaceAbove : spaceBelow));

		menuStyle = {
			left,
			...(openUpward
				? { bottom: Math.max(margin, vh - rect.top + 4) }
				: { top: Math.max(margin, rect.bottom + 4) }),
			minWidth,
			maxWidth,
			maxListHeight: Math.max(84, availHeight - searchChrome)
		};
	}

	async function openMenu() {
		if (disabled || open) return;
		searchQuery = '';
		const activeIdx = options.findIndex((o) => !o.disabled && String(o.value) === strValue);
		highlightedIndex =
			activeIdx >= 0 ? activeIdx : options.findIndex((o) => !o.disabled);
		updatePosition();
		open = true;
		await tick();
		updatePosition();
		if (searchable) {
			searchInputEl?.focus();
		} else {
			listEl?.focus();
		}
		scrollHighlightedIntoView();
	}

	function closeMenu(restoreFocus = false) {
		if (!open) return;
		open = false;
		searchQuery = '';
		if (restoreFocus) {
			triggerEl?.focus();
		}
	}

	function selectOption(opt: SelectOption) {
		if (opt.disabled) return;
		const nextRaw = opt.value;
		if (!resetOnSelect) {
			value = nextRaw;
		}
		onChange?.(String(nextRaw));
		closeMenu(true);
	}

	function moveHighlight(delta: 1 | -1) {
		if (filteredOptions.length === 0) return;
		let idx = highlightedIndex;
		for (let step = 0; step < filteredOptions.length; step++) {
			idx =
				idx < 0
					? delta === 1
						? 0
						: filteredOptions.length - 1
					: (idx + delta + filteredOptions.length) % filteredOptions.length;
			if (!filteredOptions[idx].disabled) {
				highlightedIndex = idx;
				scrollHighlightedIntoView();
				return;
			}
		}
	}

	function scrollHighlightedIntoView() {
		if (!listEl || highlightedIndex < 0) return;
		const row = listEl.querySelector<HTMLElement>(`[data-opt-idx="${highlightedIndex}"]`);
		row?.scrollIntoView({ block: 'nearest' });
	}

	function handleTriggerKeydown(e: KeyboardEvent) {
		if (disabled) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			if (!open) {
				void openMenu();
			} else if (e.key === 'Enter' && highlightedIndex >= 0 && filteredOptions[highlightedIndex]) {
				selectOption(filteredOptions[highlightedIndex]);
			}
		}
	}

	function handleMenuKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			moveHighlight(1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			moveHighlight(-1);
		} else if (e.key === 'Enter') {
			const candidate =
				highlightedIndex >= 0
					? filteredOptions[highlightedIndex]
					: filteredOptions.find((o) => !o.disabled);
			if (candidate && !candidate.disabled) {
				e.preventDefault();
				selectOption(candidate);
			}
		} else if (e.key === 'Tab') {
			closeMenu(false);
		}
	}

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	$effect(() => {
		if (!open) return;
		const q = searchQuery;
		void q;
		const validCurrent =
			highlightedIndex >= 0 &&
			highlightedIndex < filteredOptions.length &&
			!filteredOptions[highlightedIndex]?.disabled;
		if (!validCurrent) {
			highlightedIndex = filteredOptions.findIndex((o) => !o.disabled);
		}
	});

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
				e.stopImmediatePropagation();
				closeMenu(true);
			}
		};

		const handleViewportChange = (e: Event) => {
			if (e.type === 'scroll' && e.target instanceof Node && menuEl?.contains(e.target)) {
				return;
			}
			updatePosition();
		};

		window.addEventListener('pointerdown', handlePointerDown, true);
		window.addEventListener('keydown', handleKeyDownCapture, true);
		window.addEventListener('resize', handleViewportChange);
		window.addEventListener('scroll', handleViewportChange, true);

		return () => {
			window.removeEventListener('pointerdown', handlePointerDown, true);
			window.removeEventListener('keydown', handleKeyDownCapture, true);
			window.removeEventListener('resize', handleViewportChange);
			window.removeEventListener('scroll', handleViewportChange, true);
		};
	});

	let restAttrs = $derived.by(() => {
		const copy = { ...rest };
		delete copy['aria-label'];
		delete copy.onchange;
		delete copy.onChange;
		return copy;
	});
</script>

<button
	bind:this={triggerEl}
	{id}
	type="button"
	role="combobox"
	aria-haspopup="listbox"
	aria-expanded={open}
	aria-label={resolvedAriaLabel}
	{disabled}
	data-tip={tooltip}
	class="{mergedClass} {wrapperClass}"
	onclick={() => {
		if (open) {
			closeMenu(false);
		} else {
			void openMenu();
		}
	}}
	onkeydown={handleTriggerKeydown}
	{...restAttrs}
>
	{#if iconOnly}
		<span class="flex items-center justify-center">
			<PhIcon name={selectedOption?.icon || 'minus'} size={size === 'sm' ? 14 : 15} />
		</span>
	{:else}
		{#if selectedOption?.icon && variant !== 'ref'}
			<PhIcon name={selectedOption.icon} size={size === 'sm' ? 13 : 14} class="shrink-0 text-ink-muted" />
		{/if}
		<span
			class="min-w-0 truncate {variant === 'ref' ? 'flex-1 text-center' : 'flex-1'} {isMutedPlaceholder
				? 'text-ink-muted'
				: ''}"
		>
			{displayLabel}
		</span>
	{/if}
	{#if variant !== 'ref' && !iconOnly}
		<svg
			width="8"
			height="6"
			viewBox="0 0 8 6"
			fill="currentColor"
			aria-hidden="true"
			class="shrink-0 text-ink-subtle transition-transform duration-150 ease-ui {open ? 'rotate-180' : ''}"
		>
			<path d="M4 5.5L0.5 1h7L4 5.5z" />
		</svg>
	{/if}
</button>

{#if open}
	<div
		use:portal
		bind:this={menuEl}
		in:subtleShift={MENU_IN}
		out:subtleShift={MENU_OUT}
		class="overlay-bloom-cool fixed z-50 flex flex-col overflow-hidden rounded-[12px] {menuClass}"
		style:transform-origin={menuStyle.bottom !== undefined ? 'bottom left' : 'top left'}
		style:left="{menuStyle.left}px"
		style:top={menuStyle.top !== undefined ? `${menuStyle.top}px` : undefined}
		style:bottom={menuStyle.bottom !== undefined ? `${menuStyle.bottom}px` : undefined}
		style:min-width="{menuStyle.minWidth}px"
		style:max-width="{menuStyle.maxWidth}px"
	>
		{#if searchable}
			<div class="shrink-0 border-b border-line p-1.5">
				<SearchInput
					bind:value={searchQuery}
					bind:inputEl={searchInputEl}
					size="sm"
					placeholder={searchPlaceholder}
					ariaLabel={searchPlaceholder}
					onkeydown={handleMenuKeydown}
				/>
			</div>
		{/if}

		<div
			bind:this={listEl}
			role="listbox"
			aria-label={resolvedAriaLabel || placeholder}
			tabindex={searchable ? undefined : -1}
			class="min-h-0 flex-1 overflow-y-auto p-1.5 focus:outline-none"
			style:max-height="{menuStyle.maxListHeight}px"
			onkeydown={!searchable ? handleMenuKeydown : undefined}
		>
			{#if filteredOptions.length === 0}
				<div class="px-2.5 py-2 text-center text-xs text-ink-subtle">
					{emptyText}
				</div>
			{:else}
				{#each filteredOptions as opt, idx (`${String(opt.value)}-${idx}`)}
					{@const isSelected = !resetOnSelect && String(opt.value) === strValue}
					{@const isHighlighted = idx === highlightedIndex}
					<button
						type="button"
						role="option"
						data-opt-idx={idx}
						aria-selected={isSelected}
						disabled={opt.disabled}
						class="flex min-h-[34px] w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1 text-left text-[13px] transition-colors duration-100 ease-ui {isSelected
							? 'bg-sel font-medium text-ink-strong'
							: isHighlighted
								? 'bg-hover text-ink-strong'
								: 'text-ink hover:bg-hover'} {opt.disabled
							? 'pointer-events-none opacity-45'
							: ''}"
						onmouseenter={() => {
							if (!opt.disabled) highlightedIndex = idx;
						}}
						onclick={() => selectOption(opt)}
					>
						{#if opt.icon}
							<PhIcon name={opt.icon} size={15} class="shrink-0 text-ink-muted" />
						{/if}
						<span class="min-w-0 flex-1 truncate {mono || opt.mono ? 'font-mono' : ''}">
							{opt.label}
						</span>
						{#if opt.meta}
							<span class="shrink-0 font-mono text-[11px] tabular-nums text-ink-subtle">{opt.meta}</span>
						{/if}
						{#if isSelected}
							<PhIcon name="check" size={15} class="shrink-0 text-acc" />
						{/if}
					</button>
				{/each}
			{/if}
		</div>
	</div>
{/if}
