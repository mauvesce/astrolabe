import { spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { APP_VERSION } from '$lib/app-version';
import { getAppConfigDir } from '$lib/server/workspace/config';
import type { UpdaterReleaseInfo, UpdaterState } from '$lib/types/updater';

const DEFAULT_REPO = process.env.ASTROLABE_REPO?.trim() || 'mauvesce/astrolabe';
const APP_NAME = 'Astrolabe';

interface GitHubAsset {
	name?: string;
	size?: number;
	browser_download_url?: string;
}

interface GitHubReleaseResponse {
	tag_name?: string;
	name?: string;
	body?: string;
	html_url?: string;
	published_at?: string;
	draft?: boolean;
	prerelease?: boolean;
	assets?: GitHubAsset[];
}

function getUpdatesDir(): string {
	return path.join(getAppConfigDir(), 'updates');
}

function getPendingScriptPath(): string {
	const filename = process.platform === 'win32' ? 'pending-install.ps1' : 'pending-install.sh';
	return path.join(getUpdatesDir(), filename);
}

function isDesktopRuntime(): boolean {
	return Boolean(process.env.APP_SESSION_TOKEN?.trim() || process.env.ASTROLABE_CONFIG_DIR?.trim());
}

/**
 * Compares two semver strings (e.g. "0.2.5" vs "0.2.4").
 * Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
	const clean = (v: string) =>
		v
			.trim()
			.replace(/^v/i, '')
			.split('-')[0]
			.split('.')
			.map((part) => Number.parseInt(part, 10) || 0);
	const pa = clean(a);
	const pb = clean(b);
	const len = Math.max(pa.length, pb.length, 3);
	for (let i = 0; i < len; i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

function selectPlatformAsset(assets: GitHubAsset[]): GitHubAsset | null {
	const platform = process.platform;
	const arch = process.arch;

	const findMatch = (regex: RegExp): GitHubAsset | null =>
		assets.find((a) => typeof a.name === 'string' && typeof a.browser_download_url === 'string' && regex.test(a.name)) ??
		null;

	if (platform === 'darwin') {
		const dmgArch = arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x64' : '';
		if (dmgArch) {
			const exact = findMatch(new RegExp(`_${dmgArch}\\.dmg$`, 'i'));
			if (exact) return exact;
		}
		return findMatch(/\.dmg$/i);
	}

	if (platform === 'linux') {
		const pkgArch = arch === 'arm64' ? 'arm64' : 'amd64';
		const exactAppImage = findMatch(new RegExp(`_${pkgArch}\\.AppImage$`, 'i'));
		if (exactAppImage) return exactAppImage;
		const anyAppImage = findMatch(/\.AppImage$/i);
		if (anyAppImage) return anyAppImage;
		return findMatch(new RegExp(`_${pkgArch}\\.deb$`, 'i')) ?? findMatch(/\.deb$/i);
	}

	if (platform === 'win32') {
		return findMatch(/-setup\.exe$/i) ?? findMatch(/\.msi$/i) ?? findMatch(/\.exe$/i);
	}

	return null;
}

function shellQuote(value: string): string {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}

function psQuote(value: string): string {
	return `'${value.replace(/'/g, `''`)}'`;
}

function buildUnixInstallScript(opts: {
	stagedFile: string;
	tag: string;
	relaunch: boolean;
	waitForPid?: number;
	pendingMarkerPath: string;
}): string {
	const staged = shellQuote(opts.stagedFile);
	const stagedDir = shellQuote(path.dirname(opts.stagedFile));
	const marker = shellQuote(opts.pendingMarkerPath);
	const appName = shellQuote(APP_NAME);
	const relaunchFlag = opts.relaunch ? '1' : '0';
	const waitPid = opts.waitForPid ? String(opts.waitForPid) : '';

	if (process.platform === 'darwin') {
		return `#!/usr/bin/env bash
set -euo pipefail

STAGED_DMG=${staged}
STAGED_DIR=${stagedDir}
PENDING_SCRIPT=${marker}
APP_NAME=${appName}
RELAUNCH=${relaunchFlag}
WAIT_PID=${shellQuote(waitPid)}
MOUNT_POINT="$(mktemp -d)"

cleanup() {
  if [ -n "$MOUNT_POINT" ] && [ -d "$MOUNT_POINT" ]; then
    hdiutil detach "$MOUNT_POINT" -quiet 2>/dev/null || hdiutil detach "$MOUNT_POINT" -force -quiet 2>/dev/null || true
    rmdir "$MOUNT_POINT" 2>/dev/null || true
  fi
  rm -f "$PENDING_SCRIPT" 2>/dev/null || true
}
trap cleanup EXIT

if [ ! -f "$STAGED_DMG" ]; then
  exit 0
fi

# Give the app a moment to finish shutting down cleanly
if [ -n "$WAIT_PID" ]; then
  for _ in $(seq 1 20); do
    if ! kill -0 "$WAIT_PID" 2>/dev/null; then
      break
    fi
    sleep 0.25
  done
fi

if [ "$RELAUNCH" = "1" ]; then
  if pgrep -x "$APP_NAME" >/dev/null 2>&1; then
    osascript -e "tell application \\"${APP_NAME}\\" to quit" >/dev/null 2>&1 || true
    for _ in $(seq 1 20); do
      if ! pgrep -x "$APP_NAME" >/dev/null 2>&1; then
        break
      fi
      sleep 0.25
    done
    pkill -x "$APP_NAME" 2>/dev/null || true
    pkill -x "astrolabe-server" 2>/dev/null || true
  fi
else
  # Wait briefly for Tauri/sidecar to finish exiting after RunEvent::Exit
  for _ in $(seq 1 20); do
    if ! pgrep -x "$APP_NAME" >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done
  pkill -x "astrolabe-server" 2>/dev/null || true
fi

xattr -dr com.apple.quarantine "$STAGED_DMG" 2>/dev/null || true
hdiutil attach "$STAGED_DMG" -mountpoint "$MOUNT_POINT" -nobrowse -quiet

DEST_APP="/Applications/\${APP_NAME}.app"
SRC_APP="\${MOUNT_POINT}/\${APP_NAME}.app"

if [ -w "/Applications" ]; then
  rm -rf "$DEST_APP"
  cp -R "$SRC_APP" "/Applications/"
  xattr -cr "$DEST_APP" 2>/dev/null || true
  chmod +x "\${DEST_APP}/Contents/MacOS/"* 2>/dev/null || true
  if command -v codesign >/dev/null 2>&1; then
    codesign --force --deep --sign - "$DEST_APP" 2>/dev/null || true
  fi
else
  osascript -e "do shell script \\"rm -rf '$DEST_APP' && cp -R '$SRC_APP' '/Applications/' && xattr -cr '$DEST_APP' && chmod +x '$DEST_APP/Contents/MacOS/'* && codesign --force --deep --sign - '$DEST_APP'\\" with administrator privileges"
fi

rm -rf "$STAGED_DIR" 2>/dev/null || true

if [ "$RELAUNCH" = "1" ]; then
  open "$DEST_APP"
fi
`;
	}

	// Linux AppImage update (matching scripts/install.sh)
	return `#!/usr/bin/env bash
set -euo pipefail

STAGED_FILE=${staged}
STAGED_DIR=${stagedDir}
PENDING_SCRIPT=${marker}
APP_NAME=${appName}
RELAUNCH=${relaunchFlag}
WAIT_PID=${shellQuote(waitPid)}

cleanup() {
  rm -f "$PENDING_SCRIPT" 2>/dev/null || true
}
trap cleanup EXIT

if [ ! -f "$STAGED_FILE" ]; then
  exit 0
fi

if [ -n "$WAIT_PID" ]; then
  for _ in $(seq 1 20); do
    if ! kill -0 "$WAIT_PID" 2>/dev/null; then
      break
    fi
    sleep 0.25
  done
fi

if [ "$RELAUNCH" = "1" ]; then
  pkill -f "astrolabe" 2>/dev/null || true
  sleep 0.5
fi

INSTALL_DIR="\${HOME}/.local/bin"
DESKTOP_DIR="\${HOME}/.local/share/applications"
TARGET_BIN="\${INSTALL_DIR}/astrolabe"
mkdir -p "$INSTALL_DIR" "$DESKTOP_DIR"

chmod +x "$STAGED_FILE"
mv -f "$STAGED_FILE" "$TARGET_BIN"
rm -rf "$STAGED_DIR" 2>/dev/null || true

cat > "\${DESKTOP_DIR}/astrolabe.desktop" <<EOF
[Desktop Entry]
Name=\${APP_NAME}
Exec=\${TARGET_BIN} %U
Type=Application
Categories=Development;Utility;
Terminal=false
EOF

if [ "$RELAUNCH" = "1" ]; then
  nohup "$TARGET_BIN" >/dev/null 2>&1 &
fi
`;
}

function buildWindowsInstallScript(opts: {
	stagedFile: string;
	relaunch: boolean;
	pendingMarkerPath: string;
}): string {
	const staged = psQuote(opts.stagedFile);
	const stagedDir = psQuote(path.dirname(opts.stagedFile));
	const marker = psQuote(opts.pendingMarkerPath);
	return `$ErrorActionPreference = "Stop"
$stagedFile = ${staged}
$stagedDir = ${stagedDir}
$pendingScript = ${marker}

try {
    if (-not (Test-Path $stagedFile)) { exit 0 }
    Start-Sleep -Seconds 1
    foreach ($proc in @("Astrolabe", "astrolabe-server")) {
        Get-Process -Name $proc -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
    if ($stagedFile -match '\\.msi$') {
        Start-Process -FilePath "msiexec.exe" -ArgumentList @("/i", $stagedFile, "/qn", "/norestart") -Wait
    } else {
        Start-Process -FilePath $stagedFile -ArgumentList @("/S") -Wait
    }
} finally {
    Remove-Item -Path $stagedDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $pendingScript -Force -ErrorAction SilentlyContinue
}
`;
}

let state: UpdaterState = {
	phase: 'idle',
	currentVersion: APP_VERSION,
	platform: process.platform,
	arch: process.arch,
	isDesktopApp: isDesktopRuntime(),
	repo: DEFAULT_REPO,
	release: null,
	downloadedBytes: 0,
	totalBytes: 0,
	percent: 0,
	stagedFilePath: null,
	installOnClose: fsSync.existsSync(getPendingScriptPath()),
	checkedAt: null,
	error: null
};

let activeDownloadPromise: Promise<UpdaterState> | null = null;

export function getUpdaterState(): UpdaterState {
	return {
		...state,
		installOnClose: fsSync.existsSync(getPendingScriptPath())
	};
}

export async function checkForUpdates(): Promise<UpdaterState> {
	if (state.phase === 'downloading' || state.phase === 'installing') {
		return getUpdaterState();
	}

	state = {
		...state,
		phase: 'checking',
		error: null
	};

	try {
		const apiUrl = `https://api.github.com/repos/${state.repo}/releases/latest`;
		const res = await fetch(apiUrl, {
			headers: {
				Accept: 'application/vnd.github+json',
				'User-Agent': `Astrolabe/${APP_VERSION}`
			},
			signal:
				typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
					? AbortSignal.timeout(15_000)
					: undefined
		});

		if (!res.ok) {
			throw new Error(`GitHub API returned HTTP ${res.status}`);
		}

		const data = (await res.json()) as GitHubReleaseResponse;
		const tag = String(data.tag_name || '').trim();
		if (!tag) {
			throw new Error('Could not determine latest release version from GitHub.');
		}

		const version = tag.replace(/^v/i, '');
		const assets = Array.isArray(data.assets) ? data.assets : [];
		const asset = selectPlatformAsset(assets);

		const release: UpdaterReleaseInfo = {
			tag,
			version,
			name: String(data.name || tag).trim(),
			body: String(data.body || '').trim(),
			htmlUrl: String(data.html_url || `https://github.com/${state.repo}/releases/tag/${tag}`),
			publishedAt: String(data.published_at || ''),
			assetName: asset?.name ?? null,
			assetSize: typeof asset?.size === 'number' ? asset.size : null,
			downloadUrl: asset?.browser_download_url ?? null
		};

		const hasNewer = compareSemver(version, APP_VERSION) > 0;
		const checkedAt = new Date().toISOString();

		if (!hasNewer) {
			state = {
				...state,
				phase: 'up-to-date',
				release,
				checkedAt,
				error: null
			};
			return getUpdaterState();
		}

		// Check if this release asset is already downloaded & staged
		let stagedPath: string | null = null;
		if (release.assetName) {
			const candidate = path.join(getUpdatesDir(), tag, path.basename(release.assetName));
			try {
				const st = await fs.stat(candidate);
				if (st.isFile() && st.size > 0 && (!release.assetSize || st.size === release.assetSize)) {
					stagedPath = candidate;
				}
			} catch {
				// not staged yet
			}
		}

		const armed = fsSync.existsSync(getPendingScriptPath());
		state = {
			...state,
			phase: stagedPath ? 'ready' : 'available',
			release,
			stagedFilePath: stagedPath,
			downloadedBytes: stagedPath ? (release.assetSize ?? 0) : 0,
			totalBytes: release.assetSize ?? 0,
			percent: stagedPath ? 100 : 0,
			installOnClose: Boolean(stagedPath && armed),
			checkedAt,
			error: null
		};
		return getUpdaterState();
	} catch (err) {
		state = {
			...state,
			phase: 'error',
			checkedAt: new Date().toISOString(),
			error: err instanceof Error ? err.message : 'Failed to check for updates'
		};
		return getUpdaterState();
	}
}

export async function downloadUpdate(): Promise<UpdaterState> {
	if (activeDownloadPromise) return activeDownloadPromise;

	if (!state.release) {
		await checkForUpdates();
	}
	const release = state.release;
	if (!release || !release.downloadUrl || !release.assetName) {
		state = {
			...state,
			phase: 'error',
			error: `No downloadable release asset found for ${process.platform}/${process.arch}.`
		};
		return getUpdaterState();
	}

	const run = async (): Promise<UpdaterState> => {
		const targetDir = path.join(getUpdatesDir(), release.tag);
		const finalPath = path.join(targetDir, path.basename(release.assetName!));
		const tmpPath = `${finalPath}.part`;

		state = {
			...state,
			phase: 'downloading',
			downloadedBytes: 0,
			totalBytes: release.assetSize ?? 0,
			percent: 0,
			error: null
		};

		try {
			await fs.mkdir(targetDir, { recursive: true });
			const res = await fetch(release.downloadUrl!, {
				headers: {
					'User-Agent': `Astrolabe/${APP_VERSION}`
				}
			});

			if (!res.ok || !res.body) {
				throw new Error(`Failed to download update (HTTP ${res.status}).`);
			}

			const contentLength = Number.parseInt(res.headers.get('content-length') || '', 10);
			const totalBytes = Number.isFinite(contentLength) && contentLength > 0
				? contentLength
				: (release.assetSize ?? 0);

			state = { ...state, totalBytes };

			const writeStream = fsSync.createWriteStream(tmpPath);
			const reader = res.body.getReader();
			let downloaded = 0;

			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					if (value) {
						downloaded += value.byteLength;
						await new Promise<void>((resolve, reject) => {
							writeStream.write(value, (err) => (err ? reject(err) : resolve()));
						});
						const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0;
						state = {
							...state,
							downloadedBytes: downloaded,
							percent: pct
						};
					}
				}
				await new Promise<void>((resolve, reject) => {
					writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
				});
			} catch (streamErr) {
				writeStream.destroy();
				await fs.rm(tmpPath, { force: true }).catch(() => {});
				throw streamErr;
			}

			await fs.rename(tmpPath, finalPath);

			// Strip quarantine attribute immediately on macOS
			if (process.platform === 'darwin') {
				await new Promise<void>((resolve) => {
					const p = spawn('xattr', ['-dr', 'com.apple.quarantine', finalPath], {
						stdio: 'ignore'
					});
					p.on('error', () => resolve());
					p.on('close', () => resolve());
				});
			}

			state = {
				...state,
				phase: 'ready',
				stagedFilePath: finalPath,
				downloadedBytes: downloaded,
				totalBytes: totalBytes || downloaded,
				percent: 100,
				error: null
			};
			return getUpdaterState();
		} catch (err) {
			state = {
				...state,
				phase: 'error',
				error: err instanceof Error ? err.message : 'Failed to download update'
			};
			return getUpdaterState();
		} finally {
			activeDownloadPromise = null;
		}
	};

	activeDownloadPromise = run();
	return activeDownloadPromise;
}

export async function scheduleInstallOnClose(): Promise<UpdaterState> {
	if (!state.stagedFilePath || !state.release) {
		throw new Error('Download the update first before scheduling install on close.');
	}

	const pendingPath = getPendingScriptPath();
	await fs.mkdir(path.dirname(pendingPath), { recursive: true });

	const content =
		process.platform === 'win32'
			? buildWindowsInstallScript({
					stagedFile: state.stagedFilePath,
					relaunch: false,
					pendingMarkerPath: pendingPath
				})
			: buildUnixInstallScript({
					stagedFile: state.stagedFilePath,
					tag: state.release.tag,
					relaunch: false,
					pendingMarkerPath: pendingPath
				});

	await fs.writeFile(pendingPath, content, 'utf-8');
	if (process.platform !== 'win32') {
		await fs.chmod(pendingPath, 0o755);
	}

	state = {
		...state,
		installOnClose: true,
		error: null
	};
	return getUpdaterState();
}

export async function cancelInstallOnClose(): Promise<UpdaterState> {
	await fs.rm(getPendingScriptPath(), { force: true }).catch(() => {});
	state = {
		...state,
		installOnClose: false
	};
	return getUpdaterState();
}

export async function installUpdateNow(): Promise<UpdaterState> {
	if (!state.stagedFilePath || !state.release) {
		throw new Error('No downloaded update is ready to install.');
	}

	// Remove any pending-on-close script so Tauri's RunEvent::Exit doesn't double-run it
	const pendingPath = getPendingScriptPath();
	await fs.rm(pendingPath, { force: true }).catch(() => {});

	const runScriptName = process.platform === 'win32' ? 'run-install-now.ps1' : 'run-install-now.sh';
	const runScriptPath = path.join(getUpdatesDir(), runScriptName);
	await fs.mkdir(path.dirname(runScriptPath), { recursive: true });

	const content =
		process.platform === 'win32'
			? buildWindowsInstallScript({
					stagedFile: state.stagedFilePath,
					relaunch: true,
					pendingMarkerPath: runScriptPath
				})
			: buildUnixInstallScript({
					stagedFile: state.stagedFilePath,
					tag: state.release.tag,
					relaunch: true,
					waitForPid: process.pid,
					pendingMarkerPath: runScriptPath
				});

	await fs.writeFile(runScriptPath, content, 'utf-8');
	if (process.platform !== 'win32') {
		await fs.chmod(runScriptPath, 0o755);
	}

	state = {
		...state,
		phase: 'installing',
		installOnClose: false,
		error: null
	};

	const child =
		process.platform === 'win32'
			? spawn(
					'powershell.exe',
					['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', runScriptPath],
					{ detached: true, stdio: 'ignore' }
				)
			: spawn('/bin/bash', [runScriptPath], {
					detached: true,
					stdio: 'ignore'
				});

	child.unref();

	return getUpdaterState();
}
