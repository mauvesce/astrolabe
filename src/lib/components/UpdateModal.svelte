<script lang="ts">
	import type { UpdaterStore } from '$lib/stores/updater.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, Modal, ProgressBar, StatusNotice } from './ui';

	interface Props {
		updater: UpdaterStore;
	}

	let { updater }: Props = $props();

	let st = $derived(updater.state);
	let rel = $derived(st.release);
	let copiedCmd = $state<boolean>(false);

	let cliCommand = $derived.by(() => {
		if (st.installMethod === 'arch-pkgbuild') {
			return `tmpdir=$(mktemp -d) && curl -fsSL https://raw.githubusercontent.com/${st.repo}/main/packaging/aur/PKGBUILD -o "$tmpdir/PKGBUILD" && (cd "$tmpdir" && makepkg -si) && rm -rf "$tmpdir"`;
		}
		if (st.installMethod === 'gentoo-ebuild') {
			const ver = rel?.version || st.currentVersion;
			const ebuild = `astrolabe-bin-${ver}.ebuild`;
			return `sudo mkdir -p /var/db/repos/local/app-misc/astrolabe-bin && sudo curl -fsSL https://raw.githubusercontent.com/${st.repo}/main/packaging/gentoo/app-misc/astrolabe-bin/${ebuild} -o /var/db/repos/local/app-misc/astrolabe-bin/${ebuild} && sudo ebuild /var/db/repos/local/app-misc/astrolabe-bin/${ebuild} manifest && sudo emerge -av app-misc/astrolabe-bin`;
		}
		if (st.installMethod === 'linux-deb') {
			return `curl -fsSL https://raw.githubusercontent.com/${st.repo}/main/scripts/install.sh | bash -- --deb`;
		}
		return st.platform === 'win32'
			? `irm https://raw.githubusercontent.com/${st.repo}/main/scripts/install.ps1 | iex`
			: `curl -fsSL https://raw.githubusercontent.com/${st.repo}/main/scripts/install.sh | bash`;
	});

	let cliCommandLabel = $derived.by(() => {
		if (st.installMethod === 'arch-pkgbuild') {
			return 'Installed via Arch PKGBUILD — run to update:';
		}
		if (st.installMethod === 'gentoo-ebuild') {
			return 'Installed via Gentoo ebuild — run to update:';
		}
		if (st.installMethod === 'linux-deb') {
			return 'Installed via .deb package — run to update:';
		}
		return 'Server/dev mode — install desktop release via CLI:';
	});

	function formatSize(bytes?: number | null): string {
		if (!bytes || bytes <= 0) return '';
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function formatPublishedDate(iso?: string): string {
		if (!iso) return '';
		try {
			return new Date(iso).toLocaleDateString(undefined, {
				year: 'numeric',
				month: 'short',
				day: 'numeric'
			});
		} catch {
			return '';
		}
	}

	let modalSubtitle = $derived.by(() => {
		if (rel && updater.hasUpdate) {
			const parts = [`v${st.currentVersion} → ${rel.tag}`];
			const pub = formatPublishedDate(rel.publishedAt);
			if (pub) parts.push(pub);
			const sz = formatSize(rel.assetSize);
			if (sz) parts.push(sz);
			return parts.join(' · ');
		}
		if (st.phase === 'checking') {
			return `v${st.currentVersion} · Checking GitHub releases…`;
		}
		if (st.phase === 'up-to-date') {
			return `v${st.currentVersion} · Up to date`;
		}
		return `v${st.currentVersion}`;
	});

	async function copyCliCommand() {
		try {
			await navigator.clipboard?.writeText(cliCommand);
			copiedCmd = true;
			setTimeout(() => (copiedCmd = false), 1500);
		} catch {
			// clipboard unavailable
		}
	}
</script>

<Modal
	open={updater.modalOpen}
	title="Software Update"
	subtitle={modalSubtitle}
	size="sm"
	onClose={() => updater.closeModal()}
>
	<div class="min-h-0 flex-1 space-y-5 overflow-auto p-5">
		{#if st.error}
			<StatusNotice tone="error" compact>
				{st.error}
			</StatusNotice>
		{/if}

		{#if st.phase === 'downloading'}
			<ProgressBar
				label={`Downloading ${rel?.assetName || rel?.tag || 'update'}`}
				detail={formatSize(st.downloadedBytes) +
					(st.totalBytes > 0 ? ` / ${formatSize(st.totalBytes)}` : '')}
				percent={st.totalBytes > 0 ? st.percent : null}
			/>
		{:else if st.phase === 'installing'}
			<div class="space-y-2">
				<ProgressBar label={`Installing ${rel?.tag || 'update'}`} percent={null} />
				<p class="text-pretty text-xs leading-relaxed text-ink-muted">
					Astrolabe will close, apply permissions and ad-hoc signing, replace the app, and relaunch automatically.
				</p>
			</div>
		{:else if st.phase === 'ready'}
			<StatusNotice tone="info" compact>
				{rel?.tag} is downloaded and will install automatically when you close Astrolabe.
			</StatusNotice>
		{/if}

		{#if rel?.body}
			<section class="space-y-2">
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-xs font-semibold text-ink-muted">What's new</h3>
					{#if rel.htmlUrl}
						<a
							href={rel.htmlUrl}
							target="_blank"
							rel="noreferrer"
							class="inline-flex items-center gap-1 text-xs text-acc transition-opacity hover:underline"
						>
							<span>GitHub release</span>
							<PhIcon name="arrow-square-out" size={12} />
						</a>
					{/if}
				</div>
				<div class="whitespace-pre-wrap text-pretty text-xs leading-relaxed text-ink">
					{rel.body}
				</div>
			</section>
		{:else if st.phase === 'up-to-date'}
			<div class="flex items-center gap-2.5 text-xs text-ink">
				<PhIcon name="check-circle" weight="fill" size={16} class="shrink-0 text-method-get" />
				<span>You're running the latest published release of Astrolabe.</span>
			</div>
		{:else if st.phase === 'checking'}
			<div class="flex items-center gap-2.5 text-xs text-ink-muted">
				<PhIcon name="arrows-clockwise" size={15} class="shrink-0 animate-spin text-acc" />
				<span>Checking GitHub for the latest release…</span>
			</div>
		{:else if rel && updater.hasUpdate}
			<div class="flex items-center justify-between gap-2 text-xs text-ink-muted">
				<span>{rel.assetName || `Astrolabe ${rel.tag}`} is ready to download.</span>
				{#if rel.htmlUrl}
					<a
						href={rel.htmlUrl}
						target="_blank"
						rel="noreferrer"
						class="inline-flex shrink-0 items-center gap-1 text-acc hover:underline"
					>
						<span>GitHub release</span>
						<PhIcon name="arrow-square-out" size={12} />
					</a>
				{/if}
			</div>
		{/if}

		{#if (st.packageManaged || !st.isDesktopApp) && updater.hasUpdate}
			<section class="space-y-2">
				<div class="text-xs font-medium text-ink-muted">
					{cliCommandLabel}
				</div>
				<div class="flex items-center gap-1.5 rounded-r1 bg-field py-1.5 pl-3 pr-1.5">
					<code class="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink">
						{cliCommand}
					</code>
					<Button
						variant="ghost"
						size="xs"
						iconOnly
						class="shrink-0"
						aria-label="Copy install command"
						tooltip={copiedCmd ? 'Copied!' : 'Copy command'}
						onclick={() => void copyCliCommand()}
					>
						<PhIcon
							name="copy"
							activeName="check"
							active={copiedCmd}
							size={13}
							class={copiedCmd ? 'text-method-get' : ''}
						/>
					</Button>
				</div>
			</section>
		{/if}
	</div>

	{#snippet footer()}
		<div class="flex w-full flex-wrap items-center justify-between gap-2">
			<div class="flex items-center gap-1.5">
				{#if st.phase !== 'downloading' && st.phase !== 'installing' && st.phase !== 'ready'}
					<Button
						variant="ghost"
						size="sm"
						disabled={st.phase === 'checking'}
						onclick={() => void updater.check(false)}
					>
						<PhIcon
							name="arrows-clockwise"
							size={14}
							class={st.phase === 'checking' ? 'animate-spin text-acc' : ''}
						/>
						<span>{st.phase === 'checking' ? 'Checking…' : 'Check again'}</span>
					</Button>
				{/if}
			</div>

			<div class="ml-auto flex items-center gap-2">
				<Button variant="ghost" size="sm" onclick={() => updater.closeModal()}>
					Close
				</Button>

				{#if !st.packageManaged && (st.phase === 'available' || st.phase === 'error') && rel?.downloadUrl}
					<Button
						variant="primary"
						size="sm"
						disabled={updater.busyAction}
						onclick={() => void updater.download()}
					>
						<PhIcon name="download-simple" size={14} />
						<span>{st.phase === 'error' ? 'Retry download' : `Download ${rel.tag}`}</span>
					</Button>
				{:else if st.phase === 'ready' && st.isDesktopApp}
					<Button
						variant="primary"
						size="sm"
						disabled={updater.busyAction}
						onclick={() => void updater.installNow()}
					>
						<PhIcon name="arrows-clockwise" size={14} />
						<span>Restart now</span>
					</Button>
				{/if}
			</div>
		</div>
	{/snippet}
</Modal>
