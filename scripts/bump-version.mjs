#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const targetArg = args.find((a) => !a.startsWith('-'));

function usage(exitCode = 1) {
	console.log(`Usage: node scripts/bump-version.mjs <patch|minor|major|X.Y.Z> [--dry-run]

Examples:
  npm run version:bump -- patch
  npm run version:bump -- minor
  npm run version:bump -- 0.3.0
  npm run version:bump -- 0.3.0-beta.1 --dry-run`);
	process.exit(exitCode);
}

if (!targetArg || args.includes('--help') || args.includes('-h')) {
	usage(targetArg ? 0 : 1);
}

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const currentVersion = String(pkg.version ?? '').trim();

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const curMatch = currentVersion.match(SEMVER_RE);
if (!curMatch) {
	console.error(`Invalid current version in package.json: "${currentVersion}"`);
	process.exit(1);
}

let nextVersion = '';
const [, maj, min, pat] = curMatch;
if (targetArg === 'patch') {
	nextVersion = `${maj}.${min}.${Number(pat) + 1}`;
} else if (targetArg === 'minor') {
	nextVersion = `${maj}.${Number(min) + 1}.0`;
} else if (targetArg === 'major') {
	nextVersion = `${Number(maj) + 1}.0.0`;
} else {
	const cleaned = targetArg.replace(/^v/i, '').trim();
	if (!SEMVER_RE.test(cleaned)) {
		console.error(`Invalid version "${targetArg}". Expected patch, minor, major, or semver X.Y.Z.`);
		process.exit(1);
	}
	nextVersion = cleaned;
}

if (nextVersion === currentVersion && !args.includes('--sync')) {
	console.log(`Version is already ${currentVersion} in package.json (checking other files for drift)...`);
}

const updatedFiles = [];

function writeFile(relPath, content) {
	updatedFiles.push(relPath);
	if (!dryRun) {
		fs.writeFileSync(path.join(root, relPath), content, 'utf8');
	}
}

function updateJsonVersion(relPath, updater) {
	const absPath = path.join(root, relPath);
	if (!fs.existsSync(absPath)) return;
	const raw = fs.readFileSync(absPath, 'utf8');
	const next = updater(raw);
	if (next !== raw) {
		writeFile(relPath, next);
	}
}

// 1. package.json (preserve formatting/indentation)
updateJsonVersion('package.json', (raw) =>
	raw.replace(/("version"\s*:\s*")([^"]+)(")/, `$1${nextVersion}$3`)
);

// 2. package-lock.json (top-level version + packages[""].version)
updateJsonVersion('package-lock.json', (raw) => {
	const data = JSON.parse(raw);
	let changed = false;
	if (typeof data.version === 'string' && data.version !== nextVersion) {
		data.version = nextVersion;
		changed = true;
	}
	if (data.packages?.[''] && data.packages[''].version !== nextVersion) {
		data.packages[''].version = nextVersion;
		changed = true;
	}
	return changed ? JSON.stringify(data, null, 2) + '\n' : raw;
});

// 3. src-tauri/tauri.conf.json
updateJsonVersion('src-tauri/tauri.conf.json', (raw) =>
	raw.replace(/("version"\s*:\s*")([^"]+)(")/, `$1${nextVersion}$3`)
);

// 4. src-tauri/Cargo.toml (only inside [package] section)
{
	const relPath = 'src-tauri/Cargo.toml';
	const absPath = path.join(root, relPath);
	if (fs.existsSync(absPath)) {
		const raw = fs.readFileSync(absPath, 'utf8');
		const next = raw.replace(
			/(\[package\][\s\S]*?^version\s*=\s*")([^"]+)(")/m,
			`$1${nextVersion}$3`
		);
		if (next !== raw) {
			writeFile(relPath, next);
		}
	}
}

// 5. src-tauri/Cargo.lock (only the astrolabe-desktop package block)
{
	const relPath = 'src-tauri/Cargo.lock';
	const absPath = path.join(root, relPath);
	if (fs.existsSync(absPath)) {
		const raw = fs.readFileSync(absPath, 'utf8');
		const next = raw.replace(
			/(\[\[package\]\]\r?\nname\s*=\s*"astrolabe-desktop"\r?\nversion\s*=\s*")([^"]+)(")/,
			`$1${nextVersion}$3`
		);
		if (next !== raw) {
			writeFile(relPath, next);
		}
	}
}

// 6. packaging/aur/PKGBUILD
{
	const relPath = 'packaging/aur/PKGBUILD';
	const absPath = path.join(root, relPath);
	if (fs.existsSync(absPath)) {
		const raw = fs.readFileSync(absPath, 'utf8');
		const next = raw
			.replace(/^pkgver=.*$/m, `pkgver=${nextVersion}`)
			.replace(/^pkgrel=.*$/m, 'pkgrel=1');
		if (next !== raw) {
			writeFile(relPath, next);
		}
	}
}

// 7. packaging/aur/.SRCINFO
{
	const relPath = 'packaging/aur/.SRCINFO';
	const absPath = path.join(root, relPath);
	if (fs.existsSync(absPath)) {
		const raw = fs.readFileSync(absPath, 'utf8');
		const prevMatch = raw.match(/^\tpkgver\s*=\s*(.+)$/m);
		const prevVer = prevMatch ? prevMatch[1].trim() : '';
		let next = raw
			.replace(/^(\tpkgver\s*=\s*).*$/m, `$1${nextVersion}`)
			.replace(/^(\tpkgrel\s*=\s*).*$/m, '$11');
		if (prevVer && prevVer !== nextVersion) {
			const escaped = prevVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			next = next.replace(new RegExp(escaped, 'g'), nextVersion);
		}
		if (next !== raw) {
			writeFile(relPath, next);
		}
	}
}

// 8. packaging/gentoo/app-misc/astrolabe-bin/astrolabe-bin-<ver>.ebuild (rename file)
{
	const gentooDirRel = 'packaging/gentoo/app-misc/astrolabe-bin';
	const gentooDirAbs = path.join(root, gentooDirRel);
	if (fs.existsSync(gentooDirAbs)) {
		const ebuilds = fs
			.readdirSync(gentooDirAbs)
			.filter((f) => /^astrolabe-bin-.+\.ebuild$/.test(f))
			.sort();
		const targetName = `astrolabe-bin-${nextVersion}.ebuild`;
		if (ebuilds.length > 0 && !ebuilds.includes(targetName)) {
			const oldName = ebuilds[ebuilds.length - 1];
			updatedFiles.push(`${gentooDirRel}/${oldName} -> ${targetName}`);
			if (!dryRun) {
				fs.renameSync(path.join(gentooDirAbs, oldName), path.join(gentooDirAbs, targetName));
			}
		}
	}
}

if (updatedFiles.length === 0) {
	console.log(`All files are already at ${nextVersion}.`);
} else {
	console.log(`${dryRun ? '[dry-run] ' : ''}Bumped version: ${currentVersion} -> ${nextVersion}`);
	for (const file of updatedFiles) {
		console.log(`  - ${file}`);
	}
}
