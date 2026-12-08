<script lang="ts">
	import type { CommandProgressStatus } from '$lib/types/workspace';
	import PhIcon from '../PhIcon.svelte';
	import { NOTICE_IN, NOTICE_OUT, subtleShift } from './transitions';

	interface Props {
		label: string;
		detail?: string;
		current?: number;
		total?: number | null;
		percent?: number | null;
		status?: CommandProgressStatus;
		compact?: boolean;
		showStatusIcon?: boolean;
		ariaLabel?: string;
		class?: string;
	}

	let {
		label,
		detail = '',
		current = 0,
		total = null,
		percent = null,
		status = 'running',
		compact = false,
		showStatusIcon = true,
		ariaLabel,
		class: className = ''
	}: Props = $props();

	let resolvedPercent = $derived.by((): number | null => {
		if (typeof percent === 'number' && Number.isFinite(percent)) {
			return Math.max(0, Math.min(100, Math.round(percent)));
		}
		if (typeof total === 'number' && Number.isFinite(total)) {
			if (total <= 0) return status === 'done' ? 100 : 0;
			return Math.max(0, Math.min(100, Math.round((current / total) * 100)));
		}
		if (status === 'done' || status === 'error') return 100;
		return null;
	});

	let isIndeterminate = $derived(resolvedPercent === null && status === 'running');

	let readout = $derived.by((): string => {
		if (typeof percent === 'number' && Number.isFinite(percent)) {
			return `${resolvedPercent}%`;
		}
		if (typeof total === 'number' && Number.isFinite(total)) {
			return `${current.toLocaleString()} / ${total.toLocaleString()} · ${resolvedPercent ?? 0}%`;
		}
		if (status === 'done') {
			return current > 0 ? `${current.toLocaleString()} · Done` : 'Done';
		}
		if (status === 'error') {
			return current > 0 ? `${current.toLocaleString()} · Failed` : 'Failed';
		}
		return current > 0 ? current.toLocaleString() : 'Running…';
	});

	let progressToneClass = $derived(
		status === 'done'
			? 'bench-progress-done'
			: status === 'error'
				? 'bench-progress-error'
				: ''
	);
</script>

<div
	in:subtleShift={NOTICE_IN}
	out:subtleShift={NOTICE_OUT}
	class="{compact ? 'space-y-1' : 'space-y-1.5'} {className}"
>
	<div class="flex items-center justify-between gap-2 text-xs">
		<div class="flex min-w-0 items-center gap-1.5">
			{#if showStatusIcon}
				{#if status === 'running'}
					<PhIcon name="arrows-clockwise" size={13} class="shrink-0 animate-spin text-acc" />
				{:else if status === 'done'}
					<PhIcon name="check-circle" weight="fill" size={13} class="shrink-0 text-method-get" />
				{:else}
					<PhIcon name="warning-circle" weight="fill" size={13} class="shrink-0 text-danger" />
				{/if}
			{/if}
			<span class="truncate font-medium text-ink">{label}</span>
			{#if detail}
				<span class="truncate text-ink-muted">— {detail}</span>
			{/if}
		</div>
		<span
			class="shrink-0 font-mono text-[11px] tabular-nums {status === 'error'
				? 'text-danger'
				: status === 'done'
					? 'text-method-get'
					: 'text-ink-muted'}"
		>
			{readout}
		</span>
	</div>

	{#if isIndeterminate}
		<div
			class="bench-progress-indeterminate"
			role="progressbar"
			aria-label={ariaLabel || label}
			aria-busy="true"
		>
			<div class="bench-progress-indeterminate-bar"></div>
		</div>
	{:else}
		<progress
			class="bench-progress block {progressToneClass}"
			value={resolvedPercent ?? 0}
			max="100"
			aria-label={ariaLabel || label}
		></progress>
	{/if}
</div>
