import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2';
import { sshTunnelProvider } from '$lib/server/tunnel/ssh';
import type {
	SshConnection,
	SyncCompareResponse,
	SyncCustomMasterPayload,
	SyncFileSnapshot,
	SyncFileTargetBefore,
	SyncFsEntry,
	SyncPushResponse,
	SyncPushTargetResult,
	SyncStreamEvent,
	SyncTarget,
	SyncTargetSummary,
	SyncWorkspace
} from '$lib/types/workspace';

export interface SyncDriver {
	compare(
		workspace: SyncWorkspace,
		masterTargetId: string,
		compareTargetId: string,
		currentDir: string,
		selectedPath: string,
		sshConnections: SshConnection[],
		jumpPath?: string
	): Promise<SyncCompareResponse>;

	sync(
		workspace: SyncWorkspace,
		masterTargetId: string,
		selectedPaths: string | string[],
		sshConnections: SshConnection[],
		onEvent?: (event: SyncStreamEvent) => void,
		customMaster?: SyncCustomMasterPayload
	): Promise<SyncPushResponse>;

	revert(
		workspace: SyncWorkspace,
		targetIds: string[],
		fileSnapshots: SyncFileSnapshot[],
		sshConnections: SshConnection[]
	): Promise<SyncPushResponse>;

	listDir(
		workspace: SyncWorkspace,
		masterTargetId: string,
		dirPath: string,
		sshConnections: SshConnection[]
	): Promise<{
		dir: string;
		entries: Array<{ name: string; path: string; type: 'directory' | 'file' }>;
		error?: string;
	}>;
}

const MAX_COMPARE_BYTES = 2 * 1024 * 1024;
const FILE_READ_CONCURRENCY = 3;

function normalizeRelPath(raw: string): string {
	const cleaned = raw
		.replace(/\\/g, '/')
		.replace(/^\/+|\/+$/g, '')
		.replace(/\/+/g, '/');
	if (!cleaned || cleaned === '.') return '';
	const parts = cleaned.split('/').filter((p) => p && p !== '.' && p !== '..');
	return parts.join('/');
}

function normalizeWorkingDirRaw(dir: string): string {
	const cleaned = dir.trim().replace(/\\/g, '/').replace(/\/+$/, '');
	return cleaned || '/';
}

function joinRemote(baseDir: string, relPath: string): string {
	if (!relPath) return baseDir;
	return path.posix.join(baseDir, relPath);
}

function isSftpNotFound(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	const code = (err as Error & { code?: number | string }).code;
	if (code === 2 || code === 'ENOENT') return true;
	const msg = err.message.toLowerCase();
	return msg.includes('no such file') || msg.includes('not found') || msg.includes('enoent');
}

function isBinaryBuffer(buf: Buffer): boolean {
	const len = Math.min(buf.length, 4096);
	for (let i = 0; i < len; i++) {
		if (buf[i] === 0) return true;
	}
	return false;
}

function formatErrorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err || 'Unknown SFTP error');
}

function sftpRealpath(sftp: SFTPWrapper, remotePath: string): Promise<string> {
	return new Promise((resolve, reject) => {
		sftp.realpath(remotePath, (err, absPath) => {
			if (err) reject(err);
			else resolve(absPath);
		});
	});
}

function sftpReaddir(sftp: SFTPWrapper, remotePath: string): Promise<FileEntryWithStats[]> {
	return new Promise((resolve, reject) => {
		sftp.readdir(remotePath, (err, list) => {
			if (err) reject(err);
			else resolve(list ?? []);
		});
	});
}

function sftpUnlink(sftp: SFTPWrapper, remotePath: string): Promise<void> {
	return new Promise((resolve, reject) => {
		sftp.unlink(remotePath, (err) => {
			if (err && !isSftpNotFound(err)) reject(err);
			else resolve();
		});
	});
}

function sftpStat(sftp: SFTPWrapper, remotePath: string): Promise<Stats | null> {
	return new Promise((resolve, reject) => {
		sftp.stat(remotePath, (err, stats) => {
			if (err) {
				if (isSftpNotFound(err)) {
					resolve(null);
					return;
				}
				reject(err);
				return;
			}
			resolve(stats);
		});
	});
}

function sftpReadFile(sftp: SFTPWrapper, remotePath: string): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		sftp.readFile(remotePath, (err, data) => {
			if (err) reject(err);
			else resolve(data);
		});
	});
}

function sftpWriteFile(sftp: SFTPWrapper, remotePath: string, data: Buffer): Promise<void> {
	return new Promise((resolve, reject) => {
		sftp.writeFile(remotePath, data, (err) => {
			if (err) reject(err);
			else resolve();
		});
	});
}

function sftpMkdir(sftp: SFTPWrapper, remotePath: string): Promise<void> {
	return new Promise((resolve, reject) => {
		sftp.mkdir(remotePath, (err) => {
			if (err) reject(err);
			else resolve();
		});
	});
}

async function resolveWorkingDir(sftp: SFTPWrapper, rawDir: string): Promise<string> {
	const cleaned = normalizeWorkingDirRaw(rawDir);
	if (cleaned === '~') {
		return sftpRealpath(sftp, '.');
	}
	if (cleaned.startsWith('~/')) {
		const home = await sftpRealpath(sftp, '.');
		return path.posix.join(home, cleaned.slice(2));
	}
	return path.posix.normalize(cleaned);
}

function formatPreviewBuffer(buf: Buffer): string {
	if (isBinaryBuffer(buf)) {
		return `[Binary file — ${buf.length} bytes]`;
	}
	return buf.toString('utf-8');
}

function resolveLocalWorkingDir(rawDir: string): string {
	const trimmed = rawDir.trim();
	if (trimmed === '~') return os.homedir();
	if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
		return path.resolve(os.homedir(), trimmed.slice(2));
	}
	return path.resolve(trimmed);
}

