import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const execFileAsync = promisify(execFile);

async function pickDirectoryNative(): Promise<{ path: string | null; cancelled: boolean }> {
	if (process.platform === 'darwin') {
		try {
			const { stdout } = await execFileAsync('/usr/bin/osascript', [
				'-e',
				'activate',
				'-e',
				'POSIX path of (choose folder with prompt "Select Astrolabe Workspace Directory")'
			]);
			const trimmed = stdout.trim();
			if (!trimmed) return { path: null, cancelled: true };
			const selected = trimmed.replace(/\/+$/, '') || '/';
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
		const script = [
			'Add-Type -AssemblyName System.Windows.Forms',
			'$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
			'$dialog.Description = "Select Astrolabe Workspace Directory"',
			'$dialog.UseDescriptionForTitle = $true',
			'$dialog.ShowNewFolderButton = $true',
			'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }'
		].join('; ');
		const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-STA', '-Command', script]);
		const selected = stdout.trim();
		if (!selected) return { path: null, cancelled: true };
		return { path: selected, cancelled: false };
	}

	// Linux / Unix: try zenity, then kdialog
	try {
		const { stdout } = await execFileAsync('zenity', [
			'--file-selection',
			'--directory',
			'--title=Select Astrolabe Workspace Directory'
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
				'--getexistingdirectory',
				process.env.HOME || '/',
				'--title',
				'Select Astrolabe Workspace Directory'
			]);
			const selected = stdout.trim();
			return selected ? { path: selected, cancelled: false } : { path: null, cancelled: true };
		} catch (kdialogErr) {
			const kCode = (kdialogErr as { code?: number | string })?.code;
			if (kCode === 1) {
				return { path: null, cancelled: true };
			}
			throw new Error(
				'No native folder picker (zenity or kdialog) is available. Please enter the directory path manually.'
			);
		}
	}
}

export const POST: RequestHandler = async () => {
	try {
		const result = await pickDirectoryNative();
		return json(result);
	} catch (err) {
		return json(
			{
				path: null,
				cancelled: false,
				error: err instanceof Error ? err.message : 'Failed to open native folder picker.'
			},
			{ status: 500 }
		);
	}
};
