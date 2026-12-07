<script module lang="ts">
	import { addCollection } from '@iconify/svelte';
	import phIcons from '@iconify-json/ph/icons.json';

	addCollection(phIcons as Parameters<typeof addCollection>[0]);
</script>

<script lang="ts">
	import Icon from '@iconify/svelte';

	interface Props {
		name: string;
		size?: number;
		class?: string;
	}

	let { name, size = 16, class: className = '' }: Props = $props();
</script>

<Icon icon={`ph:${name}`} width={size} height={size} class={className} aria-hidden="true" />
