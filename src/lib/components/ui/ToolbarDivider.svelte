<script lang="ts">
	interface Props {
		class?: string;
	}

	let { class: extraClass = '' }: Props = $props();
</script>

<span
	aria-hidden="true"
	class="mx-0.5 h-4 w-px shrink-0 bg-line {extraClass}"
></span>
