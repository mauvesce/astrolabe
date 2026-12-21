import * as i18n from '$lib/paraglide/messages';
import type { DbExplorerCopyScript } from '$lib/types/db-explorer';

export type BuiltinCopyFormatId = 'csv' | 'json' | 'list' | 'csv_no_columns';

export interface BuiltinCopyFormatOption {
	id: BuiltinCopyFormatId;
	label: string;
}

export const BUILTIN_COPY_FORMATS: BuiltinCopyFormatOption[] = [
	{ id: 'csv', label: 'CSV' },
	{ id: 'json', label: 'JSON' },
	{
		id: 'list',
		get label() {
			return i18n.copy_fmt_list();
		}
	},
	{
		id: 'csv_no_columns',
		get label() {
			return i18n.copy_fmt_csv_no_cols();
		}
	}
];

export interface CopyFormatInput {
	columns: string[];
	rows: Record<string, unknown>[];
	tableName: string;
	database: string;
}

/**
 * Formats an uploaded `.mjs` filename into a human-readable title:
 * strips `.mjs`, replaces `-`, `_`, or any other non-alphanumeric separators with spaces,
 * and uppercases the first letter of each word.
 */
export function formatCopyScriptName(filename: string): string {
	const base = filename.trim().replace(/\.mjs$/i, '');
	const spaced = base.replace(/[^a-zA-Z0-9]+/g, ' ').trim();
	if (!spaced) return 'Custom Script';
	return spaced
		.split(/\s+/)
		.map((word) => (word ? word[0].toUpperCase() + word.slice(1) : ''))
		.join(' ');
}

export function toCustomCopyFormatId(filename: string): string {
	return `script:${filename}`;
}

export function parseCustomCopyFormatFilename(formatId: string): string | null {
	if (!formatId.startsWith('script:')) return null;
	return formatId.slice('script:'.length) || null;
}

function escapeCsvCell(val: unknown): string {
	if (val === null || val === undefined) return '';
	const raw = typeof val === 'object' ? JSON.stringify(val) : String(val);
	if (/[",\r\n]/.test(raw)) {
		return `"${raw.replace(/"/g, '""')}"`;
	}
	return raw;
}

function formatCsv(columns: string[], rows: Record<string, unknown>[], includeHeader: boolean): string {
	const lines: string[] = [];
	if (includeHeader) {
		lines.push(columns.map((c) => escapeCsvCell(c)).join(','));
	}
	for (const row of rows) {
		lines.push(columns.map((c) => escapeCsvCell(row[c])).join(','));
	}
	return lines.join('\n');
}

function formatListValue(val: unknown): string {
	if (val === null || val === undefined) return 'NULL';
	if (typeof val === 'object') return JSON.stringify(val);
	return String(val);
}

function formatList(columns: string[], rows: Record<string, unknown>[]): string {
	return rows
		.map((row) => columns.map((col) => `${col}: ${formatListValue(row[col])}`).join('\n'))
		.join('\n\n');
}

function formatJson(columns: string[], rows: Record<string, unknown>[]): string {
	const projected = rows.map((row) => {
		const obj: Record<string, unknown> = {};
		for (const col of columns) {
			obj[col] = row[col] === undefined ? null : row[col];
		}
		return obj;
	});
	return JSON.stringify(projected, null, 2);
}

async function runCustomCopyScript(
	script: DbExplorerCopyScript,
	input: CopyFormatInput
): Promise<string> {
	const blob = new Blob([script.content], { type: 'text/javascript' });
	const url = URL.createObjectURL(blob);
	try {
		const mod = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
		const fn =
			typeof mod.default === 'function'
				? mod.default
				: typeof mod.format === 'function'
					? mod.format
					: typeof mod.copy === 'function'
						? mod.copy
						: typeof mod.run === 'function'
							? mod.run
							: null;

		if (!fn) {
			throw new Error(
				`Script "${script.filename}" must export a default function (or named format/copy/run function).`
			);
		}

		const output = await (fn as (ctx: CopyFormatInput) => unknown)(input);
		if (output === null || output === undefined) return '';
		return typeof output === 'string' ? output : JSON.stringify(output, null, 2);
	} finally {
		URL.revokeObjectURL(url);
	}
}

export async function formatGridSelection(
	formatId: string,
	input: CopyFormatInput,
	customScripts: DbExplorerCopyScript[]
): Promise<{ text: string; label: string }> {
	if (formatId === 'csv') {
		return { text: formatCsv(input.columns, input.rows, true), label: 'CSV' };
	}
	if (formatId === 'csv_no_columns') {
		return { text: formatCsv(input.columns, input.rows, false), label: i18n.copy_fmt_csv_no_cols() };
	}
	if (formatId === 'json') {
		return { text: formatJson(input.columns, input.rows), label: 'JSON' };
	}
	if (formatId === 'list') {
		return { text: formatList(input.columns, input.rows), label: i18n.copy_fmt_list() };
	}

	const customFilename = parseCustomCopyFormatFilename(formatId);
	if (customFilename) {
		const script = customScripts.find((s) => s.filename === customFilename);
		if (!script) {
			throw new Error(`Copy script "${customFilename}" not found.`);
		}
		const text = await runCustomCopyScript(script, input);
		return { text, label: script.name };
	}

	return { text: formatCsv(input.columns, input.rows, true), label: 'CSV' };
}
