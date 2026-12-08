<script lang="ts">
	import type { Snippet } from 'svelte';
	import PhIcon from '../PhIcon.svelte';
	import Button from './Button.svelte';
	import Modal from './Modal.svelte';

	interface Props {
		open: boolean;
		title: string;
		message: string;
		detail?: string;
		codeSnippet?: string;
		confirmLabel?: string;
		cancelLabel?: string;
		danger?: boolean;
		loading?: boolean;
		onConfirm?: () => void;
		onCancel?: () => void;
		extra?: Snippet;
	}

	let {
		open,
		title,
		message,
		detail,
		codeSnippet,
		confirmLabel = 'Confirm',
		cancelLabel = 'Cancel',
		danger = false,
		loading = false,
		onConfirm,
		onCancel,
		extra
	}: Props = $props();
</script>

<Modal {open} onClose={onCancel} {title} size="xs">
	<div class="space-y-3 p-5">
		<div class="flex items-start gap-2.5">
			<div
				class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-r1 {danger
					? 'bg-field text-danger'
					: 'bg-field text-acc'}"
			>
				<PhIcon name={danger ? 'warning-circle' : 'question'} size={16} />
			</div>
			<div class="min-w-0 flex-1 space-y-1">
				<p class="text-pretty text-sm text-ink">{message}</p>
				{#if detail}
					<p class="text-pretty text-xs text-ink-muted">{detail}</p>
				{/if}
			</div>
		</div>

		{#if codeSnippet}
			<pre
				class="max-h-36 overflow-auto rounded-r1 bg-field px-2.5 py-2 font-mono text-xs leading-relaxed text-ink"
			>{codeSnippet}</pre>
		{/if}

		{#if extra}
			{@render extra()}
		{/if}
	</div>

	{#snippet footer()}
		<Button disabled={loading} onclick={onCancel}>{cancelLabel}</Button>
		<Button
			variant={danger ? 'default' : 'primary'}
			{danger}
			disabled={loading}
			class={danger ? '!bg-danger !text-white hover:opacity-90' : ''}
			onclick={onConfirm}
		>
			{loading ? 'Working…' : confirmLabel}
		</Button>
	{/snippet}
</Modal>