interface TargetFsStat {
	isDirectory(): boolean;
	isFile(): boolean;
	size: number;
	mtimeSec: number;
}

interface TargetFsDirEntry {
	filename: string;
	isDirectory: boolean;
	isFile: boolean;
	isSymbolicLink: boolean;
	size: number;
	mtimeSec: number;
}

interface TargetFs {
	cacheKey: string;
	displayHost: string;
	resolveWorkingDir(rawDir: string): Promise<string>;
	join(baseDir: string, relPath: string): string;
	dirname(absPath: string): string;
	normalize(absPath: string): string;
	stat(absPath: string): Promise<TargetFsStat | null>;
	readdir(absPath: string): Promise<TargetFsDirEntry[]>;
	readFile(absPath: string): Promise<Buffer>;
	writeFile(absPath: string, data: Buffer): Promise<void>;
	unlink(absPath: string): Promise<void>;
	mkdir(absPath: string): Promise<void>;
}

const localTargetFs: TargetFs = {
	cacheKey: '__local__',
	displayHost: 'local filesystem',
	async resolveWorkingDir(rawDir: string): Promise<string> {
		return resolveLocalWorkingDir(rawDir);
	},
	join(baseDir: string, relPath: string): string {
		if (!relPath) return baseDir;
		return path.join(baseDir, ...relPath.split('/'));
	},
	dirname(absPath: string): string {
		return path.dirname(absPath);
	},
	normalize(absPath: string): string {
		return path.normalize(absPath);
	},
	async stat(absPath: string): Promise<TargetFsStat | null> {
		try {
			const st = await fs.stat(absPath);
			return {
				isDirectory: () => st.isDirectory(),
				isFile: () => st.isFile(),
				size: st.size,
				mtimeSec: Math.floor(st.mtimeMs / 1000)
			};
		} catch (err) {
			if (isSftpNotFound(err)) return null;
			throw err;
		}
	},
	async readdir(absPath: string): Promise<TargetFsDirEntry[]> {
		const entries = await fs.readdir(absPath, { withFileTypes: true });
		const out: TargetFsDirEntry[] = [];
		for (const item of entries) {
			const full = path.join(absPath, item.name);
			let isDir = item.isDirectory();
			let isFile = item.isFile();
			const isSym = item.isSymbolicLink();
			let size = 0;
			let mtimeSec = 0;
			try {
				const st = await fs.stat(full);
				isDir = st.isDirectory();
				isFile = st.isFile();
				size = st.size;
				mtimeSec = Math.floor(st.mtimeMs / 1000);
			} catch {
				// Broken symlink or unreadable entry — keep dirent flags
			}
			out.push({
				filename: item.name,
				isDirectory: isDir,
				isFile,
				isSymbolicLink: isSym,
				size,
				mtimeSec
			});
		}
		return out;
	},
	async readFile(absPath: string): Promise<Buffer> {
		return fs.readFile(absPath);
	},
	async writeFile(absPath: string, data: Buffer): Promise<void> {
		await fs.writeFile(absPath, data);
	},
	async unlink(absPath: string): Promise<void> {
		try {
			await fs.unlink(absPath);
		} catch (err) {
			if (!isSftpNotFound(err)) throw err;
		}
	},
	async mkdir(absPath: string): Promise<void> {
		await fs.mkdir(absPath);
	}
};

function createSftpTargetFs(sftp: SFTPWrapper, ssh: SshConnection): TargetFs {
	return {
		cacheKey: ssh.id,
		displayHost: ssh.name || ssh.host || ssh.id,
		resolveWorkingDir(rawDir: string): Promise<string> {
			return resolveWorkingDir(sftp, rawDir);
		},
		join(baseDir: string, relPath: string): string {
			return joinRemote(baseDir, relPath);
		},
		dirname(absPath: string): string {
			return path.posix.dirname(absPath);
		},
		normalize(absPath: string): string {
			return path.posix.normalize(absPath);
		},
		async stat(absPath: string): Promise<TargetFsStat | null> {
			const st = await sftpStat(sftp, absPath);
			if (!st) return null;
			return {
				isDirectory: () => st.isDirectory(),
				isFile: () => st.isFile(),
				size: st.size ?? 0,
				mtimeSec: st.mtime ?? 0
			};
		},
		async readdir(absPath: string): Promise<TargetFsDirEntry[]> {
			const list = await sftpReaddir(sftp, absPath);
			return list.map((item) => ({
				filename: item.filename,
				isDirectory: item.attrs.isDirectory(),
				isFile: item.attrs.isFile(),
				isSymbolicLink: item.attrs.isSymbolicLink(),
				size: item.attrs.size ?? 0,
				mtimeSec: item.attrs.mtime ?? 0
			}));
		},
		readFile(absPath: string): Promise<Buffer> {
			return sftpReadFile(sftp, absPath);
		},
		writeFile(absPath: string, data: Buffer): Promise<void> {
			return sftpWriteFile(sftp, absPath, data);
		},
		unlink(absPath: string): Promise<void> {
			return sftpUnlink(sftp, absPath);
		},
		mkdir(absPath: string): Promise<void> {
			return sftpMkdir(sftp, absPath);
		}
	};
}

type ResolvedTargetEndpoint = { kind: 'local' } | { kind: 'ssh'; ssh: SshConnection };

async function withTargetFs<T>(
	endpoint: ResolvedTargetEndpoint,
	fn: (tfs: TargetFs) => Promise<T>,
	timeoutMs: number,
	sshConnections: SshConnection[]
): Promise<T> {
	if (endpoint.kind === 'local') {
		return fn(localTargetFs);
	}
	return sshTunnelProvider.withSftp(
		endpoint.ssh,
		(sftp) => fn(createSftpTargetFs(sftp, endpoint.ssh)),
		timeoutMs,
		sshConnections
	);
}

function targetDisplayLabel(target: SyncTarget): string {
	return target.label || target.workingDir;
}

