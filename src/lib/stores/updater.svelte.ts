import { APP_VERSION } from '$lib/app-version';
import type { UpdaterState } from '$lib/types/updater';

const DISMISSED_TAG_STORAGE_KEY = 'astrolabe:updater:dismissed-tag';

function readDismissedTag(): string {
	if (typeof window === 'undefined') return '';
	try {
		return window.localStorage.getItem(DISMISSED_TAG_STORAGE_KEY) || '';
	} catch {
		return '';
	}
}

function writeDismissedTag(tag: string): void {
	if (typeof window === 'undefined') return;
	try {
		if (tag) {
			window.localStorage.setItem(DISMISSED_TAG_STORAGE_KEY, tag);
		} else {
			window.localStorage.removeItem(DISMISSED_TAG_STORAGE_KEY);
		}
	} catch {
		// ignore storage errors
	}
}

export class UpdaterStore {
	state = $state<UpdaterState>({
		phase: 'idle',
		currentVersion: APP_VERSION,
		platform: '',
		arch: '',
		isDesktopApp: false,
		repo: 'mauvesce/astrolabe',
		release: null,
		downloadedBytes: 0,
		totalBytes: 0,
		percent: 0,
		stagedFilePath: null,
		installOnClose: false,
		checkedAt: null,
		error: null
	});

	modalOpen = $state<boolean>(false);
	dismissedTag = $state<string>(readDismissedTag());
	busyAction = $state<boolean>(false);

	private pollTimer: ReturnType<typeof setInterval> | null = null;

	hasUpdate = $derived(
		this.state.phase === 'available' ||
			this.state.phase === 'downloading' ||
			this.state.phase === 'ready' ||
			this.state.phase === 'installing'
	);

	showBanner = $derived(
		this.hasUpdate &&
			!this.modalOpen &&
			Boolean(this.state.release?.tag) &&
			this.dismissedTag !== this.state.release?.tag
	);

	private stopPolling(): void {
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
	}

	private startPolling(): void {
		if (this.pollTimer) return;
		this.pollTimer = setInterval(() => {
			void this.refreshState();
		}, 350);
	}

	async refreshState(): Promise<void> {
		try {
			const res = await fetch('/api/updater');
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				state?: UpdaterState;
			};
			if (res.ok && body.state) {
				this.state = body.state;
				if (body.state.phase !== 'downloading') {
					this.stopPolling();
				}
			}
		} catch {
			this.stopPolling();
		}
	}

	async check(silent = false): Promise<void> {
		if (this.state.phase === 'downloading' || this.state.phase === 'installing') return;
		if (!silent) {
			this.state = { ...this.state, phase: 'checking', error: null };
		}
		try {
			const res = await fetch('/api/updater', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'check' })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				state?: UpdaterState;
			};
			if (body.state) {
				this.state = body.state;
			} else if (!silent) {
				this.state = {
					...this.state,
					phase: 'error',
					error: body.error || 'Failed to check for updates'
				};
			}
			if (this.state.phase === 'downloading') {
				this.startPolling();
			}
		} catch (err) {
			if (!silent) {
				this.state = {
					...this.state,
					phase: 'error',
					error: err instanceof Error ? err.message : 'Failed to check for updates'
				};
			}
		}
	}

	async download(): Promise<void> {
		if (this.state.phase === 'downloading' || this.state.phase === 'installing') return;
		this.busyAction = true;
		try {
			const res = await fetch('/api/updater', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'download' })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				state?: UpdaterState;
			};
			if (body.state) {
				this.state = body.state;
			} else if (!res.ok) {
				this.state = {
					...this.state,
					phase: 'error',
					error: body.error || 'Failed to start download'
				};
			}
			if (this.state.phase === 'downloading') {
				this.startPolling();
			}
		} catch (err) {
			this.state = {
				...this.state,
				phase: 'error',
				error: err instanceof Error ? err.message : 'Failed to download update'
			};
		} finally {
			this.busyAction = false;
		}
	}

	async installNow(): Promise<void> {
		if (this.state.phase !== 'ready') return;
		this.busyAction = true;
		try {
			const res = await fetch('/api/updater', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'install_now' })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				state?: UpdaterState;
			};
			if (body.state) {
				this.state = body.state;
			} else if (!res.ok) {
				this.state = {
					...this.state,
					phase: 'error',
					error: body.error || 'Failed to start update installer'
				};
			}
		} catch (err) {
			this.state = {
				...this.state,
				phase: 'error',
				error: err instanceof Error ? err.message : 'Failed to start update installer'
			};
		} finally {
			this.busyAction = false;
		}
	}

	async setInstallOnClose(enabled: boolean): Promise<void> {
		if (this.state.phase !== 'ready') return;
		this.busyAction = true;
		try {
			const res = await fetch('/api/updater', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: enabled ? 'schedule_on_close' : 'cancel_on_close' })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				state?: UpdaterState;
			};
			if (body.state) {
				this.state = body.state;
			} else if (!res.ok) {
				this.state = {
					...this.state,
					error: body.error || 'Failed to update install-on-close setting'
				};
			}
		} catch (err) {
			this.state = {
				...this.state,
				error: err instanceof Error ? err.message : 'Failed to update install-on-close setting'
			};
		} finally {
			this.busyAction = false;
		}
	}

	dismissBanner(): void {
		const tag = this.state.release?.tag || '';
		this.dismissedTag = tag;
		writeDismissedTag(tag);
	}

	openModal(): void {
		this.modalOpen = true;
	}

	closeModal(): void {
		this.modalOpen = false;
	}

	destroy(): void {
		this.stopPolling();
	}
}
