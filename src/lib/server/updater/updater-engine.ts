import { spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { APP_VERSION } from '$lib/app-version';
import { getAppConfigDir } from '$lib/server/workspace/config';
import type { UpdaterInstallMethod, UpdaterReleaseInfo, UpdaterState } from '$lib/types/updater';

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

function hasDirEntryWithPrefix(dirPath: string, prefixes: string[]): boolean {
	try {
		const entries = fsSync.readdirSync(dirPath);
		return entries.some((name) => prefixes.some((p) => name.startsWith(p)));
	} catch {
		return false;
	}
}

function detectInstallMethod(): UpdaterInstallMethod {
	if (!isDesktopRuntime()) return 'server';
	if (process.platform === 'darwin') return 'macos-dmg';
	if (process.platform === 'win32') return 'windows-installer';

	// Linux: check AppImage first, then pacman (Arch PKGBUILD), Portage (Gentoo ebuild), or .deb
	if (process.env.APPIMAGE?.trim()) {
		return 'linux-appimage';
	}
	if (hasDirEntryWithPrefix('/var/lib/pacman/local', ['astrolabe-bin-', 'astrolabe-'])) {
		return 'arch-pkgbuild';
	}
	if (hasDirEntryWithPrefix('/var/db/pkg/app-misc', ['astrolabe-bin-', 'astrolabe-'])) {
		return 'gentoo-ebuild';
	}
	return 'linux-deb';
}

function isPackageManagedMethod(method: UpdaterInstallMethod): boolean {
	return method === 'arch-pkgbuild' || method === 'gentoo-ebuild' || method === 'linux-deb';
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

function selectPlatformAsset(assets: GitHubAsset[], installMethod: UpdaterInstallMethod): GitHubAsset | null {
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
		if (isPackageManagedMethod(installMethod)) {
			return findMatch(new RegExp(`_${pkgArch}\\.deb$`, 'i')) ?? findMatch(/\.deb$/i);
		}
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
	pendingMarkerPath: string;
}): string {
	const staged = shellQuote(opts.stagedFile);
	const stagedDir = shellQuote(path.dirname(opts.stagedFile));
	const marker = shellQuote(opts.pendingMarkerPath);
	const updatesDir = shellQuote(getUpdatesDir());
	const logFile = shellQuote(path.join(getUpdatesDir(), 'install.log'));
	const appName = shellQuote(APP_NAME);
	const relaunchFlag = opts.relaunch ? '1' : '0';

	if (process.platform === 'darwin') {
		return `#!/usr/bin/env bash
set -euo pipefail

UPDATES_DIR=${updatesDir}
LOG_FILE=${logFile}
LOCK_DIR="\${UPDATES_DIR}/install.lock"
STAGED_DMG=${staged}
STAGED_DIR=${stagedDir}
PENDING_SCRIPT=${marker}
APP_NAME=${appName}
RELAUNCH=${relaunchFlag}
MOUNT_POINT=""

mkdir -p "$UPDATES_DIR"
exec >>"$LOG_FILE" 2>&1
echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Starting macOS update (relaunch=$RELAUNCH)..."

# Atomic lock so RunEvent::Exit and fallback cannot run concurrently
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  echo "Another update install is already running; exiting."
  exit 0
fi

cleanup() {
  if [ -n "$MOUNT_POINT" ] && [ -d "$MOUNT_POINT" ]; then
    hdiutil detach "$MOUNT_POINT" -quiet 2>/dev/null || hdiutil detach "$MOUNT_POINT" -force -quiet 2>/dev/null || true
    rmdir "$MOUNT_POINT" 2>/dev/null || true
  fi
  rm -rf "$LOCK_DIR" 2>/dev/null || true
  rm -f "$PENDING_SCRIPT" 2>/dev/null || true
}
trap cleanup EXIT

if [ ! -f "$STAGED_DMG" ]; then
  echo "Staged DMG not found at $STAGED_DMG; nothing to install."
  exit 0
fi

# Wait briefly for Tauri/sidecar to finish exiting cleanly
for _ in $(seq 1 12); do
  if ! pgrep -x "$APP_NAME" >/dev/null 2>&1 && ! pgrep -x "astrolabe-desktop" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

if [ "$RELAUNCH" = "1" ]; then
  if pgrep -x "$APP_NAME" >/dev/null 2>&1 || pgrep -x "astrolabe-desktop" >/dev/null 2>&1; then
    echo "Stopping running $APP_NAME..."
    pkill -TERM -x "$APP_NAME" 2>/dev/null || true
    pkill -TERM -x "astrolabe-desktop" 2>/dev/null || true
    pkill -TERM -x "astrolabe-server" 2>/dev/null || true
    sleep 0.5
    pkill -KILL -x "$APP_NAME" 2>/dev/null || true
    pkill -KILL -x "astrolabe-desktop" 2>/dev/null || true
    pkill -KILL -x "astrolabe-server" 2>/dev/null || true
  fi
else
  pkill -TERM -x "astrolabe-server" 2>/dev/null || true
fi

MOUNT_POINT="$(mktemp -d)"
xattr -dr com.apple.quarantine "$STAGED_DMG" 2>/dev/null || true
hdiutil attach "$STAGED_DMG" -mountpoint "$MOUNT_POINT" -nobrowse -quiet </dev/null

SRC_APP="\${MOUNT_POINT}/\${APP_NAME}.app"
if [ ! -d "$SRC_APP" ]; then
  SRC_APP="$(find "$MOUNT_POINT" -maxdepth 2 -name "*.app" -print -quit || true)"
fi
if [ -z "$SRC_APP" ] || [ ! -d "$SRC_APP" ]; then
  echo "Error: Could not find .app bundle inside mounted DMG."
  exit 1
fi

DEST_APP="/Applications/\${APP_NAME}.app"
echo "Installing $SRC_APP -> $DEST_APP..."

if [ -w "/Applications" ]; then
  rm -rf "$DEST_APP"
  cp -R "$SRC_APP" "$DEST_APP"
  xattr -cr "$DEST_APP" 2>/dev/null || true
  chmod +x "\${DEST_APP}/Contents/MacOS/"* 2>/dev/null || true
  if command -v codesign >/dev/null 2>&1; then
    codesign --force --deep --sign - "$DEST_APP" 2>/dev/null || true
  fi
else
  osascript -e "do shell script \\"rm -rf '$DEST_APP' && cp -R '$SRC_APP' '$DEST_APP' && xattr -cr '$DEST_APP' && chmod +x '$DEST_APP/Contents/MacOS/'* && codesign --force --deep --sign - '$DEST_APP'\\" with administrator privileges"
fi

rm -rf "$STAGED_DIR" 2>/dev/null || true
echo "Update installed successfully."

if [ "$RELAUNCH" = "1" ]; then
  echo "Relaunching $DEST_APP..."
  open "$DEST_APP"
fi
`;
	}

	// Linux AppImage update (matching scripts/install.sh, respecting $APPIMAGE if launched as an AppImage)
	const explicitTargetBin = process.env.APPIMAGE?.trim()
		? shellQuote(process.env.APPIMAGE.trim())
		: '""';

	return `#!/usr/bin/env bash
set -euo pipefail

UPDATES_DIR=${updatesDir}
LOG_FILE=${logFile}
LOCK_DIR="\${UPDATES_DIR}/install.lock"
STAGED_FILE=${staged}
STAGED_DIR=${stagedDir}
PENDING_SCRIPT=${marker}
APP_NAME=${appName}
RELAUNCH=${relaunchFlag}
EXPLICIT_TARGET=${explicitTargetBin}

mkdir -p "$UPDATES_DIR"
exec >>"$LOG_FILE" 2>&1
echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Starting Linux update (relaunch=$RELAUNCH)..."

if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  echo "Another update install is already running; exiting."
  exit 0
fi

cleanup() {
  rm -rf "$LOCK_DIR" 2>/dev/null || true
  rm -f "$PENDING_SCRIPT" 2>/dev/null || true
}
trap cleanup EXIT

if [ ! -f "$STAGED_FILE" ]; then
  echo "Staged file not found at $STAGED_FILE; nothing to install."
  exit 0
fi

# Wait briefly for Tauri/sidecar to finish exiting cleanly
for _ in $(seq 1 12); do
  if ! pgrep -x "astrolabe-desktop" >/dev/null 2>&1 && ! pgrep -x "astrolabe-server" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

if [ "$RELAUNCH" = "1" ]; then
  pkill -TERM -x "astrolabe-desktop" 2>/dev/null || true
  pkill -TERM -x "astrolabe-server" 2>/dev/null || true
  sleep 0.5
  pkill -KILL -x "astrolabe-desktop" 2>/dev/null || true
  pkill -KILL -x "astrolabe-server" 2>/dev/null || true
else
  pkill -TERM -x "astrolabe-server" 2>/dev/null || true
fi

INSTALL_DIR="\${HOME}/.local/bin"
DESKTOP_DIR="\${HOME}/.local/share/applications"
TARGET_BIN="\${EXPLICIT_TARGET:-\${INSTALL_DIR}/astrolabe}"
mkdir -p "$(dirname "$TARGET_BIN")" "$DESKTOP_DIR"

# Stage next to TARGET_BIN before atomic rename to avoid EXDEV / ETXTBSY
TMP_TARGET="\${TARGET_BIN}.new"
cp -f "$STAGED_FILE" "$TMP_TARGET"
chmod +x "$TMP_TARGET"
mv -f "$TMP_TARGET" "$TARGET_BIN"
rm -rf "$STAGED_DIR" 2>/dev/null || true

cat > "\${DESKTOP_DIR}/astrolabe.desktop" <<EOF
[Desktop Entry]
Name=\${APP_NAME}
Exec=\${TARGET_BIN} %U
Type=Application
Categories=Development;Utility;
Terminal=false
EOF

echo "Linux update installed to $TARGET_BIN."

if [ "$RELAUNCH" = "1" ]; then
  echo "Relaunching $TARGET_BIN..."
  nohup "$TARGET_BIN" </dev/null >/dev/null 2>&1 &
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
	const updatesDir = psQuote(getUpdatesDir());
	const logFile = psQuote(path.join(getUpdatesDir(), 'install.log'));
	const relaunchBool = opts.relaunch ? '$true' : '$false';
	return `$ErrorActionPreference = "Stop"
$updatesDir = ${updatesDir}
$logFile = ${logFile}
$lockDir = Join-Path $updatesDir "install.lock"
$stagedFile = ${staged}
$stagedDir = ${stagedDir}
$pendingScript = ${marker}
$relaunch = ${relaunchBool}

New-Item -ItemType Directory -Path $updatesDir -Force | Out-Null
function Write-Log([string]$msg) {
    $ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    Add-Content -Path $logFile -Value "[$ts] $msg" -ErrorAction SilentlyContinue
}

# Lock with stale-PID recovery so RunEvent::Exit and fallback cannot run concurrently
$lockMarker = Join-Path $lockDir "pid"
try {
    if (Test-Path $lockMarker) {
        $oldPid = (Get-Content -Path $lockMarker -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($oldPid -and (Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue)) {
            Write-Log "Another update install is already running (pid=$oldPid); exiting."
            exit 0
        }
        Write-Log "Reclaiming stale update lock (pid=$oldPid)."
        Remove-Item -Path $lockDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    [System.IO.Directory]::CreateDirectory($lockDir) | Out-Null
    Set-Content -Path $lockMarker -Value $PID
} catch {
    Write-Log "Failed to acquire update lock: $($_.Exception.Message)"
    exit 0
}

try {
    Write-Log "Starting Windows update (relaunch=$relaunch)..."
    if (-not (Test-Path $stagedFile)) {
        Write-Log "Staged installer not found at $stagedFile; exiting."
        exit 0
    }

    $procNames = @("Astrolabe", "astrolabe-desktop", "astrolabe-server")
    # Wait up to 4s for Tauri/sidecar to finish exiting cleanly
    for ($i = 0; $i -lt 16; $i++) {
        $alive = $procNames | ForEach-Object { Get-Process -Name $_ -ErrorAction SilentlyContinue }
        if (-not $alive) { break }
        Start-Sleep -Milliseconds 250
    }

    foreach ($proc in $procNames) {
        Get-Process -Name $proc -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500

    Write-Log "Running silent installer: $stagedFile"
    if ($stagedFile -match '\\.msi$') {
        $inst = Start-Process -FilePath "msiexec.exe" -ArgumentList @("/i", "\`"$stagedFile\`"", "/qn", "/norestart") -Wait -PassThru
    } else {
        $inst = Start-Process -FilePath $stagedFile -ArgumentList @("/S") -Wait -PassThru
    }
    Write-Log "Installer finished with exit code $($inst.ExitCode)."

    if ($relaunch) {
        $exeNames = @("astrolabe-desktop.exe", "Astrolabe.exe")
        $roots = @(
            (Join-Path $env:LOCALAPPDATA "Astrolabe"),
            (Join-Path $env:LOCALAPPDATA "Programs\\Astrolabe"),
            (Join-Path $env:ProgramFiles "Astrolabe"),
            (Join-Path \${env:ProgramFiles(x86)} "Astrolabe")
        )
        $exe = $null
        foreach ($r in $roots) {
            if (-not $r) { continue }
            foreach ($name in $exeNames) {
                $candidate = Join-Path $r $name
                if (Test-Path $candidate) {
                    $exe = $candidate
                    break
                }
            }
            if ($exe) { break }
        }
        if ($exe) {
            Write-Log "Relaunching $exe..."
            Start-Process -FilePath $exe
        } else {
            Write-Log "Could not locate Astrolabe executable to relaunch."
        }
    }
} catch {
    Write-Log "Update failed: $($_.Exception.Message)"
} finally {
    Remove-Item -Path $stagedDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $lockDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $pendingScript -Force -ErrorAction SilentlyContinue
}
`;
}

const detectedInstallMethod = detectInstallMethod();

let state: UpdaterState = {
	phase: 'idle',
	currentVersion: APP_VERSION,
	platform: process.platform,
	arch: process.arch,
	isDesktopApp: isDesktopRuntime(),
	packageManaged: isPackageManagedMethod(detectedInstallMethod),
	installMethod: detectedInstallMethod,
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
		const asset = selectPlatformAsset(assets, state.installMethod);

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

		state = {
			...state,
			phase: stagedPath ? 'ready' : 'available',
			release,
			stagedFilePath: stagedPath,
			downloadedBytes: stagedPath ? (release.assetSize ?? 0) : 0,
			totalBytes: release.assetSize ?? 0,
			percent: stagedPath ? 100 : 0,
			installOnClose: Boolean(stagedPath),
			checkedAt,
			error: null
		};
		if (stagedPath && !fsSync.existsSync(getPendingScriptPath())) {
			await writePendingInstallScript(stagedPath, release.tag, false);
		}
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
	if (state.packageManaged) {
		const hint =
			state.installMethod === 'arch-pkgbuild'
				? 'Update via the Arch PKGBUILD (makepkg -si).'
				: state.installMethod === 'gentoo-ebuild'
					? 'Update via the Gentoo ebuild (emerge -av app-misc/astrolabe-bin).'
					: 'Update via the .deb installer (install.sh --deb).';
		throw new Error(`Astrolabe is managed by your system package manager. ${hint}`);
	}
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

			// Default to installing automatically when the user closes the app
			await writePendingInstallScript(finalPath, release.tag, false);

			state = {
				...state,
				phase: 'ready',
				stagedFilePath: finalPath,
				downloadedBytes: downloaded,
				totalBytes: totalBytes || downloaded,
				percent: 100,
				installOnClose: true,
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

async function writePendingInstallScript(
	stagedFile: string,
	tag: string,
	relaunch: boolean
): Promise<string> {
	const pendingPath = getPendingScriptPath();
	await fs.mkdir(path.dirname(pendingPath), { recursive: true });

	const content =
		process.platform === 'win32'
			? buildWindowsInstallScript({
					stagedFile,
					relaunch,
					pendingMarkerPath: pendingPath
				})
			: buildUnixInstallScript({
					stagedFile,
					tag,
					relaunch,
					pendingMarkerPath: pendingPath
				});

	await fs.writeFile(pendingPath, content, 'utf-8');
	if (process.platform !== 'win32') {
		await fs.chmod(pendingPath, 0o755);
	}
	return pendingPath;
}

function spawnDetachedInstallScript(scriptPath: string): void {
	const child =
		process.platform === 'win32'
			? spawn(
					'powershell.exe',
					['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
					{ detached: true, stdio: 'ignore', windowsHide: true }
				)
			: spawn('/bin/bash', [scriptPath], {
					detached: true,
					stdio: 'ignore'
				});
	child.unref();
}

export async function installUpdateNow(): Promise<UpdaterState> {
	if (!state.stagedFilePath || !state.release) {
		throw new Error('No downloaded update is ready to install.');
	}

	const pendingPath = await writePendingInstallScript(
		state.stagedFilePath,
		state.release.tag,
		true
	);

	state = {
		...state,
		phase: 'installing',
		installOnClose: true,
		error: null
	};

	if (isDesktopRuntime()) {
		// Ask Tauri wrapper to exit cleanly so RunEvent::Exit launches pending-install.sh;
		// also schedule a fallback detached spawn in case an older Tauri binary doesn't handle QUIT_FOR_UPDATE.
		setTimeout(() => {
			console.log('QUIT_FOR_UPDATE');
		}, 120);
		setTimeout(() => {
			if (fsSync.existsSync(pendingPath)) {
				spawnDetachedInstallScript(pendingPath);
			}
		}, 1200);
	} else {
		spawnDetachedInstallScript(pendingPath);
	}

	return getUpdaterState();
}