function validateTarget(
	target: SyncTarget,
	sshMap: Map<string, SshConnection>
): { endpoint?: ResolvedTargetEndpoint; error?: string } {
	const label = targetDisplayLabel(target);
	if (target.type === 'local') {
		if (!target.workingDir?.trim()) {
			return { error: i18n.srv_sync_target_no_folder({ label }) };
		}
		return { endpoint: { kind: 'local' } };
	}
	if (!target.connectionId) {
		return { error: i18n.srv_sync_target_no_ssh({ label }) };
	}
	const ssh = sshMap.get(target.connectionId);
	if (!ssh) {
		return { error: i18n.srv_sync_target_ssh_not_found({ id: target.connectionId, label }) };
	}
	if (!ssh.host?.trim()) {
		return { error: i18n.srv_ssh_no_host({ name: ssh.name || ssh.id }) };
	}
	if (!target.workingDir?.trim()) {
		return { error: i18n.srv_sync_target_no_dir({ label }) };
	}
	return { endpoint: { kind: 'ssh', ssh } };
}

async function mapConcurrent<T, R>(
	items: T[],
	concurrency: number,
	fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
	if (items.length === 0) return [];
	const results = new Array<R>(items.length);
	let cursor = 0;

	const worker = async () => {
		while (true) {
			const idx = cursor++;
			if (idx >= items.length) break;
			results[idx] = await fn(items[idx], idx);
		}
	};

	const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
	await Promise.all(workers);
	return results;
}

