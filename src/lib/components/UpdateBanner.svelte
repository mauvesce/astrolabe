<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import type { UpdaterStore } from '$lib/stores/updater.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, ProgressBar } from './ui';
	import { NOTICE_IN, NOTICE_OUT, subtleShift } from './ui/transitions';

	interface Props {
		updater: UpdaterStore;
	}

	let { updater }: Props = $props();

	let st = $derived(updater.state);
	let rel = $derived(st.release);

	function formatMb(bytes?: number | null): string {
		if (!bytes || bytes <= 0) return '';
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	let assetSizeLabel = $derived(formatMb(rel?.assetSize));
</script>

{#if updater.showBanner && rel}
	<div
		in:subtleShift={NOTICE_IN}
		out:subtleShift={NOTICE_OUT}
		role="status"
		aria-live="polite"
		class="overlay-bloom-cool fixed bottom-3.5 right-3.5 z-40 w-[336px] max-w-[calc(100vw-24px)] rounded-[12px] p-3.5"
	>
		<div class="flex items-start gap-2.5">
			<span
				aria-hidden="true"
				class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center {st.phase === 'ready'
					? 'text-method-get'
					: 'text-acc'}"
			>
				<PhIcon
					name={st.phase === 'downloading' || st.phase === 'installing'
						? 'arrows-clockwise'
						: st.phase === 'ready'
							? 'check-circle'
							: 'arrow-circle-up'}
					weight={st.phase === 'ready' ? 'fill' : 'regular'}
					size={17}
					class={st.phase === 'downloading' || st.phase === 'installing' ? 'animate-spin' : ''}
				/>
			</span>

			<div class="min-w-0 flex-1">
				<div class="flex items-start justify-between gap-1.5">
					<div class="min-w-0">
						<div class="truncate text-xs font-semibold leading-tight text-ink">
							{#if st.phase === 'downloading'}
								{m.updater_banner_downloading({ tag: rel.tag })}
							{:else if st.phase === 'installing'}
								{m.updater_banner_installing({ tag: rel.tag })}
							{:else if st.phase === 'ready'}
								{m.updater_banner_ready({ tag: rel.tag })}
							{:else}
								{m.updater_banner_available()}
							{/if}
						</div>
						<div class="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-ink-muted">
							<span>v{st.currentVersion} → {rel.tag}</span>
							{#if assetSizeLabel && st.phase === 'available'}
								<span aria-hidden="true">·</span>
								<span>{assetSizeLabel}</span>
							{/if}
						</div>
					</div>

					<Button
						variant="ghost"
						size="xs"
						iconOnly
						class="-mr-1 -mt-1 shrink-0 text-ink-muted"
						aria-label={m.updater_banner_dismiss_tip()}
						tooltip={m.updater_banner_dismiss_tip()}
						onclick={() => updater.dismissBanner()}
					>
						<PhIcon name="x" size={13} />
					</Button>
				</div>

				{#if st.phase === 'downloading'}
					<div class="mt-2.5">
						<ProgressBar
							compact
							showStatusIcon={false}
							label={(formatMb(st.downloadedBytes) || '0.0 MB') +
								(st.totalBytes > 0 ? ` / ${formatMb(st.totalBytes)}` : '')}
							percent={st.totalBytes > 0 ? st.percent : null}
							ariaLabel={`Downloading ${rel.tag}`}
						/>
					</div>
				{:else if st.phase === 'installing'}
					<div class="mt-2.5 space-y-1.5">
						<ProgressBar
							compact
							showStatusIcon={false}
							label={m.updater_banner_applying()}
							percent={null}
							ariaLabel={m.updater_banner_installing({ tag: rel.tag })}
						/>
					</div>
				{:else if st.phase === 'ready'}
					<p class="mt-1.5 text-[11px] leading-snug text-ink-muted">
						{m.updater_banner_auto_close()}
					</p>
					<div class="mt-2.5 flex flex-wrap items-center gap-1.5">
						{#if st.isDesktopApp}
							<Button
								variant="primary"
								size="xs"
								disabled={updater.busyAction}
								onclick={() => void updater.installNow()}
							>
								<PhIcon name="arrows-clockwise" size={12} />
								<span>{m.updater_restart_now()}</span>
							</Button>
						{:else}
							<Button variant="primary" size="xs" onclick={() => updater.openModal()}>
								<span>{m.updater_banner_instructions()}</span>
							</Button>
						{/if}
						<Button variant="ghost" size="xs" onclick={() => updater.openModal()}>
							<span>{m.updater_banner_notes()}</span>
						</Button>
					</div>
				{:else}
					<div class="mt-3 flex items-center gap-1.5">
						{#if !st.packageManaged && rel.downloadUrl}
							<Button
								variant="primary"
								size="xs"
								disabled={updater.busyAction}
								onclick={() => void updater.download()}
							>
								<PhIcon name="download-simple" size={12} />
								<span>{m.updater_banner_download()}</span>
							</Button>
						{/if}
						<Button
							variant={st.packageManaged ? 'primary' : 'ghost'}
							size="xs"
							onclick={() => updater.openModal()}
						>
							<span>{st.packageManaged ? m.updater_banner_how_to() : m.updater_banner_release_notes()}</span>
						</Button>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
