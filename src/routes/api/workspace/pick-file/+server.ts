import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';

const execFileAsync = promisify(execFile);

async function pickFileNative(): Promise<{ path: string | null; cancelled: boolean }> {
	if (process.platform === 'darwin') {
		try {
			const { stdout } = await execFileAsync('/usr/bin/osascript', [
				'-e',
				'activate',
				'-e',
				'POSIX path of (choose file with prompt "Select SQLite Database File")'
			]);
			const selected = stdout.trim();
			return selected ? { path: selected, cancelled: false } : { path: null, cancelled: true };
		} catch (err) {
			const stderr = (err as { stderr?: string })?.stderr || '';
			if (stderr.includes('-128') || stderr.toLowerCase().includes('cancel')) {
				return { path: null, cancelled: true };
			}
			throw err;
		}
	}

	if (process.platform === 'win32') {
		const script = [
			'Add-Type -AssemblyName System.Windows.Forms',
			'$dialog = New-Object System.Windows.Forms.OpenFileDialog',
			'$dialog.Title = "Select SQLite Database File"',
			'$dialog.Filter = "SQLite Databases (*.db;*.sqlite;*.sqlite3;*.s3db)|*.db;*.sqlite;*.sqlite3;*.s3db|All Files (*.*)|*.*"',
			'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }'
		].join('; ');
		const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-STA', '-Command', script]);
		const selected = stdout.trim();
		return selected ? { path: selected, cancelled: false } : { path: null, cancelled: true };
	}

	// Linux / Unix: try zenity, then kdialog
	try {
		const { stdout } = await execFileAsync('zenity', [
			'--file-selection',
			'--title=Select SQLite Database File',
			'--file-filter=SQLite Databases | *.db *.sqlite *.sqlite3 *.s3db',
			'--file-filter=All files | *'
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
				'--getopenfilename',
				process.env.HOME || '/',
				'*.db *.sqlite *.sqlite3 *.s3db|SQLite Databases\n*|All Files',
				'--title',
				'Select SQLite Database File'
			]);
			const selected = stdout.trim();
			return selected ? { path: selected, cancelled: false } : { path: null, cancelled: true };
		} catch (kdialogErr) {
			const kCode = (kdialogErr as { code?: number | string })?.code;
			if (kCode === 1) {
				return { path: null, cancelled: true };
			}
			throw new Error(i18n.api_err_ws_no_file_picker());
		}
	}
}

export const POST: RequestHandler = async () => {
	try {
		const result = await pickFileNative();
		return json(result);
	} catch (err) {
		return json(
			{
				path: null,
				cancelled: false,
				error: err instanceof Error ? err.message : i18n.api_err_ws_open_file_picker()
			},
			{ status: 500 }
		);
	}
};