class SftpSyncDriver implements SyncDriver {
	async compare(
		workspace: SyncWorkspace,
		masterTargetId: string,
		compareTargetId: string,
		currentDir: string,
		selectedPath: string,
		sshConnections: SshConnection[],
		jumpPath?: string
	): Promise<SyncCompareResponse> {
		const masterTarget =
			workspace.targets.find((t) => t.id === masterTargetId) ?? workspace.targets[0];
		if (!masterTarget) {
			return {
				relativePath: '',
				resolvedDir: '',
				entryType: 'directory',
				masterTargetId: '',
				compareTargetId: '',
				targetExists: true,
				targetSummaries: [],
				masterEntries: []
			};
		}

		const otherTargets = workspace.targets.filter((t) => t.id !== masterTarget.id);
		const resolvedCompareTarget =
			workspace.targets.find((t) => t.id === compareTargetId && t.id !== masterTarget.id) ??
			otherTargets[0] ??
			masterTarget;

		let normDir = normalizeRelPath(currentDir);
		let normSelected = normalizeRelPath(selectedPath);
		const hasJump = jumpPath !== undefined;
		const normJump = hasJump ? normalizeRelPath(jumpPath) : '';

		const sshMap = new Map(sshConnections.map((c) => [c.id, c]));
		const masterCheck = validateTarget(masterTarget, sshMap);
		if (!masterCheck.endpoint) {
			return {
				relativePath: normDir,
				resolvedDir: normDir,
				entryType: 'directory',
				masterTargetId: masterTarget.id,
				compareTargetId: resolvedCompareTarget.id,
				targetExists: false,
				targetSummaries: [],
				masterEntries: [],
				error: masterCheck.error
			};
		}

		try {
			// Single call (pooled SFTP or local fs) to list Master's currentDir & optionally read Master's selected file
			const masterResult = await withTargetFs(
				masterCheck.endpoint,
				async (tfs) => {
					const baseDir = await tfs.resolveWorkingDir(masterTarget.workingDir);
					let effectiveDir = normDir;
					let effectiveSelected = normSelected;

					if (hasJump) {
						if (!normJump) {
							effectiveDir = '';
							effectiveSelected = '';
						} else {
							const jumpAbs = tfs.join(baseDir, normJump);
							const jumpStat = await tfs.stat(jumpAbs);
							if (!jumpStat) {
								throw new Error(
									`Path "${jumpAbs}" does not exist on ${tfs.displayHost}.`
								);
							}
							if (jumpStat.isDirectory()) {
								effectiveDir = normJump;
								effectiveSelected = normJump;
							} else if (jumpStat.isFile()) {
								const parentDir = path.posix.dirname(normJump);
								effectiveDir = parentDir === '.' ? '' : parentDir;
								effectiveSelected = normJump;
							} else {
								throw new Error(i18n.srv_sync_path_not_file_dir({ path: jumpAbs }));
							}
						}
					}

					const listAbsDir = tfs.join(baseDir, effectiveDir);
					const dirStat = await tfs.stat(listAbsDir);
					if (!dirStat) {
						throw new Error(
							`Master directory "${listAbsDir}" does not exist on ${tfs.displayHost}.`
						);
					}
					if (!dirStat.isDirectory()) {
						throw new Error(i18n.srv_sync_master_not_dir({ path: listAbsDir }));
					}

					const rawList = await tfs.readdir(listAbsDir);
					const masterEntries: SyncFsEntry[] = [];

					for (const item of rawList) {
						if (item.filename === '.' || item.filename === '..') continue;
						const relPath = effectiveDir ? `${effectiveDir}/${item.filename}` : item.filename;
						let isDir = item.isDirectory;
						let size = item.size;
						let mtimeSec = item.mtimeSec;

						if (item.isSymbolicLink && masterCheck.endpoint!.kind === 'ssh') {
							const followed = await tfs.stat(tfs.join(listAbsDir, item.filename));
							if (followed) {
								isDir = followed.isDirectory();
								size = followed.size;
								mtimeSec = followed.mtimeSec;
							}
						}

						masterEntries.push({
							path: relPath,
							name: item.filename,
							type: isDir ? 'directory' : 'file',
							size: isDir ? 0 : size,
							modifiedAt: mtimeSec ? new Date(mtimeSec * 1000).toISOString() : ''
						});
					}

					masterEntries.sort((a, b) => {
						if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
						return a.name.localeCompare(b.name);
					});

					// Only check selectedPath if it points to a file
					let isFile = false;
					let masterFileBuf: Buffer | null = null;
					let masterFileTooLarge = false;
					let masterFileSize = 0;

					if (effectiveSelected && effectiveSelected !== effectiveDir) {
						const matchedEntry = masterEntries.find((e) => e.path === effectiveSelected);
						if (matchedEntry) {
							isFile = matchedEntry.type === 'file';
							masterFileSize = matchedEntry.size;
						} else {
							const selStat = await tfs.stat(tfs.join(baseDir, effectiveSelected));
							if (selStat && selStat.isFile()) {
								isFile = true;
								masterFileSize = selStat.size;
							}
						}
					}

					if (isFile) {
						const selAbs = tfs.join(baseDir, effectiveSelected);
						if (masterFileSize > MAX_COMPARE_BYTES) {
							masterFileTooLarge = true;
						} else {
							const buf = await tfs.readFile(selAbs);
							masterFileSize = buf.length;
							if (buf.length > MAX_COMPARE_BYTES) {
								masterFileTooLarge = true;
							} else {
								masterFileBuf = buf;
							}
						}
					}

					return {
						resolvedDir: effectiveDir,
						resolvedSelected: effectiveSelected,
						masterEntries,
						isFile,
						masterFileBuf,
						masterFileTooLarge,
						masterFileSize
					};
				},
				12000,
				sshConnections
			);

			normDir = masterResult.resolvedDir;
			normSelected = masterResult.resolvedSelected;

			// When browsing directories, do NOT touch other target servers
			if (!masterResult.isFile) {
				return {
					relativePath: normDir,
					resolvedDir: normDir,
					entryType: 'directory',
					masterTargetId: masterTarget.id,
					compareTargetId: resolvedCompareTarget.id,
					targetExists: true,
					targetSummaries: [],
					masterEntries: masterResult.masterEntries
				};
			}

			const effectivePath = normSelected;
			const masterFileContent = masterResult.masterFileTooLarge
				? `[File exceeds 2 MB preview limit (${masterResult.masterFileSize} bytes) — sync transfers full bytes]`
				: masterResult.masterFileBuf
					? formatPreviewBuffer(masterResult.masterFileBuf)
					: '';

			let compareTargetExists = false;
			let compareTargetType: 'file' | 'directory' | undefined;
			let compareTargetFileContent: string | undefined;

			// Compare single selected file across targets concurrently, reusing pooled SSH+SFTP sessions per connectionId
			const targetSummaries: SyncTargetSummary[] = await Promise.all(
				workspace.targets.map(async (target): Promise<SyncTargetSummary> => {
					if (target.id === masterTarget.id) {
						return {
							targetId: target.id,
							exists: true,
							status: 'master'
						};
					}

					const isActiveCompare = target.id === resolvedCompareTarget.id;
					const targetCheck = validateTarget(target, sshMap);
					if (!targetCheck.endpoint) {
						if (isActiveCompare) {
							compareTargetExists = false;
						}
						return {
							targetId: target.id,
							exists: false,
							status: 'missing'
						};
					}

					try {
						return await withTargetFs(
							targetCheck.endpoint,
							async (tfs) => {
								const baseDir = await tfs.resolveWorkingDir(target.workingDir);
								const absFile = tfs.join(baseDir, effectivePath);
								const st = await tfs.stat(absFile);
								if (!st) {
									if (isActiveCompare) {
										compareTargetExists = false;
									}
									return {
										targetId: target.id,
										exists: false,
										status: 'missing'
									};
								}

								if (st.isDirectory()) {
									if (isActiveCompare) {
										compareTargetExists = true;
										compareTargetType = 'directory';
									}
									return {
										targetId: target.id,
										exists: true,
										status: 'different'
									};
								}

								const targetSize = st.size;

								// Fast path for non-active targets: size mismatch proves difference without downloading bytes
								if (!isActiveCompare && targetSize !== masterResult.masterFileSize) {
									return {
										targetId: target.id,
										exists: true,
										status: 'different'
									};
								}

								if (targetSize > MAX_COMPARE_BYTES || masterResult.masterFileTooLarge) {
									const sameSize = targetSize === masterResult.masterFileSize;
									if (isActiveCompare) {
										compareTargetExists = true;
										compareTargetType = 'file';
										compareTargetFileContent = `[File exceeds 2 MB preview limit (${targetSize} bytes)]`;
									}
									return {
										targetId: target.id,
										exists: true,
										status: sameSize ? 'identical' : 'different'
									};
								}

								const targetBuf = await tfs.readFile(absFile);
								const same =
									masterResult.masterFileBuf !== null &&
									masterResult.masterFileBuf.equals(targetBuf);

								if (isActiveCompare) {
									compareTargetExists = true;
									compareTargetType = 'file';
									compareTargetFileContent = formatPreviewBuffer(targetBuf);
								}

								return {
									targetId: target.id,
									exists: true,
									status: same ? 'identical' : 'different'
								};
							},
							12000,
							sshConnections
						);
					} catch {
						if (isActiveCompare) {
							compareTargetExists = false;
						}
						return {
							targetId: target.id,
							exists: false,
							status: 'missing'
						};
					}
				})
			);

			return {
				relativePath: effectivePath,
				resolvedDir: normDir,
				entryType: 'file',
				masterTargetId: masterTarget.id,
				compareTargetId: resolvedCompareTarget.id,
				masterFileContent,
				targetFileContent: compareTargetFileContent,
				targetExists: compareTargetExists,
				targetType: compareTargetType,
				targetSummaries,
				masterEntries: masterResult.masterEntries
			};
		} catch (err) {
			return {
				relativePath: normDir,
				resolvedDir: normDir,
				entryType: 'directory',
				masterTargetId: masterTarget.id,
				compareTargetId: resolvedCompareTarget.id,
				targetExists: false,
				targetSummaries: [],
				masterEntries: [],
				error: formatErrorMessage(err)
			};
		}
	}

