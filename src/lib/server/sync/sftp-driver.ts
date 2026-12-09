import path from 'node:path';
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

function targetDisplayLabel(target: SyncTarget): string {
	return target.label || target.workingDir;
}

function validateTargetSsh(
	target: SyncTarget,
	sshMap: Map<string, SshConnection>
): { ssh?: SshConnection; error?: string } {
	const label = targetDisplayLabel(target);
	if (!target.connectionId) {
		return { error: `Target "${label}" has no SSH connection selected.` };
	}
	const ssh = sshMap.get(target.connectionId);
	if (!ssh) {
		return { error: `SSH connection "${target.connectionId}" for "${label}" was not found.` };
	}
	if (!ssh.host?.trim()) {
		return { error: `SSH connection "${ssh.name || ssh.id}" has no host configured.` };
	}
	if (!target.workingDir?.trim()) {
		return { error: `Target "${label}" has no working directory configured.` };
	}
	return { ssh };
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
		const masterCheck = validateTargetSsh(masterTarget, sshMap);
		if (!masterCheck.ssh) {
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
			// Single pooled SSH/SFTP call to list Master's currentDir & optionally read Master's selected file
			const masterResult = await sshTunnelProvider.withSftp(
				masterCheck.ssh,
				async (sftp) => {
				const baseDir = await resolveWorkingDir(sftp, masterTarget.workingDir);
				let effectiveDir = normDir;
				let effectiveSelected = normSelected;

				if (hasJump) {
					if (!normJump) {
						effectiveDir = '';
						effectiveSelected = '';
					} else {
						const jumpAbs = joinRemote(baseDir, normJump);
						const jumpStat = await sftpStat(sftp, jumpAbs);
						if (!jumpStat) {
							throw new Error(
								`Path "${jumpAbs}" does not exist on ${masterCheck.ssh!.name}.`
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
							throw new Error(`Path "${jumpAbs}" is not a file or directory.`);
						}
					}
				}

				const listAbsDir = joinRemote(baseDir, effectiveDir);
				const dirStat = await sftpStat(sftp, listAbsDir);
				if (!dirStat) {
					throw new Error(
						`Master directory "${listAbsDir}" does not exist on ${masterCheck.ssh!.name}.`
					);
				}
				if (!dirStat.isDirectory()) {
					throw new Error(`Master path "${listAbsDir}" is not a directory.`);
				}

				const rawList = await sftpReaddir(sftp, listAbsDir);
				const masterEntries: SyncFsEntry[] = [];

				for (const item of rawList) {
					if (item.filename === '.' || item.filename === '..') continue;
					const relPath = effectiveDir ? `${effectiveDir}/${item.filename}` : item.filename;
					let isDir = item.attrs.isDirectory();
					let size = item.attrs.size ?? 0;
					let mtimeSec = item.attrs.mtime ?? 0;

					if (item.attrs.isSymbolicLink()) {
						const followed = await sftpStat(sftp, joinRemote(listAbsDir, item.filename));
						if (followed) {
							isDir = followed.isDirectory();
							size = followed.size ?? size;
							mtimeSec = followed.mtime ?? mtimeSec;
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
						const selStat = await sftpStat(sftp, joinRemote(baseDir, effectiveSelected));
						if (selStat && selStat.isFile()) {
							isFile = true;
							masterFileSize = selStat.size ?? 0;
						}
					}
				}

				if (isFile) {
					const selAbs = joinRemote(baseDir, effectiveSelected);
					if (masterFileSize > MAX_COMPARE_BYTES) {
						masterFileTooLarge = true;
					} else {
						const buf = await sftpReadFile(sftp, selAbs);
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
					const targetCheck = validateTargetSsh(target, sshMap);
					if (!targetCheck.ssh) {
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
						return await sshTunnelProvider.withSftp(
							targetCheck.ssh,
							async (sftp) => {
							const baseDir = await resolveWorkingDir(sftp, target.workingDir);
							const absFile = joinRemote(baseDir, effectivePath);
							const st = await sftpStat(sftp, absFile);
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

							const targetSize = st.size ?? 0;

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

							const targetBuf = await sftpReadFile(sftp, absFile);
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
		const masterCheck = validateTargetSsh(masterTarget, sshMap);
		if (!masterCheck.ssh) {
			throw new Error(masterCheck.error || 'Master target SSH connection is not configured.');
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

		// Step 1: Walk only the selected paths on Master via pooled SSH+SFTP
		const collected = await sshTunnelProvider.withSftp(
			masterCheck.ssh,
			async (masterSftp) => {
			const masterBase = await resolveWorkingDir(masterSftp, masterTarget.workingDir);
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
				const absDir = joinRemote(masterBase, relDir);
				const entries = await sftpReaddir(masterSftp, absDir);
				for (const item of entries) {
					if (item.filename === '.' || item.filename === '..') continue;
					const childRel = relDir ? `${relDir}/${item.filename}` : item.filename;
					let isDir = item.attrs.isDirectory();
					let isFile = item.attrs.isFile();
					let size = item.attrs.size ?? 0;

					if (item.attrs.isSymbolicLink()) {
						const st = await sftpStat(masterSftp, joinRemote(absDir, item.filename));
						if (!st) continue;
						isDir = st.isDirectory();
						isFile = st.isFile();
						size = st.size ?? size;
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
				const absRoot = joinRemote(masterBase, rootRel);
				const st = await sftpStat(masterSftp, absRoot);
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
					throw new Error(`Master path "${absRoot}" no longer exists.`);
				}
				if (st.isFile()) {
					if (normList.length === 1) {
						primaryType = 'file';
					}
					if (!seenFiles.has(rootRel)) {
						seenFiles.add(rootRel);
						files.push({
							relPath: rootRel,
							size: customRel === rootRel && customBuffer ? customBuffer.length : (st.size ?? 0)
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
			ssh: SshConnection;
			baseDir: string;
			startedAt: number;
			filesWritten: number;
			dirsCreated: number;
			errors: string[];
			onlyCustomFile?: boolean;
		}

		const targetResults = new Map<string, SyncPushTargetResult>();
		const activeRuns: ActiveTargetRun[] = [];

		// Shared per-connectionId caches so targets on the same server reuse SFTP + mkdir state
		const ensuredDirsByConn = new Map<string, Set<string>>();
		const mkdirInFlightByConn = new Map<string, Map<string, Promise<boolean>>>();

		const ensureRemoteDir = async (
			sftp: SFTPWrapper,
			connectionId: string,
			absDir: string
		): Promise<number> => {
			const cleanAbs = path.posix.normalize(absDir);
			if (!cleanAbs || cleanAbs === '.' || cleanAbs === '/') return 0;

			let ensured = ensuredDirsByConn.get(connectionId);
			if (!ensured) {
				ensured = new Set<string>();
				ensuredDirsByConn.set(connectionId, ensured);
			}
			if (ensured.has(cleanAbs)) return 0;

			let inFlightMap = mkdirInFlightByConn.get(connectionId);
			if (!inFlightMap) {
				inFlightMap = new Map<string, Promise<boolean>>();
				mkdirInFlightByConn.set(connectionId, inFlightMap);
			}

			// Walk up until we find an already-existing or cached ancestor
			const toCreate: string[] = [];
			let cursor = cleanAbs;
			while (cursor && cursor !== '/' && cursor !== '.') {
				if (ensured.has(cursor)) break;
				const st = await sftpStat(sftp, cursor);
				if (st) {
					if (!st.isDirectory()) {
						throw new Error(`Remote path "${cursor}" exists and is not a directory.`);
					}
					ensured.add(cursor);
					break;
				}
				toCreate.push(cursor);
				const parent = path.posix.dirname(cursor);
				if (parent === cursor) break;
				cursor = parent;
			}

			let createdCount = 0;
			// Create missing dirs top-down, serializing identical paths per connectionId
			for (let i = toCreate.length - 1; i >= 0; i--) {
				const dirPath = toCreate[i];
				if (ensured.has(dirPath)) continue;

				let p = inFlightMap.get(dirPath);
				let didCreate = false;
				if (!p) {
					p = (async () => {
						try {
							await sftpMkdir(sftp, dirPath);
							ensured!.add(dirPath);
							return true;
						} catch (err) {
							const check = await sftpStat(sftp, dirPath);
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

		// Initialize target states and resolve each valid target's baseDir in parallel (reusing pooled SFTP!)
		await Promise.all(
			workspace.targets.map(async (target) => {
				const label = targetDisplayLabel(target);
				if (target.id === masterTarget.id) {
					if (includeMasterTarget) {
						activeRuns.push({
							target,
							label: `${label} (Master)`,
							ssh: masterCheck.ssh!,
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
						message: 'Master source'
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
						message: 'Disabled — skipped'
					};
					targetResults.set(target.id, r);
					return;
				}

				const check = validateTargetSsh(target, sshMap);
				if (!check.ssh) {
					const r: SyncPushTargetResult = {
						targetId: target.id,
						label,
						workingDir: target.workingDir,
						status: 'error',
						filesWritten: 0,
						dirsCreated: 0,
						durationMs: 0,
						message: check.error || 'SSH connection missing'
					};
					targetResults.set(target.id, r);
					onEvent?.({ type: 'target-done', result: r });
					return;
				}

				try {
					const tStart = Date.now();
					const { baseDir, rootCreated } = await sshTunnelProvider.withSftp(
						check.ssh,
						async (sftp) => {
							const resolved = await resolveWorkingDir(sftp, target.workingDir);
							const created = await ensureRemoteDir(sftp, check.ssh!.id, resolved);
							return { baseDir: resolved, rootCreated: created };
						},
						12000,
						sshConnections
					);
					activeRuns.push({
						target,
						label,
						ssh: check.ssh,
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
							await sshTunnelProvider.withSftp(
								run.ssh,
								async (sftp) => {
									for (const relDir of collected.dirs) {
										const abs = joinRemote(run.baseDir, relDir);
										run.dirsCreated += await ensureRemoteDir(sftp, run.ssh.id, abs);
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
						fileBuffer = await sshTunnelProvider.withSftp(
							masterCheck.ssh!,
							async (masterSftp) => {
								return sftpReadFile(masterSftp, joinRemote(collected.masterBase, file.relPath));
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
							const createdHere = await sshTunnelProvider.withSftp(
								run.ssh,
								async (targetSftp) => {
									const destAbs = joinRemote(run.baseDir, file.relPath);
									const parentAbs = path.posix.dirname(destAbs);
									const dirsMade = await ensureRemoteDir(
										targetSftp,
										run.ssh.id,
										parentAbs
									);

									// Capture pre-sync target snapshot for exact diff & revert
									let beforeInfo: SyncFileTargetBefore = {
										targetId: run.target.id,
										targetLabel: run.label,
										existed: false
									};
									try {
										const existingStat = await sftpStat(targetSftp, destAbs);
										if (existingStat && existingStat.isFile()) {
											const sz = existingStat.size ?? 0;
											if (sz > MAX_COMPARE_BYTES) {
												beforeInfo = {
													targetId: run.target.id,
													targetLabel: run.label,
													existed: true,
													tooLarge: true
												};
											} else {
												const prevBuf = await sftpReadFile(targetSftp, destAbs);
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

									await sftpWriteFile(targetSftp, destAbs, fileBuffer);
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
					const check = validateTargetSsh(target, sshMap);
					if (!check.ssh) {
						return {
							targetId: target.id,
							label,
							workingDir: target.workingDir,
							status: 'error',
							filesWritten: 0,
							dirsCreated: 0,
							durationMs: Math.max(1, Date.now() - tStart),
							message: check.error || 'SSH connection missing'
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
							message: 'No file snapshots for this host'
						};
					}

					let restored = 0;
					let removed = 0;
					let skipped = 0;
					const errors: string[] = [];

					try {
						await sshTunnelProvider.withSftp(
							check.ssh,
							async (targetSftp) => {
								const baseDir = await resolveWorkingDir(targetSftp, target.workingDir);
								for (const snap of relevant) {
									const before = snap.beforeByTarget[target.id];
									const destAbs = joinRemote(baseDir, snap.relativePath);
									try {
										if (!before.existed) {
											await sftpUnlink(targetSftp, destAbs);
											removed += 1;
										} else if (before.content !== undefined && !before.isBinary && !before.tooLarge) {
											await sftpWriteFile(targetSftp, destAbs, Buffer.from(before.content, 'utf-8'));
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
						message: errors.length > 0 ? errors[0] : parts.join(', ') || 'No changes'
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
}

export const sftpSyncDriver: SyncDriver = new SftpSyncDriver();
