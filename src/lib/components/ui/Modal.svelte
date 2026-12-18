<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';
	import { DIALOG_IN, DIALOG_OUT, PALETTE_IN, PALETTE_OUT, easeCriticallyDamped, subtleShift } from './transitions';

	type ModalSize = 'xs' | 'sm' | 'md' | 'lg' | 'full';

	interface Props {
		open: boolean;
		onClose?: () => void;
		title?: string;
		subtitle?: string;
		size?: ModalSize;
		align?: 'center' | 'top';
		transitionPreset?: 'dialog' | 'palette';
		closeOnBackdrop?: boolean;
		closeOnEscape?: boolean;
		showClose?: boolean;
		ariaLabel?: string;
		header?: Snippet;
		footer?: Snippet;
		children?: Snippet;
		class?: string;
	}

	let {
		open,
		onClose,
		title,
		subtitle,
		size = 'md',
		align = 'center',
		transitionPreset = 'dialog',
		closeOnBackdrop = true,
		closeOnEscape = true,
		showClose = true,
		ariaLabel,
		header,
		footer,
		children,
		class: extraClass = ''
	}: Props = $props();

	let sizeClass = $derived.by(() => {
		if (size === 'xs') return 'w-full max-w-[420px]';
		if (size === 'sm') return 'w-full max-w-modal-sm max-h-modal-lg';
		if (size === 'md') return 'w-full max-w-flow max-h-modal-lg';
		if (size === 'lg') return 'h-modal-lg max-h-modal-lg w-modal-lg max-w-full';
		return 'h-modal-full max-h-modal-full w-full max-w-modal-full';
	});

	function handleKeydown(e: KeyboardEvent) {
		if (open && closeOnEscape && e.key === 'Escape' && !e.defaultPrevented) {
			e.stopPropagation();
			onClose?.();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		in:fade={{ duration: transitionPreset === 'palette' ? 100 : 130, easing: easeCriticallyDamped }}
		out:fade={{ duration: transitionPreset === 'palette' ? 80 : 100, easing: easeCriticallyDamped }}
		class="fixed inset-0 z-40 bg-scrim {align === 'top'
			? 'flex items-start justify-center px-3 pb-6 pt-[10vh]'
			: 'grid place-items-center p-3'}"
		role="presentation"
		onclick={(e) => {
			if (closeOnBackdrop && e.target === e.currentTarget) {
				onClose?.();
			}
		}}
	>
		<div
			in:subtleShift={transitionPreset === 'palette' ? PALETTE_IN : DIALOG_IN}
			out:subtleShift={transitionPreset === 'palette' ? PALETTE_OUT : DIALOG_OUT}
			class="flex flex-col overflow-hidden rounded-[14px] {align === 'top'
				? 'max-h-[82vh]'
				: ''} {transitionPreset === 'palette'
				? 'overlay-bloom-cool origin-top'
				: 'border border-line-overlay bg-elevated shadow-pop origin-center'} {sizeClass} {extraClass}"
			role="dialog"
			aria-modal="true"
			aria-label={ariaLabel || title || 'Dialog'}
			tabindex="-1"
		>
			{#if header}
				{@render header()}
			{:else if title || showClose}
				<div class="flex flex-none items-center justify-between gap-2 border-b border-line px-5 py-3">
					<div class="min-w-0">
						{#if title}
							<h2 class="truncate text-balance text-[14.5px] font-medium tracking-[-0.01em] text-ink-strong">{title}</h2>
						{/if}
						{#if subtitle}
							<div class="mt-0.5 truncate text-pretty text-[12px] text-ink-muted">{subtitle}</div>
						{/if}
					</div>
					{#if showClose && onClose}
						<Button
							variant="ghost"
							iconOnly
							aria-label="Close"
							tooltip="Close"
							onclick={onClose}
						>
							<PhIcon name="x" size={16} />
						</Button>
					{/if}
				</div>
			{/if}

			{@render children?.()}

			{#if footer}
				<div class="flex flex-none items-center justify-end gap-2 border-t border-line px-5 py-3">
					{@render footer()}
				</div>
			{/if}
		</div>
	</div>
{/if}