	async sync(
		workspace: SyncWorkspace,
		masterTargetId: string,
		selectedPaths: string | string[],
		sshConnections: SshConnection[],
		onEvent?: (event: SyncStreamEvent) => void,
		customMaster?: SyncCustomMasterPayload
	): Promise<SyncPushResponse> {
		const startedAt = Date.now();
		const masterTarget =
			workspace.targets.find((t) => t.id === masterTargetId) ?? workspace.targets[0];
		if (!masterTarget) {
			return {
				ok: false,
				relativePath: '',
				selectedPaths: [],
				entryType: 'directory',
				masterTargetId: '',
				durationMs: 0,
				results: []
			};
		}

		const rawList = Array.isArray(selectedPaths) ? selectedPaths : [selectedPaths];
		const normList = Array.from(new Set(rawList.map((p) => normalizeRelPath(p))));
		if (normList.length === 0) normList.push('');

		// Deduplicate nested paths (e.g., if both "config" and "config/app.json" are selected)
		const sortedRoots = [...normList].sort((a, b) => a.length - b.length);
		const prunedRoots: string[] = [];
		for (const p of sortedRoots) {
			if (p === '') {
				prunedRoots.length = 0;
				prunedRoots.push('');
				break;
			}
			const covered = prunedRoots.some((root) => root === p || p.startsWith(`${root}/`));
			if (!covered) {
				prunedRoots.push(p);
			}
		}

		const primaryNorm = normList[0] ?? '';
		const sshMap = new Map(sshConnections.map((c) => [c.id, c]));
		const masterCheck = validateTarget(masterTarget, sshMap);
		if (!masterCheck.endpoint) {
			throw new Error(masterCheck.error || i18n.srv_sync_master_not_configured());
		}

		const customRel = customMaster ? normalizeRelPath(customMaster.relativePath) : '';
		const customBuffer = customMaster ? Buffer.from(customMaster.content, 'utf-8') : null;

		const enabledTargets = workspace.targets.filter(
			(t) => t.id !== masterTarget.id && t.enabled
		);
		const preliminaryIncludeMaster = Boolean(customMaster?.includeMaster && customRel);
		onEvent?.({
			type: 'start',
			totalTargets: enabledTargets.length + (preliminaryIncludeMaster ? 1 : 0),
			selectedPaths: normList
		});

		// Step 1: Walk only the selected paths on Master (pooled SFTP or local fs)
		const collected = await withTargetFs(
			masterCheck.endpoint,
			async (masterFs) => {
				const masterBase = await masterFs.resolveWorkingDir(masterTarget.workingDir);
				const files: { relPath: string; size: number }[] = [];
				const dirs: string[] = [];
				const seenFiles = new Set<string>();
				const seenDirs = new Set<string>();
				let primaryType: 'file' | 'directory' = 'directory';

				const walkSubtree = async (relDir: string): Promise<void> => {
					if (relDir && !seenDirs.has(relDir)) {
						seenDirs.add(relDir);
						dirs.push(relDir);
					}
					const absDir = masterFs.join(masterBase, relDir);
					const entries = await masterFs.readdir(absDir);
					for (const item of entries) {
						if (item.filename === '.' || item.filename === '..') continue;
						const childRel = relDir ? `${relDir}/${item.filename}` : item.filename;
						let isDir = item.isDirectory;
						let isFile = item.isFile;
						let size = item.size;

						if (item.isSymbolicLink && masterCheck.endpoint!.kind === 'ssh') {
							const st = await masterFs.stat(masterFs.join(absDir, item.filename));
							if (!st) continue;
							isDir = st.isDirectory();
							isFile = st.isFile();
							size = st.size;
						}

						if (isDir) {
							await walkSubtree(childRel);
						} else if (isFile && !seenFiles.has(childRel)) {
							seenFiles.add(childRel);
							files.push({ relPath: childRel, size });
						}
					}
				};

				for (const rootRel of prunedRoots) {
					const absRoot = masterFs.join(masterBase, rootRel);
					const st = await masterFs.stat(absRoot);
					if (!st) {
						if (customRel && customBuffer && rootRel === customRel) {
							if (normList.length === 1) {
								primaryType = 'file';
							}
							if (!seenFiles.has(rootRel)) {
								seenFiles.add(rootRel);
								files.push({ relPath: rootRel, size: customBuffer.length });
							}
							continue;
						}
						throw new Error(i18n.srv_sync_master_missing({ path: absRoot }));
					}
					if (st.isFile()) {
						if (normList.length === 1) {
							primaryType = 'file';
						}
						if (!seenFiles.has(rootRel)) {
							seenFiles.add(rootRel);
							files.push({
								relPath: rootRel,
								size: customRel === rootRel && customBuffer ? customBuffer.length : st.size
							});
						}
					} else if (st.isDirectory()) {
						await walkSubtree(rootRel);
					}
				}

				files.sort((a, b) => a.relPath.localeCompare(b.relPath));
				dirs.sort((a, b) => a.length - b.length || a.localeCompare(b));

				return { masterBase, files, dirs, primaryType };
			},
			12000,
			sshConnections
		);

		onEvent?.({
			type: 'discovered',
			totalFiles: collected.files.length,
			files: collected.files.map((f) => f.relPath)
		});

		// Step 2: Prepare per-target state & connection-shared directory creation cache
		interface ActiveTargetRun {
			target: SyncTarget;
			label: string;
			endpoint: ResolvedTargetEndpoint;
			baseDir: string;
			startedAt: number;
			filesWritten: number;
			dirsCreated: number;
			errors: string[];
			onlyCustomFile?: boolean;
		}

		const targetResults = new Map<string, SyncPushTargetResult>();
		const activeRuns: ActiveTargetRun[] = [];

		// Shared per-cacheKey caches so targets on the same server/local fs reuse mkdir state
		const ensuredDirsByConn = new Map<string, Set<string>>();
		const mkdirInFlightByConn = new Map<string, Map<string, Promise<boolean>>>();

		const ensureTargetDir = async (
			tfs: TargetFs,
			absDir: string
		): Promise<number> => {
			const cleanAbs = tfs.normalize(absDir);
			if (!cleanAbs || cleanAbs === '.' || cleanAbs === '/') return 0;

			let ensured = ensuredDirsByConn.get(tfs.cacheKey);
			if (!ensured) {
				ensured = new Set<string>();
				ensuredDirsByConn.set(tfs.cacheKey, ensured);
			}
			if (ensured.has(cleanAbs)) return 0;

			let inFlightMap = mkdirInFlightByConn.get(tfs.cacheKey);
			if (!inFlightMap) {
				inFlightMap = new Map<string, Promise<boolean>>();
				mkdirInFlightByConn.set(tfs.cacheKey, inFlightMap);
			}

			// Walk up until we find an already-existing or cached ancestor
			const toCreate: string[] = [];
			let cursor = cleanAbs;
			while (cursor && cursor !== '/' && cursor !== '.') {
				if (ensured.has(cursor)) break;
				const st = await tfs.stat(cursor);
				if (st) {
					if (!st.isDirectory()) {
						throw new Error(i18n.srv_sync_path_exists_not_dir({ path: cursor }));
					}
					ensured.add(cursor);
					break;
				}
				toCreate.push(cursor);
				const parent = tfs.dirname(cursor);
				if (parent === cursor) break;
				cursor = parent;
			}

			let createdCount = 0;
			// Create missing dirs top-down, serializing identical paths per cacheKey
			for (let i = toCreate.length - 1; i >= 0; i--) {
				const dirPath = toCreate[i];
				if (ensured.has(dirPath)) continue;

				let p = inFlightMap.get(dirPath);
				let didCreate = false;
				if (!p) {
					p = (async () => {
						try {
							await tfs.mkdir(dirPath);
							ensured!.add(dirPath);
							return true;
						} catch (err) {
							const check = await tfs.stat(dirPath);
							if (check && check.isDirectory()) {
								ensured!.add(dirPath);
								return false;
							}
							throw err;
						} finally {
							inFlightMap!.delete(dirPath);
						}
					})();
					inFlightMap.set(dirPath, p);
				}
				didCreate = await p;
				if (didCreate) createdCount += 1;
			}

			return createdCount;
		};

		const includeMasterTarget =
			Boolean(customMaster?.includeMaster) &&
			Boolean(customRel) &&
			Boolean(customBuffer) &&
			collected.files.some((f) => f.relPath === customRel);

		// Initialize target states and resolve each valid target's baseDir in parallel
		await Promise.all(
			workspace.targets.map(async (target) => {
				const label = targetDisplayLabel(target);
				if (target.id === masterTarget.id) {
					if (includeMasterTarget) {
						activeRuns.push({
							target,
							label: i18n.srv_sync_master_label({ label }),
							endpoint: masterCheck.endpoint!,
							baseDir: collected.masterBase,
							startedAt: Date.now(),
							filesWritten: 0,
							dirsCreated: 0,
							errors: [],
							onlyCustomFile: true
						});
						return;
					}
					const r: SyncPushTargetResult = {
						targetId: target.id,
						label,
						workingDir: target.workingDir,
						status: 'master',
						filesWritten: 0,
						dirsCreated: 0,
						durationMs: 0,
						message: i18n.srv_sync_master_source()
					};
					targetResults.set(target.id, r);
					return;
				}

				if (!target.enabled) {
					const r: SyncPushTargetResult = {
						targetId: target.id,
						label,
						workingDir: target.workingDir,
						status: 'skipped',
						filesWritten: 0,
						dirsCreated: 0,
						durationMs: 0,
						message: i18n.srv_sync_disabled_skipped()
					};
					targetResults.set(target.id, r);
					return;
				}

				const check = validateTarget(target, sshMap);
				if (!check.endpoint) {
					const r: SyncPushTargetResult = {
						targetId: target.id,
						label,
						workingDir: target.workingDir,
						status: 'error',
						filesWritten: 0,
						dirsCreated: 0,
						durationMs: 0,
						message: check.error || i18n.srv_sync_target_not_configured()
					};
					targetResults.set(target.id, r);
					onEvent?.({ type: 'target-done', result: r });
					return;
				}

				try {
					const tStart = Date.now();
					const { baseDir, rootCreated } = await withTargetFs(
						check.endpoint,
						async (tfs) => {
							const resolved = await tfs.resolveWorkingDir(target.workingDir);
							const created = await ensureTargetDir(tfs, resolved);
							return { baseDir: resolved, rootCreated: created };
						},
						12000,
						sshConnections
					);
					activeRuns.push({
						target,
						label,
						endpoint: check.endpoint,
						baseDir,
						startedAt: tStart,
						filesWritten: 0,
						dirsCreated: rootCreated,
						errors: []
					});
				} catch (err) {
					const r: SyncPushTargetResult = {
						targetId: target.id,
						label,
						workingDir: target.workingDir,
						status: 'error',
						filesWritten: 0,
						dirsCreated: 0,
						durationMs: Date.now() - startedAt,
						message: formatErrorMessage(err)
					};
					targetResults.set(target.id, r);
					onEvent?.({ type: 'target-done', result: r });
				}
			})
		);

		// Step 3: Ensure explicitly synced directories (including empty directories)
		if (activeRuns.length > 0 && collected.dirs.length > 0) {
			await Promise.all(
				activeRuns
					.filter((run) => !run.onlyCustomFile)
					.map(async (run) => {
						try {
							await withTargetFs(
								run.endpoint,
								async (tfs) => {
									for (const relDir of collected.dirs) {
										const abs = tfs.join(run.baseDir, relDir);
										run.dirsCreated += await ensureTargetDir(tfs, abs);
									}
								},
								12000,
								sshConnections
							);
						} catch (err) {
							run.errors.push(formatErrorMessage(err));
						}
					})
			);
		}

		const fileSnapshots: SyncFileSnapshot[] = [];

		// Step 4: Read each file ONCE from Master (or use custom master content) and fan out across enabled targets
		if (activeRuns.length > 0 && collected.files.length > 0) {
			await mapConcurrent(collected.files, FILE_READ_CONCURRENCY, async (file) => {
				const useCustomHere = Boolean(customBuffer && customRel && file.relPath === customRel);
				const targetRuns = activeRuns.filter((run) => !run.onlyCustomFile || useCustomHere);
				if (targetRuns.length === 0) return;

				let fileBuffer: Buffer;
				if (useCustomHere && customBuffer) {
					fileBuffer = customBuffer;
				} else {
					try {
						fileBuffer = await withTargetFs(
							masterCheck.endpoint!,
							async (masterFs) => {
								return masterFs.readFile(masterFs.join(collected.masterBase, file.relPath));
							},
							12000,
							sshConnections
						);
					} catch (err) {
						const msg = formatErrorMessage(err);
						for (const run of targetRuns) {
							run.errors.push(`${file.relPath}: ${msg}`);
							onEvent?.({
								type: 'file',
								relativePath: file.relPath,
								targetId: run.target.id,
								targetLabel: run.label,
								bytes: file.size,
								status: 'error',
								error: msg
							});
						}
						return;
					}
				}

				const copiedTooLarge = fileBuffer.length > MAX_COMPARE_BYTES;
				const copiedBinary = !copiedTooLarge && isBinaryBuffer(fileBuffer);
				const snapshot: SyncFileSnapshot = {
					relativePath: file.relPath,
					bytes: fileBuffer.length,
					copiedContent: !copiedTooLarge && !copiedBinary ? fileBuffer.toString('utf-8') : undefined,
					isBinary: copiedBinary || undefined,
					tooLarge: copiedTooLarge || undefined,
					beforeByTarget: {}
				};
				fileSnapshots.push(snapshot);

				await Promise.all(
					targetRuns.map(async (run) => {
						try {
							const createdHere = await withTargetFs(
								run.endpoint,
								async (targetFs) => {
									const destAbs = targetFs.join(run.baseDir, file.relPath);
									const parentAbs = targetFs.dirname(destAbs);
									const dirsMade = await ensureTargetDir(targetFs, parentAbs);

									// Capture pre-sync target snapshot for exact diff & revert
									let beforeInfo: SyncFileTargetBefore = {
										targetId: run.target.id,
										targetLabel: run.label,
										existed: false
									};
									try {
										const existingStat = await targetFs.stat(destAbs);
										if (existingStat && existingStat.isFile()) {
											const sz = existingStat.size;
											if (sz > MAX_COMPARE_BYTES) {
												beforeInfo = {
													targetId: run.target.id,
													targetLabel: run.label,
													existed: true,
													tooLarge: true
												};
											} else {
												const prevBuf = await targetFs.readFile(destAbs);
												const prevBinary = isBinaryBuffer(prevBuf);
												beforeInfo = {
													targetId: run.target.id,
													targetLabel: run.label,
													existed: true,
													isBinary: prevBinary || undefined,
													content: prevBinary ? undefined : prevBuf.toString('utf-8')
												};
											}
										}
									} catch {
										// Treat unreadable pre-existing file as not captured
									}
									snapshot.beforeByTarget[run.target.id] = beforeInfo;

									await targetFs.writeFile(destAbs, fileBuffer);
									return dirsMade;
								},
								12000,
								sshConnections
							);
							run.dirsCreated += createdHere;
							run.filesWritten += 1;
							onEvent?.({
								type: 'file',
								relativePath: file.relPath,
								targetId: run.target.id,
								targetLabel: run.label,
								bytes: fileBuffer.length,
								status: 'synced',
								dirsCreated: createdHere
							});
						} catch (err) {
							const msg = formatErrorMessage(err);
							run.errors.push(`${file.relPath}: ${msg}`);
							onEvent?.({
								type: 'file',
								relativePath: file.relPath,
								targetId: run.target.id,
								targetLabel: run.label,
								bytes: fileBuffer.length,
								status: 'error',
								error: msg
							});
						}
					})
				);
			});
		}

		fileSnapshots.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

		for (const run of activeRuns) {
			const hasError = run.errors.length > 0;
			const r: SyncPushTargetResult = {
				targetId: run.target.id,
				label: run.label,
				workingDir: run.target.workingDir,
				status: hasError ? 'error' : 'synced',
				filesWritten: run.filesWritten,
				dirsCreated: run.dirsCreated,
				durationMs: Math.max(1, Date.now() - run.startedAt),
				message: hasError
					? run.errors[0]
					: `Synced ${run.filesWritten} file${run.filesWritten === 1 ? '' : 's'}${run.dirsCreated > 0 ? `, created ${run.dirsCreated} dir${run.dirsCreated === 1 ? '' : 's'}` : ''}`
			};
			targetResults.set(run.target.id, r);
			onEvent?.({ type: 'target-done', result: r });
		}

		const orderedResults = workspace.targets
			.map((t) => targetResults.get(t.id))
			.filter((r): r is SyncPushTargetResult => Boolean(r));

		const allOk = orderedResults.every((r) => r.status !== 'error');
		const response: SyncPushResponse = {
			ok: allOk,
			relativePath: primaryNorm,
			selectedPaths: normList,
			entryType: collected.primaryType,
			masterTargetId: masterTarget.id,
			durationMs: Math.max(1, Date.now() - startedAt),
			results: orderedResults,
			fileSnapshots
		};

		onEvent?.({ type: 'done', response });
		return response;
	}

