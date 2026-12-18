<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';
	import Modal from './Modal.svelte';

	interface Props {
		open?: boolean;
		title: string;
		icon?: string;
		toggleViewLabel?: [string, string];
		popoutOpen?: boolean;
		popoutTitle?: string;
		popoutSubtitle?: string;
		canPopout?: boolean;
		heightClass?: string;
		class?: string;
		headerMeta?: Snippet;
		headerActions?: Snippet;
		children?: Snippet;
	}

	let {
		open = $bindable(false),
		title,
		icon,
		toggleViewLabel,
		popoutOpen = $bindable(false),
		popoutTitle,
		popoutSubtitle,
		canPopout = false,
		heightClass = 'h-56 min-h-48',
		class: extraClass = '',
		headerMeta,
		headerActions,
		children
	}: Props = $props();
</script>

<div class="flex flex-none flex-col overflow-hidden border-t border-line bg-recessed {extraClass}">
	<div
		class="flex h-10 items-center justify-between gap-2 bg-recessed px-3 {open
			? 'border-b border-line'
			: ''}"
	>
		<Button
			variant="ghost"
			size="sm"
			class="gap-2 !px-2"
			aria-expanded={open}
			onclick={() => (open = !open)}
		>
			<PhIcon
				name="caret-up"
				size={13}
				class="transition-transform duration-150 ease-ui {open ? 'rotate-180' : ''}"
			/>
			{#if icon}
				<PhIcon name={icon} size={14} class="text-ink-muted" />
			{/if}
			<span class="font-medium text-ink">{title}</span>
			{#if headerMeta}
				{@render headerMeta()}
			{/if}
		</Button>

		<div class="flex shrink-0 items-center gap-1.5">
			{#if toggleViewLabel}
				<Button variant="ghost" size="sm" class="!px-2" onclick={() => (open = !open)}>
					<PhIcon name="eye" activeName="eye-slash" active={open} size={13} />
					<span>{open ? toggleViewLabel[1] : toggleViewLabel[0]}</span>
				</Button>
			{/if}
			{#if headerActions}
				{@render headerActions()}
			{/if}
			{#if canPopout}
				<Button
					variant="ghost"
					size="sm"
					iconOnly
					aria-label="Pop out {title}"
					tooltip="Pop out {title.toLowerCase()}"
					onclick={() => (popoutOpen = true)}
				>
					<PhIcon name="arrows-out" size={14} />
				</Button>
			{/if}
		</div>
	</div>

	<div class="drawer-collapse" data-open={open ? '' : undefined} inert={!open}>
		<div class="min-h-0 overflow-hidden">
			<div
				class="drawer-body flex flex-col overflow-hidden {heightClass}"
				data-open={open ? '' : undefined}
			>
				{@render children?.()}
			</div>
		</div>
	</div>
</div>

{#if canPopout && popoutOpen}
	<Modal open={popoutOpen} onClose={() => (popoutOpen = false)} size="full" ariaLabel={popoutTitle || title}>
		{#snippet header()}
			<div class="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
				<div class="flex items-center gap-2 text-[13px] font-medium text-ink-strong">
					{#if icon}
						<PhIcon name={icon} size={15} class="text-ink-muted" />
					{/if}
					<span>{popoutTitle || title}</span>
					{#if popoutSubtitle}
						<span class="font-mono font-normal text-ink-muted">· {popoutSubtitle}</span>
					{/if}
				</div>
				<Button
					variant="ghost"
					iconOnly
					aria-label="Close pop-out {title}"
					tooltip="Close full-size {title.toLowerCase()}"
					onclick={() => (popoutOpen = false)}
				>
					<PhIcon name="arrows-in" />
				</Button>
			</div>
		{/snippet}

		<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
			{@render children?.()}
		</div>
	</Modal>
{/if}

<style>
	.drawer-collapse {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows 180ms cubic-bezier(0.2, 0, 0, 1);
	}

	.drawer-collapse[data-open] {
		grid-template-rows: 1fr;
	}

	.drawer-body {
		opacity: 0;
		transform: translateY(4px);
		transition:
			opacity 100ms cubic-bezier(0.2, 0, 0, 1),
			transform 140ms cubic-bezier(0.2, 0, 0, 1);
	}

	.drawer-body[data-open] {
		opacity: 1;
		transform: translateY(0);
		transition:
			opacity 160ms cubic-bezier(0.2, 0, 0, 1) 20ms,
			transform 180ms cubic-bezier(0.2, 0, 0, 1);
	}

	@media (prefers-reduced-motion: reduce) {
		.drawer-collapse,
		.drawer-body,
		.drawer-body[data-open] {
			transition-duration: 0ms;
			transition-delay: 0ms;
			transform: none;
		}
	}
</style>
