<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';
	import { DIALOG_IN, DIALOG_OUT, PALETTE_IN, PALETTE_OUT, easeOutStrong, subtleShift } from './transitions';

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
		dirty?: boolean;
		confirmDiscardTitle?: string;
		confirmDiscardMessage?: string;
		confirmDiscardLabel?: string;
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
		dirty = false,
		confirmDiscardTitle = 'Discard unsaved changes?',
		confirmDiscardMessage = 'You have unsaved changes that will be lost if you close this dialog.',
		confirmDiscardLabel = 'Discard',
		ariaLabel,
		header,
		footer,
		children,
		class: extraClass = ''
	}: Props = $props();

	let confirmingDiscard = $state(false);
	let pendingAfterClose: (() => void) | undefined = undefined;

	$effect(() => {
		if (!open || !dirty) {
			confirmingDiscard = false;
			pendingAfterClose = undefined;
		}
	});

	export function requestClose(afterClose?: () => void) {
		if (!onClose) return;
		if (dirty && !confirmingDiscard) {
			pendingAfterClose = afterClose;
			confirmingDiscard = true;
			return;
		}
		confirmingDiscard = false;
		pendingAfterClose = undefined;
		onClose();
		afterClose?.();
	}

	function cancelDiscard() {
		confirmingDiscard = false;
		pendingAfterClose = undefined;
	}

	function confirmDiscard() {
		const cb = pendingAfterClose;
		confirmingDiscard = false;
		pendingAfterClose = undefined;
		onClose?.();
		cb?.();
	}

	let sizeClass = $derived.by(() => {
		if (size === 'xs') return 'w-full max-w-[420px]';
		if (size === 'sm') return 'w-full max-w-modal-sm max-h-modal-lg';
		if (size === 'md') return 'w-full max-w-flow max-h-modal-lg';
		if (size === 'lg') return 'h-modal-lg max-h-modal-lg w-modal-lg max-w-full';
		return 'h-modal-full max-h-modal-full w-full max-w-modal-full';
	});

	function handleKeydown(e: KeyboardEvent) {
		if (!open || e.key !== 'Escape' || e.defaultPrevented) return;
		if (confirmingDiscard) {
			e.stopPropagation();
			e.preventDefault();
			cancelDiscard();
			return;
		}
		if (closeOnEscape) {
			e.stopPropagation();
			requestClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		in:fade|global={{ duration: transitionPreset === 'palette' ? 0 : 170, easing: easeOutStrong }}
		out:fade|global={{ duration: transitionPreset === 'palette' ? 0 : 125, easing: easeOutStrong }}
		onoutrostart={(e) => e.currentTarget.classList.add('pointer-events-none')}
		class="fixed inset-0 z-40 bg-scrim {align === 'top'
			? 'flex items-start justify-center px-3 pb-6 pt-[10vh]'
			: 'grid place-items-center p-3'}"
		role="presentation"
		onclick={(e) => {
			if (!confirmingDiscard && closeOnBackdrop && e.target === e.currentTarget) {
				requestClose();
			}
		}}
	>
		<div
			in:subtleShift|global={transitionPreset === 'palette' ? PALETTE_IN : DIALOG_IN}
			out:subtleShift|global={transitionPreset === 'palette' ? PALETTE_OUT : DIALOG_OUT}
			class="flex flex-col overflow-hidden rounded-lg {align === 'top'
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
							onclick={() => requestClose()}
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

	{#if confirmingDiscard}
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			in:fade|global={{ duration: 150, easing: easeOutStrong }}
			out:fade|global={{ duration: 110, easing: easeOutStrong }}
			onoutrostart={(e) => e.currentTarget.classList.add('pointer-events-none')}
			class="fixed inset-0 z-50 grid place-items-center bg-scrim p-3"
			role="presentation"
			onclick={(e) => {
				if (e.target === e.currentTarget) {
					cancelDiscard();
				}
			}}
		>
			<div
				in:subtleShift|global={DIALOG_IN}
				out:subtleShift|global={DIALOG_OUT}
				class="flex w-full max-w-[400px] flex-col overflow-hidden rounded-lg border border-line-overlay bg-elevated shadow-pop origin-center"
				role="alertdialog"
				aria-modal="true"
				aria-label={confirmDiscardTitle}
				tabindex="-1"
			>
				<div class="flex flex-none items-center justify-between gap-2 border-b border-line px-5 py-3">
					<h2 class="truncate text-balance text-[14.5px] font-medium tracking-[-0.01em] text-ink-strong">
						{confirmDiscardTitle}
					</h2>
					<Button
						variant="ghost"
						iconOnly
						aria-label="Keep editing"
						tooltip="Keep editing"
						onclick={cancelDiscard}
					>
						<PhIcon name="x" size={16} />
					</Button>
				</div>
				<div class="flex items-start gap-2.5 p-5">
					<div class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-r1 bg-field text-danger">
						<PhIcon name="warning-circle" size={16} />
					</div>
					<p class="min-w-0 flex-1 text-pretty text-sm text-ink">{confirmDiscardMessage}</p>
				</div>
				<div class="flex flex-none items-center justify-end gap-2 border-t border-line px-5 py-3">
					<Button onclick={cancelDiscard}>Keep editing</Button>
					<Button danger onclick={confirmDiscard}>{confirmDiscardLabel}</Button>
				</div>
			</div>
		</div>
	{/if}
{/if}