	async revert(
		workspace: SyncWorkspace,
		targetIds: string[],
		fileSnapshots: SyncFileSnapshot[],
		sshConnections: SshConnection[]
	): Promise<SyncPushResponse> {
		const startedAt = Date.now();
		const sshMap = new Map(sshConnections.map((c) => [c.id, c]));
		const selectedSet = new Set(targetIds);

		const results: SyncPushTargetResult[] = await Promise.all(
			workspace.targets
				.filter((t) => selectedSet.has(t.id))
				.map(async (target): Promise<SyncPushTargetResult> => {
					const label = targetDisplayLabel(target);
					const tStart = Date.now();
					const check = validateTarget(target, sshMap);
					if (!check.endpoint) {
						return {
							targetId: target.id,
							label,
							workingDir: target.workingDir,
							status: 'error',
							filesWritten: 0,
							dirsCreated: 0,
							durationMs: Math.max(1, Date.now() - tStart),
							message: check.error || i18n.srv_sync_target_not_configured()
						};
					}

					const relevant = fileSnapshots.filter((snap) => Boolean(snap.beforeByTarget[target.id]));
					if (relevant.length === 0) {
						return {
							targetId: target.id,
							label,
							workingDir: target.workingDir,
							status: 'skipped',
							filesWritten: 0,
							dirsCreated: 0,
							durationMs: Math.max(1, Date.now() - tStart),
							message: i18n.srv_sync_no_snapshots()
						};
					}

					let restored = 0;
					let removed = 0;
					let skipped = 0;
					const errors: string[] = [];

					try {
						await withTargetFs(
							check.endpoint,
							async (targetFs) => {
								const baseDir = await targetFs.resolveWorkingDir(target.workingDir);
								for (const snap of relevant) {
									const before = snap.beforeByTarget[target.id];
									const destAbs = targetFs.join(baseDir, snap.relativePath);
									try {
										if (!before.existed) {
											await targetFs.unlink(destAbs);
											removed += 1;
										} else if (before.content !== undefined && !before.isBinary && !before.tooLarge) {
											await targetFs.writeFile(destAbs, Buffer.from(before.content, 'utf-8'));
											restored += 1;
										} else {
											skipped += 1;
										}
									} catch (err) {
										errors.push(`${snap.relativePath}: ${formatErrorMessage(err)}`);
									}
								}
							},
							15000,
							sshConnections
						);
					} catch (err) {
						errors.push(formatErrorMessage(err));
					}

					const parts: string[] = [];
					if (restored > 0) parts.push(`Restored ${restored} file${restored === 1 ? '' : 's'}`);
					if (removed > 0) parts.push(`removed ${removed} created`);
					if (skipped > 0) parts.push(`skipped ${skipped} binary/large`);

					return {
						targetId: target.id,
						label,
						workingDir: target.workingDir,
						status: errors.length > 0 ? 'error' : 'synced',
						filesWritten: restored + removed,
						dirsCreated: 0,
						durationMs: Math.max(1, Date.now() - tStart),
						message: errors.length > 0 ? errors[0] : parts.join(', ') || i18n.srv_sync_no_changes()
					};
				})
		);

		return {
			ok: results.every((r) => r.status !== 'error'),
			relativePath: fileSnapshots[0]?.relativePath ?? '',
			selectedPaths: fileSnapshots.map((s) => s.relativePath),
			entryType: fileSnapshots.length > 1 ? 'directory' : 'file',
			masterTargetId: workspace.masterTargetId,
			durationMs: Math.max(1, Date.now() - startedAt),
			results,
			fileSnapshots
		};
	}

