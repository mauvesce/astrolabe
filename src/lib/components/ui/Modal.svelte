<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';

	type ModalSize = 'xs' | 'sm' | 'md' | 'lg' | 'full';

	interface Props {
		open: boolean;
		onClose?: () => void;
		title?: string;
		subtitle?: string;
		size?: ModalSize;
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
		if (open && closeOnEscape && e.key === 'Escape') {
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
		class="scrim-enter fixed inset-0 z-40 grid place-items-center bg-scrim p-3"
		role="presentation"
		onclick={(e) => {
			if (closeOnBackdrop && e.target === e.currentTarget) {
				onClose?.();
			}
		}}
	>
		<div
			class="dlg-enter flex flex-col overflow-hidden rounded-r4 bg-sheet shadow-pop {sizeClass} {extraClass}"
			role="dialog"
			aria-modal="true"
			aria-label={ariaLabel || title || 'Dialog'}
			tabindex="-1"
		>
			{#if header}
				{@render header()}
			{:else if title || showClose}
				<div class="flex flex-none items-center justify-between gap-2 px-5 py-3.5 shadow-inset-line">
					<div class="min-w-0">
						{#if title}
							<h2 class="truncate text-base font-semibold tracking-tight">{title}</h2>
						{/if}
						{#if subtitle}
							<div class="mt-0.5 truncate text-xs text-ink-muted">{subtitle}</div>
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
							<PhIcon name="x" />
						</Button>
					{/if}
				</div>
			{/if}

			{@render children?.()}

			{#if footer}
				<div class="flex flex-none items-center justify-end gap-2 px-5 py-3 shadow-inset-top">
					{@render footer()}
				</div>
			{/if}
		</div>
	</div>
{/if}
