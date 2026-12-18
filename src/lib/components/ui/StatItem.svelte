<script lang="ts">
	type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'accent';

	interface Props {
		label: string;
		value: string | number;
		tone?: StatTone;
		mono?: boolean;
		class?: string;
	}

	let {
		label,
		value,
		tone = 'default',
		mono = true,
		class: extraClass = ''
	}: Props = $props();

	let toneClass = $derived.by(() => {
		if (tone === 'success') return 'text-method-get';
		if (tone === 'warning') return 'text-method-put';
		if (tone === 'danger') return 'text-danger';
		if (tone === 'accent') return 'text-acc';
		return 'text-ink';
	});
</script>

<div class={extraClass}>
	<div class="text-[11.5px] text-ink-subtle">{label}</div>
	<div class="mt-0.5 text-[12.5px] font-medium tabular-nums {mono ? 'font-mono' : ''} {toneClass}">
		{value}
	</div>
</div>
