<script lang="ts">
	import { untrack } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import JsonTreeNode from './JsonTreeNode.svelte';

	export type CopyKind = 'value' | 'path' | 'both';

	export interface CopyNodeEvent {
		kind: CopyKind;
		path: string;
		text: string;
	}

	interface Props {
		value: unknown;
		keyName?: string | null;
		depth?: number;
		query?: string;
		path?: string;
		interactive?: boolean;
		expandSignal?: number;
		openDefault?: boolean;
		copyMode?: CopyKind;
		onCopyNode?: (payload: CopyNodeEvent) => void;
		onCopyPath?: (path: string) => void;
	}

	let {
		value,
		keyName = null,
		depth = 0,
		query = '',
		path = '',
		interactive = true,
		expandSignal = 0,
		openDefault = true,
		copyMode = 'value',
		onCopyNode,
		onCopyPath
	}: Props = $props();

	function prune(v: unknown, k: string, q: string): unknown {
		if (!q) return v;
		const hit = k.toLowerCase().includes(q);
		if (v !== null && typeof v === 'object') {
			if (hit) return v;
			if (Array.isArray(v)) {
				const arr: unknown[] = [];
				for (let i = 0; i < v.length; i++) {
					const r = prune(v[i], String(i), q);
					if (r !== undefined) arr.push(r);
				}
				return arr.length > 0 ? arr : undefined;
			}
			const obj: Record<string, unknown> = {};
			let any = false;
			for (const [ck, cv] of Object.entries(v as Record<string, unknown>)) {
				const r = prune(cv, ck, q);
				if (r !== undefined) {
					any = true;
					obj[ck] = r;
				}
			}
			return any ? obj : undefined;
		}
		return hit || String(v).toLowerCase().includes(q) ? v : undefined;
	}

	function escapeHtml(s: string): string {
		return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || c));
	}

	function highlight(raw: unknown, q: string): string {
		const s = String(raw ?? '');
		if (!q) return escapeHtml(s);
		const lower = s.toLowerCase();
		let out = '';
		let i = 0;
		let j = lower.indexOf(q, i);
		while (j >= 0) {
			out += escapeHtml(s.slice(i, j)) + '<mark>' + escapeHtml(s.slice(j, j + q.length)) + '</mark>';
			i = j + q.length;
			j = lower.indexOf(q, i);
		}
		return out + escapeHtml(s.slice(i));
	}

	function formatValueText(v: unknown): string {
		if (typeof v === 'string') return v;
		if (v === null || typeof v !== 'object') return String(v);
		return JSON.stringify(v, null, 2);
	}

	function formatBothText(k: string | null, v: unknown): string {
		if (k === null || k === '') {
			return formatValueText(v);
		}
		const serialized =
			v !== null && typeof v === 'object' ? JSON.stringify(v, null, 2) : JSON.stringify(v);
		return `${JSON.stringify(k)}: ${serialized}`;
	}

	function triggerCopy(kind: CopyKind) {
		const nodePath = path || '$';
		if (kind === 'path') {
			if (onCopyNode) {
				onCopyNode({ kind: 'path', path: nodePath, text: nodePath });
			} else {
				onCopyPath?.(nodePath);
			}
			return;
		}
		const text =
			kind === 'both' ? formatBothText(keyName, filtered) : formatValueText(filtered);
		if (onCopyNode) {
			onCopyNode({ kind, path: nodePath, text });
		} else {
			onCopyPath?.(text);
		}
	}

	let normalizedQuery = $derived(query.toLowerCase().trim());
	let filtered = $derived(depth === 0 && normalizedQuery ? prune(value, '', normalizedQuery) : value);
	let isObject = $derived(filtered !== null && typeof filtered === 'object');
	let isArray = $derived(Array.isArray(filtered));
	let entries = $derived(
		isObject ? Object.entries(filtered as Record<string, unknown>) : ([] as Array<[string, unknown]>)
	);

	let detailsOpen = $state<boolean>(
		untrack(() => openDefault && (depth < 2 || Boolean(normalizedQuery)))
	);

	$effect(() => {
		if (expandSignal > 0) {
			detailsOpen = true;
		} else if (expandSignal < 0) {
			detailsOpen = false;
		} else {
			detailsOpen = openDefault && (depth < 2 || Boolean(normalizedQuery));
		}
	});

	let leafClass = $derived(
		typeof filtered === 'string'
			? 'text-syntax-str'
			: typeof filtered === 'number'
				? 'text-syntax-num'
				: 'text-syntax-bool'
	);

	let displayLeaf = $derived(typeof filtered === 'string' ? `"${filtered}"` : String(filtered));
</script>

