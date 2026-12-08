<script module lang="ts">
	import { addCollection } from '@iconify/svelte';
	import phIcons from '@iconify-json/ph/icons.json';

	addCollection(phIcons as Parameters<typeof addCollection>[0]);

	const iconMap = (phIcons as { icons: Record<string, unknown> }).icons;

	function resolveGlyph(name: string, weight?: 'regular' | 'bold' | 'fill' | 'duotone'): string {
		if (!weight || weight === 'regular') return name;
		if (name.endsWith(`-${weight}`)) return name;
		const candidate = `${name}-${weight}`;
		return candidate in iconMap ? candidate : name;
	}
</script>

<script lang="ts">
	import Icon from '@iconify/svelte';

	interface Props {
		name: string;
		size?: number;
		weight?: 'regular' | 'bold' | 'fill' | 'duotone';
		active?: boolean;
		activeName?: string;
		activeWeight?: 'regular' | 'bold' | 'fill' | 'duotone';
		class?: string;
	}

	let {
		name,
		size = 16,
		weight = 'regular',
		active,
		activeName,
		activeWeight = 'fill',
		class: className = ''
	}: Props = $props();

	let baseGlyph = $derived(resolveGlyph(name, weight));
	let swapGlyph = $derived.by(() => {
		if (activeName) return resolveGlyph(activeName, weight === 'bold' ? 'bold' : 'regular');
		if (active !== undefined) {
			const filled = resolveGlyph(name, activeWeight);
			return filled !== baseGlyph ? filled : null;
		}
		return null;
	});

	let useSwap = $derived(active !== undefined && swapGlyph !== null);
</script>

{#if useSwap && swapGlyph}
	<span
		class="relative inline-flex shrink-0 items-center justify-center {className}"
		style:width="{size}px"
		style:height="{size}px"
		aria-hidden="true"
	>
		<span
			class="inline-flex items-center justify-center transition-[opacity,filter,transform] duration-300 ease-ui {active
				? 'scale-[0.25] opacity-0 blur-[4px]'
				: 'scale-100 opacity-100 blur-0'}"
		>
			<Icon icon={`ph:${baseGlyph}`} width={size} height={size} aria-hidden="true" />
		</span>
		<span
			class="pointer-events-none absolute inset-0 inline-flex items-center justify-center transition-[opacity,filter,transform] duration-300 ease-ui {active
				? 'scale-100 opacity-100 blur-0'
				: 'scale-[0.25] opacity-0 blur-[4px]'}"
		>
			<Icon icon={`ph:${swapGlyph}`} width={size} height={size} aria-hidden="true" />
		</span>
	</span>
{:else}
	<Icon icon={`ph:${baseGlyph}`} width={size} height={size} class={className} aria-hidden="true" />
{/if}
