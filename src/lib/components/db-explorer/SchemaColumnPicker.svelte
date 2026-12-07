<script lang="ts">
	import type { DbExplorerIndexOrder } from '$lib/types/db-explorer';
	import PhIcon from '../PhIcon.svelte';
	import { Button, Select, type SelectOption } from '../ui';

	export interface SchemaColumnSpec {
		name: string;
		order?: DbExplorerIndexOrder;
	}

	interface Props {
		availableColumns: string[];
		selected: SchemaColumnSpec[];
		showOrder?: boolean;
		label?: string;
		onChange: (next: SchemaColumnSpec[]) => void;
	}

	let {
		availableColumns,
		selected,
		showOrder = false,
		label = 'Columns',
		onChange
	}: Props = $props();

	const orderOptions: SelectOption[] = [
		{ value: 'NONE', label: 'Default (None)', icon: 'minus' },
		{ value: 'ASC', label: 'Ascending (ASC)', icon: 'sort-ascending' },
		{ value: 'DESC', label: 'Descending (DESC)', icon: 'sort-descending' }
	];

	let cleanAvailable = $derived(availableColumns.filter((name) => Boolean(name.trim())));
	let canAppend = $derived(cleanAvailable.length > 0 && selected.length < cleanAvailable.length);

	function optionsForSlot(slotIndex: number): SelectOption[] {
		const currentName = selected[slotIndex]?.name ?? '';
		const takenByOthers = new Set(
			selected
				.filter((_, i) => i !== slotIndex)
				.map((s) => s.name)
				.filter(Boolean)
		);
		const opts: SelectOption[] = cleanAvailable
			.filter((name) => name === currentName || !takenByOthers.has(name))
			.map((name) => ({ value: name, label: name, mono: true }));

		if (currentName && !opts.some((o) => o.value === currentName)) {
			opts.unshift({ value: currentName, label: currentName, mono: true });
		}
		return opts;
	}

	function appendSlot() {
		if (!canAppend) return;
		onChange([...selected, showOrder ? { name: '', order: 'NONE' } : { name: '' }]);
	}

	function updateName(idx: number, nextName: string) {
		onChange(selected.map((s, i) => (i === idx ? { ...s, name: nextName } : s)));
	}

	function updateOrder(idx: number, nextOrder: DbExplorerIndexOrder) {
		onChange(selected.map((s, i) => (i === idx ? { ...s, order: nextOrder } : s)));
	}

	function removeAt(idx: number) {
		onChange(selected.filter((_, i) => i !== idx));
	}
</script>

<div class="flex flex-wrap items-center gap-2">
	<span class="text-xs text-ink-muted">{label}:</span>

	{#each selected as spec, idx (idx)}
		<div class="inline-flex items-center gap-1">
			<Select
				size="sm"
				mono
				searchable
				searchPlaceholder="Search columns…"
				placeholder="Select column…"
				class="w-40"
				aria-label={`Column ${idx + 1}`}
				options={optionsForSlot(idx)}
				value={spec.name}
				onChange={(v) => updateName(idx, v)}
			/>
			{#if showOrder}
				<Select
					size="sm"
					iconOnly
					class="w-8 justify-center !px-0"
					aria-label={`Sort order for column ${idx + 1}`}
					tooltip={`Sort order: ${spec.order ?? 'NONE'}`}
					options={orderOptions}
					value={spec.order ?? 'NONE'}
					onChange={(v) => updateOrder(idx, v as DbExplorerIndexOrder)}
				/>
			{/if}
			<Button
				variant="ghost"
				size="xs"
				iconOnly
				danger
				aria-label={spec.name ? `Remove column ${spec.name}` : `Remove column ${idx + 1}`}
				tooltip="Remove column"
				onclick={() => removeAt(idx)}
			>
				<PhIcon name="x" size={12} />
			</Button>
		</div>

		{#if idx < selected.length - 1}
			<span class="h-4 w-px bg-line" aria-hidden="true"></span>
		{/if}
	{/each}

	<Button
		variant="ghost"
		size="sm"
		iconOnly
		disabled={!canAppend}
		aria-label="Add column"
		tooltip={canAppend ? 'Add column' : 'All columns added'}
		onclick={appendSlot}
	>
		<PhIcon name="plus" size={14} />
	</Button>
</div>