{#if depth === 0 && normalizedQuery && filtered === undefined}
	<div class="grid place-items-center gap-2.5 px-4 py-10 text-center text-ink-muted">
		{m.json_tree_no_match()}
	</div>
{:else if isObject}
	<details bind:open={detailsOpen}>
		<summary class="row-reveal flex items-center gap-1 rounded pr-1 transition-colors duration-100 ease-ui hover:bg-hover">
			<span class="min-w-0 flex-1 truncate">
				{#if keyName !== null && keyName !== ''}
					<span class="text-syntax-key">{@html highlight(keyName, normalizedQuery)}</span>:
				{/if}
				<span class="tabular-nums text-ink-muted">
					{isArray ? `[${entries.length}]` : `{${entries.length}}`}
				</span>
			</span>
			{#if interactive}
				<span class="row-action flex flex-none items-center gap-1 font-sans text-xs">
					<button
						type="button"
						class="rounded px-1.5 py-0.5 text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sel hover:text-ink active:scale-[0.98]"
						title={m.json_tree_copy_json_value()}
						onclick={(e) => {
							e.preventDefault();
							e.stopPropagation();
							triggerCopy('value');
						}}
					>
						{m.json_tree_value()}
					</button>
					{#if path}
						<button
							type="button"
							class="rounded px-1.5 py-0.5 text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sel hover:text-ink active:scale-[0.98]"
							title={m.json_tree_copy_path()}
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								triggerCopy('path');
							}}
						>
							{m.json_tree_path()}
						</button>
					{/if}
					{#if keyName !== null && keyName !== ''}
						<button
							type="button"
							class="rounded px-1.5 py-0.5 text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sel hover:text-ink active:scale-[0.98]"
							title={m.json_tree_copy_key_value()}
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								triggerCopy('both');
							}}
						>
							{m.json_tree_both()}
						</button>
					{/if}
				</span>
			{/if}
		</summary>
		<div class="ml-3.5">
			{#each entries as [childKey, childVal] (childKey)}
				<JsonTreeNode
					value={childVal}
					keyName={childKey}
					depth={depth + 1}
					query={normalizedQuery}
					path={isArray
						? `${path}[${childKey}]`
						: path
							? `${path}.${childKey}`
							: childKey}
					{interactive}
					{expandSignal}
					{openDefault}
					{copyMode}
					{onCopyNode}
					{onCopyPath}
				/>
			{/each}
		</div>
	</details>
{:else if interactive}
	<div class="row-reveal flex items-center gap-1.5 rounded pl-4 pr-1 transition-colors duration-100 ease-ui hover:bg-hover">
		<button
			type="button"
			class="min-w-0 flex-1 cursor-copy truncate border-0 bg-transparent p-0 text-left"
			title={copyMode === 'path'
				? m.json_tree_click_copy_path()
				: copyMode === 'both'
					? m.json_tree_click_copy_both()
					: m.json_tree_click_copy_value()}
			onclick={() => triggerCopy(copyMode)}
		>
			{#if keyName !== null && keyName !== ''}
				<span class="text-syntax-key">{@html highlight(keyName, normalizedQuery)}</span>:
			{/if}
			<span class={leafClass}>{@html highlight(displayLeaf, normalizedQuery)}</span>
		</button>
		<span class="row-action flex flex-none items-center gap-1 font-sans text-xs">
			<button
				type="button"
				class="rounded px-1.5 py-0.5 text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sel hover:text-ink active:scale-[0.98]"
				title={m.json_tree_copy_value()}
				onclick={() => triggerCopy('value')}
			>
				{m.json_tree_value()}
			</button>
			{#if path}
				<button
					type="button"
					class="rounded px-1.5 py-0.5 text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sel hover:text-ink active:scale-[0.98]"
					title={m.json_tree_copy_path()}
					onclick={() => triggerCopy('path')}
				>
					{m.json_tree_path()}
				</button>
			{/if}
			{#if keyName !== null && keyName !== ''}
				<button
					type="button"
					class="rounded px-1.5 py-0.5 text-ink-muted transition-[background-color,color,transform] duration-150 ease-ui hover:bg-sel hover:text-ink active:scale-[0.98]"
					title={m.json_tree_copy_key_value()}
					onclick={() => triggerCopy('both')}
				>
					{m.json_tree_both()}
				</button>
			{/if}
		</span>
	</div>
{:else}
	<div class="rounded pl-4">
		{#if keyName !== null && keyName !== ''}
			<span class="text-syntax-key">{@html highlight(keyName, normalizedQuery)}</span>:
		{/if}
		<span class={leafClass}>{@html highlight(displayLeaf, normalizedQuery)}</span>
	</div>
{/if}