	async listDir(
		workspace: SyncWorkspace,
		masterTargetId: string,
		dirPath: string,
		sshConnections: SshConnection[]
	): Promise<{
		dir: string;
		entries: Array<{ name: string; path: string; type: 'directory' | 'file' }>;
		error?: string;
	}> {
		const normDir = normalizeRelPath(dirPath);
		const masterTarget =
			workspace.targets.find((t) => t.id === masterTargetId) ??
			workspace.targets.find((t) => t.id === workspace.masterTargetId) ??
			workspace.targets[0];

		if (!masterTarget) {
			return { dir: normDir, entries: [], error: i18n.srv_sync_no_source_target() };
		}

		const sshMap = new Map(sshConnections.map((c) => [c.id, c]));
		const masterCheck = validateTarget(masterTarget, sshMap);
		if (!masterCheck.endpoint) {
			return { dir: normDir, entries: [], error: masterCheck.error };
		}

		try {
			const entries = await withTargetFs(
				masterCheck.endpoint,
				async (tfs) => {
					const baseDir = await tfs.resolveWorkingDir(masterTarget.workingDir);
					const absDir = tfs.join(baseDir, normDir);
					const rawList = await tfs.readdir(absDir);
					const out: Array<{ name: string; path: string; type: 'directory' | 'file' }> = [];

					for (const item of rawList) {
						if (item.filename === '.' || item.filename === '..') continue;
						const relPath = normDir ? `${normDir}/${item.filename}` : item.filename;
						let isDir = item.isDirectory;
						if (item.isSymbolicLink && masterCheck.endpoint!.kind === 'ssh') {
							try {
								const followed = await tfs.stat(tfs.join(absDir, item.filename));
								if (followed) isDir = followed.isDirectory();
							} catch {
								// treat broken symlink as file
							}
						}
						out.push({
							name: item.filename,
							path: relPath,
							type: isDir ? 'directory' : 'file'
						});
					}

					out.sort((a, b) => {
						if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
						return a.name.localeCompare(b.name);
					});
					return out;
				},
				10_000,
				sshConnections
			);

			return { dir: normDir, entries };
		} catch (err) {
			return {
				dir: normDir,
				entries: [],
				error: formatErrorMessage(err)
			};
		}
	}
}

export const sftpSyncDriver: SyncDriver = new SftpSyncDriver();
