import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as i18n from '$lib/paraglide/messages';
import { promisify } from 'node:util';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getExportDownload } from '$lib/server/export/export-runner';

const execFileAsync = promisify(execFile);

function sanitizeFilename(name: string): string {
	const base = path.basename((name || 'download').trim());
	return base.replace(/[\r\n\0"\\/:*?<>|]/g, '_') || 'download';
}

function defaultDownloadsDir(): string {
	return path.join(os.homedir(), 'Downloads');
}

async function pickSavePathNative(filename: string): Promise<{ path: string | null; cancelled: boolean }> {
	const safeName = sanitizeFilename(filename);

	if (process.platform === 'darwin') {
		try {
			const escaped = safeName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
			const { stdout } = await execFileAsync('/usr/bin/osascript', [
				'-e',
				'activate',
				'-e',
				`POSIX path of (choose file name with prompt "Save File" default name "${escaped}" default location (path to downloads folder))`
			]);
			const selected = stdout.trim();
			if (!selected) return { path: null, cancelled: true };
			return { path: selected, cancelled: false };
		} catch (err) {
			const stderr = (err as { stderr?: string })?.stderr || '';
			if (stderr.includes('-128') || stderr.toLowerCase().includes('cancel')) {
				return { path: null, cancelled: true };
			}
			throw err;
		}
	}

	if (process.platform === 'win32') {
		const escaped = safeName.replace(/'/g, "''");
		const initialDir = defaultDownloadsDir().replace(/'/g, "''");
		const script = [
			'Add-Type -AssemblyName System.Windows.Forms',
			'$dialog = New-Object System.Windows.Forms.SaveFileDialog',
			`$dialog.FileName = '${escaped}'`,
			`$dialog.InitialDirectory = '${initialDir}'`,
			'$dialog.OverwritePrompt = $true',
			'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }'
		].join('; ');
		const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-STA', '-Command', script]);
		const selected = stdout.trim();
		if (!selected) return { path: null, cancelled: true };
		return { path: selected, cancelled: false };
	}

	// Linux / Unix: try zenity, then kdialog
	const defaultTarget = path.join(defaultDownloadsDir(), safeName);
	try {
		const { stdout } = await execFileAsync('zenity', [
			'--file-selection',
			'--save',
			'--confirm-overwrite',
			`--filename=${defaultTarget}`,
			'--title=Save File'
		]);
		const selected = stdout.trim();
		return selected ? { path: selected, cancelled: false } : { path: null, cancelled: true };
	} catch (zenityErr) {
		const code = (zenityErr as { code?: number | string })?.code;
		if (code === 1) {
			return { path: null, cancelled: true };
		}
		try {
			const { stdout } = await execFileAsync('kdialog', [
				'--getsavefilename',
				defaultTarget,
				'--title',
				'Save File'
			]);
			const selected = stdout.trim();
			return selected ? { path: selected, cancelled: false } : { path: null, cancelled: true };
		} catch (kdialogErr) {
			const kCode = (kdialogErr as { code?: number | string })?.code;
			if (kCode === 1) {
				return { path: null, cancelled: true };
			}
			// Last-resort fallback: write straight to ~/Downloads
			await fs.mkdir(defaultDownloadsDir(), { recursive: true });
			return { path: defaultTarget, cancelled: false };
		}
	}
}

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			filename?: string;
			content?: string;
			base64?: string;
			exportDownloadId?: string;
		};

		let filename = body.filename || 'download';
		let buffer: Buffer;

		if (body.exportDownloadId) {
			const entry = getExportDownload(body.exportDownloadId);
			if (!entry) {
				return json({ saved: false, error: i18n.api_err_export_expired() }, { status: 404 });
			}
			filename = body.filename || entry.filename;
			buffer = entry.buffer;
		} else if (typeof body.base64 === 'string') {
			buffer = Buffer.from(body.base64, 'base64');
		} else if (typeof body.content === 'string') {
			buffer = Buffer.from(body.content, 'utf8');
		} else {
			return json({ saved: false, error: i18n.api_err_ws_save_file_content_req() }, { status: 400 });
		}

		const picked = await pickSavePathNative(filename);
		if (picked.cancelled || !picked.path) {
			return json({ saved: false, cancelled: true });
		}

		await fs.mkdir(path.dirname(picked.path), { recursive: true });
		await fs.writeFile(picked.path, buffer);

		return json({ saved: true, cancelled: false, path: picked.path });
	} catch (err) {
		return json(
			{
				saved: false,
				cancelled: false,
				error: err instanceof Error ? err.message : i18n.api_err_ws_save_file_failed()
			},
			{ status: 500 }
		);
	}
};
