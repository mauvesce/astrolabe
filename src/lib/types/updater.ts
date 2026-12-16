export type UpdaterPhase =
	| 'idle'
	| 'checking'
	| 'up-to-date'
	| 'available'
	| 'downloading'
	| 'ready'
	| 'installing'
	| 'error';

export interface UpdaterReleaseInfo {
	tag: string;
	version: string;
	name: string;
	body: string;
	htmlUrl: string;
	publishedAt: string;
	assetName: string | null;
	assetSize: number | null;
	downloadUrl: string | null;
}

export interface UpdaterState {
	phase: UpdaterPhase;
	currentVersion: string;
	platform: string;
	arch: string;
	isDesktopApp: boolean;
	repo: string;
	release: UpdaterReleaseInfo | null;
	downloadedBytes: number;
	totalBytes: number;
	percent: number;
	stagedFilePath: string | null;
	installOnClose: boolean;
	checkedAt: string | null;
	error: string | null;
}
