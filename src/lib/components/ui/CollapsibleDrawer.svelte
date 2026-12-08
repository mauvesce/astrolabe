<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';
	import Modal from './Modal.svelte';
	import { subtleShift } from './transitions';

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
		heightClass = 'h-2/5 min-h-48',
		class: extraClass = '',
		headerMeta,
		headerActions,
		children
	}: Props = $props();
</script>

<div class="flex flex-none flex-col overflow-hidden shadow-inset-top {open ? heightClass : ''} {extraClass}">
	<div class="flex items-center justify-between gap-2 bg-sheet px-3 py-1.5 shadow-inset-line">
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

	{#if open}
		<div
			in:subtleShift={{ duration: 160, y: 6 }}
			out:subtleShift={{ duration: 110, y: 6 }}
			class="flex min-h-0 flex-1 flex-col overflow-hidden"
		>
			{@render children?.()}
		</div>
	{/if}
</div>

{#if canPopout && popoutOpen}
	<Modal open={popoutOpen} onClose={() => (popoutOpen = false)} size="full" ariaLabel={popoutTitle || title}>
		{#snippet header()}
			<div class="flex items-center justify-between gap-2 px-4 py-2.5 shadow-inset-line">
				<div class="flex items-center gap-2 text-xs font-semibold text-ink">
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
		<div class="min-h-0 flex-1 overflow-auto">
			{@render children?.()}
		</div>
	</Modal>
{/if}
