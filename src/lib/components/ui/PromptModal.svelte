<script lang="ts">
	import { tick } from 'svelte';
	import Button from './Button.svelte';
	import Field from './Field.svelte';
	import Input from './Input.svelte';
	import Modal from './Modal.svelte';

	interface Props {
		open: boolean;
		title: string;
		label?: string;
		value?: string;
		placeholder?: string;
		description?: string;
		confirmLabel?: string;
		cancelLabel?: string;
		onConfirm?: (val: string) => void;
		onCancel?: () => void;
	}

	let {
		open,
		title,
		label = 'Name',
		value = $bindable(''),
		placeholder = '',
		description,
		confirmLabel = 'Save',
		cancelLabel = 'Cancel',
		onConfirm,
		onCancel
	}: Props = $props();

	let inputEl = $state<HTMLInputElement | null>(null);

	$effect(() => {
		if (open) {
			void tick().then(() => {
				inputEl?.focus();
				inputEl?.select();
			});
		}
	});

	function submit() {
		onConfirm?.(value.trim());
	}
</script>

<Modal {open} onClose={onCancel} {title} size="xs">
	<form
		class="p-5"
		onsubmit={(e) => {
			e.preventDefault();
			submit();
		}}
	>
		<Field {label}>
			<Input bind:el={inputEl} bind:value {placeholder} />
		</Field>

		{#if description}
			<p class="mt-1.5 text-pretty text-xs text-ink-muted">{description}</p>
		{/if}

		<div class="mt-4 flex justify-end gap-2">
			<Button onclick={onCancel}>{cancelLabel}</Button>
			<Button type="submit" variant="primary" disabled={!value.trim()}>
				{confirmLabel}
			</Button>
		</div>
	</form>
</Modal>
