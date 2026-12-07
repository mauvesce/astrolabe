import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Readable, type Transform } from 'node:stream';
import util from 'node:util';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import type {
	DbConnection,
	DbTableSchema,
	ImporterColumnMapping,
	ImporterCompression,
	ImporterDatasetOption,
	ImporterDatasetRunSummary,
	ImporterDetectedField,
	ImporterDuplicatePolicy,
	ImporterFormat,
	ImporterInferredType,
	ImporterInspectResponse,
	ImporterPreviewResponse,
	ImporterPreviewRow,
	ImporterReadMode,
	ImporterRunResult,
	ImporterTargetColumn,
	ImporterValidationIssue,
	ImporterWriteMode,
	WorkspaceData
} from '$lib/types/workspace';
import { withDbConnection } from '../drivers/db-session';
import { writeBatchRows } from './batch-writer';
import { fetchDatabases, fetchTableSchema, fetchTables } from './introspect';

const gunzipAsync = util.promisify(zlib.gunzip);
const brotliDecompressAsync = util.promisify(zlib.brotliDecompress);

export interface ImporterFileInput {
	filename: string;
	sizeBytes?: number;
	buffer?: Buffer;
	streamFactory?: () => Readable;
	sampleText?: string;
	filePath?: string;
}

export interface ImporterTargetsResult {
	databases: string[];
	tables: string[];
	targetColumns: ImporterTargetColumn[];
	columnsByTable: Record<string, ImporterTargetColumn[]>;
}

export function isArchiveCompression(compression: ImporterCompression): boolean {
	return (
		compression === 'zip' ||
		compression === 'tar' ||
		compression === 'tar.gz' ||
		compression === 'jsonl.tar'
	);
}

export function stripSingleCompressionExt(filename: string): string {
	return filename.replace(/\.(gz|gzip|br|zst|zstd|bz2|bzip2|xz)$/i, '');
}

export function detectFileSpec(filename: string): {
	format: ImporterFormat;
	compression: ImporterCompression;
} {
	const lower = filename.trim().toLowerCase();
	let compression: ImporterCompression = 'none';
	let inner = lower;

	if (lower.endsWith('.jsonl.tar')) {
		compression = 'jsonl.tar';
		inner = lower.slice(0, -4);
	} else if (lower.endsWith('.tar.gz')) {
		compression = 'tar.gz';
		inner = lower.slice(0, -7);
	} else if (lower.endsWith('.tgz')) {
		compression = 'tar.gz';
		inner = lower.slice(0, -4);
	} else if (/\.(tar\.bz2|tbz2|tar\.xz|txz|tar\.zst)$/.test(lower)) {
		compression = 'tar';
		inner = lower.replace(/\.(tar\.bz2|tbz2|tar\.xz|txz|tar\.zst)$/, '');
	} else if (lower.endsWith('.tar')) {
		compression = 'tar';
		inner = lower.slice(0, -4);
	} else if (lower.endsWith('.zip')) {
		compression = 'zip';
		inner = lower.slice(0, -4);
	} else if (lower.endsWith('.gz') || lower.endsWith('.gzip')) {
		compression = 'gzip';
		inner = lower.replace(/\.(gz|gzip)$/, '');
	} else if (lower.endsWith('.br')) {
		compression = 'brotli';
		inner = lower.slice(0, -3);
	} else if (lower.endsWith('.zst') || lower.endsWith('.zstd')) {
		compression = 'zstd';
		inner = lower.replace(/\.(zst|zstd)$/, '');
	} else if (lower.endsWith('.bz2') || lower.endsWith('.bzip2')) {
		compression = 'bzip2';
		inner = lower.replace(/\.(bz2|bzip2)$/, '');
	} else if (lower.endsWith('.xz')) {
		compression = 'xz';
		inner = lower.slice(0, -3);
	}

	let format: ImporterFormat = 'csv';
	if (inner.endsWith('.tsv') || inner.endsWith('.tab')) format = 'tsv';
	else if (inner.endsWith('.jsonl') || inner.endsWith('.ndjson')) format = 'jsonl';
	else if (inner.endsWith('.json')) format = 'json';
	else if (inner.endsWith('.xlsx')) format = 'xlsx';
	else if (inner.endsWith('.xls')) format = 'xls';
	else if (inner.endsWith('.xml')) format = 'xml';
	else if (inner.endsWith('.sql')) format = 'sql';
	else if (inner.endsWith('.parquet')) format = 'parquet';
	else if (inner.endsWith('.csv')) format = 'csv';

	return { format, compression };
}

export function resolveReadMode(
	format: ImporterFormat,
	compression: ImporterCompression
): ImporterReadMode {
	if (isArchiveCompression(compression)) return 'stream';
	if (format === 'xlsx' || format === 'xls' || format === 'json' || format === 'xml') {
		return 'parsed';
	}
	return 'stream';
}

export function inferFieldType(values: unknown[]): ImporterInferredType {
	const nonEmpty = values
		.map((v) => (v === null || v === undefined ? '' : String(v).trim()))
		.filter(Boolean);
	if (nonEmpty.length === 0) return 'string';
	if (nonEmpty.every((v) => /^(true|false)$/i.test(v))) return 'boolean';
	if (nonEmpty.every((v) => /^-?\d+$/.test(v))) return 'integer';
	if (nonEmpty.every((v) => /^-?\d+(\.\d+)?$/.test(v))) return 'decimal';
	if (nonEmpty.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'date';
	if (nonEmpty.every((v) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v))) return 'timestamp';
	if (
		nonEmpty.every(
			(v) => (v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']'))
		)
	) {
		return 'json';
	}
	return 'string';
}

function summarizeColumnsFromRows(rows: Record<string, unknown>[]): ImporterDetectedField[] {
	const keySet = new Set<string>();
	for (const r of rows) {
		for (const k of Object.keys(r)) {
			if (k.trim()) keySet.add(k);
		}
	}
	return Array.from(keySet).map((name) => {
		const rawVals = rows.map((r) => r[name]);
		const strVals = rawVals
			.map((v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)))
			.filter((s) => s !== '');
		return {
			name,
			inferredType: inferFieldType(rawVals),
			nullable: rawVals.some((v) => v === null || v === undefined || v === ''),
			sampleValues: strVals.slice(0, 3)
		};
	});
}

// ---------- Low-level Decompression & Archive Readers (In-Memory / Stream Only) ----------

async function decompressSingleBuffer(
	buf: Buffer,
	compression: ImporterCompression
): Promise<Buffer> {
	if (compression === 'none') return buf;
	if (compression === 'gzip') return await gunzipAsync(buf);
	if (compression === 'brotli') return await brotliDecompressAsync(buf);
	if (compression === 'zstd') {
		const zstdFn = (zlib as unknown as Record<string, unknown>).zstdDecompress;
		if (typeof zstdFn === 'function') {
			return await util.promisify(zstdFn as (b: Buffer, cb: (e: Error | null, out: Buffer) => void) => void)(buf);
		}
		throw new Error('Zstandard (.zst) decompression is not supported by this Node runtime. Use .gz or .br.');
	}
	throw new Error(`Compression codec "${compression}" requires extracting before importing.`);
}

function createDecompressStream(
	source: Readable,
	compression: ImporterCompression
): Readable {
	if (compression === 'none') return source;
	if (compression === 'gzip' || compression === 'tar.gz') {
		return source.pipe(zlib.createGunzip());
	}
	if (compression === 'brotli') {
		return source.pipe(zlib.createBrotliDecompress());
	}
	if (compression === 'zstd') {
		const createZstd = (zlib as unknown as Record<string, unknown>).createZstdDecompress;
		if (typeof createZstd === 'function') {
			return source.pipe((createZstd as () => Transform)());
		}
		throw new Error('Zstandard (.zst) streaming is not supported by this Node runtime.');
	}
	throw new Error(`Streaming codec "${compression}" is not supported.`);
}

interface ArchiveEntry {
	name: string;
	buffer: Buffer;
}

function parseTarBuffer(tarBuf: Buffer): ArchiveEntry[] {
	const entries: ArchiveEntry[] = [];
	let offset = 0;
	while (offset + 512 <= tarBuf.length) {
		const header = tarBuf.subarray(offset, offset + 512);
		const isZeroBlock = header.every((b) => b === 0);
		if (isZeroBlock) break;

		const rawName = header.subarray(0, 100).toString('utf-8').replace(/\0.*$/, '').trim();
		const prefix = header.subarray(345, 500).toString('utf-8').replace(/\0.*$/, '').trim();
		const fullName = prefix ? `${prefix}/${rawName}` : rawName;
		const sizeOctal = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
		const typeFlag = header.subarray(156, 157).toString('ascii') || '0';
		const size = sizeOctal ? Number.parseInt(sizeOctal, 8) || 0 : 0;
		offset += 512;

		const dataEnd = Math.min(offset + size, tarBuf.length);
		if (fullName && (typeFlag === '0' || typeFlag === '\0') && !fullName.startsWith('__MACOSX/')) {
			entries.push({
				name: path.basename(fullName),
				buffer: tarBuf.subarray(offset, dataEnd)
			});
		}
		const paddedSize = Math.ceil(size / 512) * 512;
		offset += paddedSize;
	}
	return entries;
}

async function resolveInputBuffer(input: ImporterFileInput): Promise<Buffer | null> {
	if (input.buffer) return input.buffer;
	if (input.streamFactory) {
		const stream = input.streamFactory();
		const chunks: Buffer[] = [];
		for await (const chunk of stream) {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		}
		return Buffer.concat(chunks);
	}
	if (input.filePath) {
		const cleaned = input.filePath.trim();
		if (cleaned.includes('\0')) throw new Error('Invalid local file path.');
		return await fs.readFile(cleaned);
	}
	if (input.sampleText !== undefined && input.sampleText !== '') {
		return Buffer.from(input.sampleText, 'utf-8');
	}
	return null;
}

function createRawInputStream(input: ImporterFileInput): Readable | null {
	if (input.streamFactory) return input.streamFactory();
	if (input.buffer) return Readable.from(input.buffer);
	if (input.filePath) {
		const cleaned = input.filePath.trim();
		if (cleaned.includes('\0')) throw new Error('Invalid local file path.');
		return createReadStream(cleaned);
	}
	if (input.sampleText !== undefined && input.sampleText !== '') {
		return Readable.from(Buffer.from(input.sampleText, 'utf-8'));
	}
	return null;
}

async function extractArchiveEntries(
	input: ImporterFileInput,
	compression: ImporterCompression
): Promise<ArchiveEntry[]> {
	const raw = await resolveInputBuffer(input);
	if (!raw) throw new Error('Uploaded archive data is required.');
	if (compression === 'zip') {
		const zip = await JSZip.loadAsync(raw);
		const out: ArchiveEntry[] = [];
		for (const [entryPath, obj] of Object.entries(zip.files)) {
			if (obj.dir || entryPath.startsWith('__MACOSX/')) continue;
			const buf = await obj.async('nodebuffer');
			out.push({ name: path.basename(entryPath), buffer: buf });
		}
		return out;
	}
	if (compression === 'tar.gz') {
		const tarBuf = await gunzipAsync(raw);
		return parseTarBuffer(tarBuf);
	}
	if (compression === 'tar' || compression === 'jsonl.tar') {
		return parseTarBuffer(raw);
	}
	return [];
}

// ---------- Format Parsers ----------

function parseDelimitedLine(line: string, delim: string): string[] {
	const out: string[] = [];
	let cur = '';
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (inQuotes) {
			if (ch === '"' && line[i + 1] === '"') {
				cur += '"';
				i++;
			} else if (ch === '"') {
				inQuotes = false;
			} else {
				cur += ch;
			}
		} else if (ch === '"') {
			inQuotes = true;
		} else if (ch === delim) {
			out.push(cur.trim());
			cur = '';
		} else {
			cur += ch;
		}
	}
	out.push(cur.trim());
	return out;
}

async function* streamDelimitedBatches(
	stream: Readable,
	delim: string,
	batchSize: number,
	maxRows?: number
): AsyncGenerator<Record<string, unknown>[]> {
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	let headers: string[] | null = null;
	let batch: Record<string, unknown>[] = [];
	let yielded = 0;

	try {
		for await (const rawLine of rl) {
			const line = rawLine.replace(/^\uFEFF/, '');
			if (!line.trim()) continue;
			if (!headers) {
				headers = parseDelimitedLine(line, delim).map((h, i) => h || `col_${i + 1}`);
				continue;
			}
			const parts = parseDelimitedLine(line, delim);
			const row: Record<string, unknown> = {};
			headers.forEach((h, i) => {
				row[h] = parts[i] ?? '';
			});
			batch.push(row);
			yielded++;
			if (batch.length >= batchSize) {
				yield batch;
				batch = [];
			}
			if (maxRows !== undefined && yielded >= maxRows) {
				break;
			}
		}
		if (batch.length > 0) {
			yield batch;
		}
	} finally {
		rl.close();
		stream.destroy();
	}
}

async function* streamJsonlBatches(
	stream: Readable,
	batchSize: number,
	maxRows?: number
): AsyncGenerator<Record<string, unknown>[]> {
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	let batch: Record<string, unknown>[] = [];
	let yielded = 0;

	try {
		for await (const rawLine of rl) {
			const line = rawLine.replace(/^\uFEFF/, '').trim();
			if (!line) continue;
			const parsed = JSON.parse(line) as unknown;
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				batch.push(parsed as Record<string, unknown>);
				yielded++;
			}
			if (batch.length >= batchSize) {
				yield batch;
				batch = [];
			}
			if (maxRows !== undefined && yielded >= maxRows) {
				break;
			}
		}
		if (batch.length > 0) {
			yield batch;
		}
	} finally {
		rl.close();
		stream.destroy();
	}
}

function parseJsonDocument(text: string): Record<string, unknown>[] {
	const parsed = JSON.parse(text.replace(/^\uFEFF/, '').trim()) as unknown;
	const arr = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? Object.values(parsed as Record<string, unknown>).find((v) => Array.isArray(v))
			: null;
	if (!Array.isArray(arr)) return [];
	return arr.filter((item): item is Record<string, unknown> =>
		Boolean(item && typeof item === 'object' && !Array.isArray(item))
	);
}

function unwrapExcelCell(val: ExcelJS.CellValue): unknown {
	if (val === null || val === undefined) return '';
	if (val instanceof Date) return val.toISOString();
	if (typeof val === 'object') {
		if ('result' in val && val.result !== undefined) return unwrapExcelCell(val.result as ExcelJS.CellValue);
		if ('richText' in val && Array.isArray(val.richText)) {
			return val.richText.map((r) => r.text).join('');
		}
		if ('text' in val && typeof val.text === 'string') return val.text;
		return JSON.stringify(val);
	}
	return val;
}

async function parseWorkbookDatasets(
	buffer: Buffer
): Promise<Array<{ name: string; rows: Record<string, unknown>[] }>> {
	const workbook = new ExcelJS.Workbook();
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	await workbook.xlsx.load(buffer as any);
	const out: Array<{ name: string; rows: Record<string, unknown>[] }> = [];

	workbook.eachSheet((sheet) => {
		let headers: string[] = [];
		const rows: Record<string, unknown>[] = [];
		sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
			const values = row.values as ExcelJS.CellValue[];
			// ExcelJS row.values is 1-indexed
			const cells = values.slice(1).map(unwrapExcelCell);
			if (rowNumber === 1 || headers.length === 0) {
				headers = cells.map((c, idx) => String(c || '').trim() || `col_${idx + 1}`);
				return;
			}
			const obj: Record<string, unknown> = {};
			headers.forEach((h, idx) => {
				obj[h] = cells[idx] ?? '';
			});
			rows.push(obj);
		});
		if (headers.length > 0) {
			out.push({ name: sheet.name, rows });
		}
	});
	return out;
}

function parseXmlDatasets(xmlText: string): Array<{ name: string; rows: Record<string, unknown>[] }> {
	const parser = new XMLParser({
		ignoreAttributes: false,
		attributeNamePrefix: '@_'
	});
	const doc = parser.parse(xmlText) as Record<string, unknown>;
	const datasets: Array<{ name: string; rows: Record<string, unknown>[] }> = [];

	const collect = (node: unknown, pathLabel: string) => {
		if (Array.isArray(node)) {
			const objs = node.filter((v): v is Record<string, unknown> =>
				Boolean(v && typeof v === 'object' && !Array.isArray(v))
			);
			if (objs.length > 0) {
				datasets.push({ name: pathLabel, rows: objs });
			}
			return;
		}
		if (node && typeof node === 'object') {
			for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
				if (k.startsWith('?') || k.startsWith('@_')) continue;
				collect(v, k);
			}
		}
	};

	collect(doc, 'records');
	return datasets;
}

function parseSqlValueToken(token: string): unknown {
	const t = token.trim();
	if (/^null$/i.test(t)) return null;
	if (/^true$/i.test(t)) return true;
	if (/^false$/i.test(t)) return false;
	if (/^-?\d+$/.test(t)) {
		const n = Number(t);
		return Number.isSafeInteger(n) ? n : t;
	}
	if (/^-?\d+\.\d+$/.test(t)) return Number(t);
	if (t.startsWith("'") && t.endsWith("'")) {
		return t.slice(1, -1).replace(/''/g, "'").replace(/\\'/g, "'");
	}
	return t;
}

function splitSqlValuesTuple(inner: string): unknown[] {
	const vals: unknown[] = [];
	let cur = '';
	let inQuote = false;
	for (let i = 0; i < inner.length; i++) {
		const ch = inner[i];
		if (inQuote) {
			if (ch === "'" && inner[i + 1] === "'") {
				cur += "''";
				i++;
			} else if (ch === '\\' && inner[i + 1]) {
				cur += ch + inner[i + 1];
				i++;
			} else if (ch === "'") {
				inQuote = false;
				cur += ch;
			} else {
				cur += ch;
			}
		} else if (ch === "'") {
			inQuote = true;
			cur += ch;
		} else if (ch === ',') {
			vals.push(parseSqlValueToken(cur));
			cur = '';
		} else {
			cur += ch;
		}
	}
	if (cur.trim().length > 0) {
		vals.push(parseSqlValueToken(cur));
	}
	return vals;
}

function parseSqlDumpDatasets(
	sqlText: string,
	maxRowsPerTable?: number
): Array<{ name: string; rows: Record<string, unknown>[] }> {
	const byTable = new Map<string, Record<string, unknown>[]>();
	const stmtRegex =
		/INSERT\s+INTO\s+[`"\[]?([A-Za-z0-9_.$-]+)[`"\]]?\s*(?:\(([^)]+)\))?\s*VALUES\s*([\s\S]*?);/gi;

	let match: RegExpExecArray | null;
	while ((match = stmtRegex.exec(sqlText)) !== null) {
		const tableName = match[1];
		const label = `INSERT INTO ${tableName}`;
		const existing = byTable.get(label) ?? [];
		if (maxRowsPerTable !== undefined && existing.length >= maxRowsPerTable) {
			continue;
		}
		const cols = match[2]
			? match[2]
					.split(',')
					.map((c) => c.replace(/[`"\[\]\s]/g, ''))
					.filter(Boolean)
			: null;

		const tuplesSection = match[3];
		let i = 0;
		while (i < tuplesSection.length) {
			if (tuplesSection[i] === '(') {
				let depth = 1;
				let inQuote = false;
				let j = i + 1;
				while (j < tuplesSection.length && depth > 0) {
					const ch = tuplesSection[j];
					if (inQuote) {
						if (ch === "'" && tuplesSection[j + 1] === "'") {
							j += 2;
							continue;
						}
						if (ch === '\\') {
							j += 2;
							continue;
						}
						if (ch === "'") inQuote = false;
					} else {
						if (ch === "'") inQuote = true;
						else if (ch === '(') depth++;
						else if (ch === ')') depth--;
					}
					j++;
				}
				const tupleInner = tuplesSection.slice(i + 1, j - 1);
				const values = splitSqlValuesTuple(tupleInner);
				const row: Record<string, unknown> = {};
				values.forEach((v, idx) => {
					const key = cols?.[idx] ?? `col_${idx + 1}`;
					row[key] = v;
				});
				existing.push(row);
				if (maxRowsPerTable !== undefined && existing.length >= maxRowsPerTable) break;
				i = j;
			} else {
				i++;
			}
		}
		byTable.set(label, existing);
	}

	return Array.from(byTable.entries()).map(([name, rows]) => ({ name, rows }));
}

// ---------- Dataset Streaming / Extraction Dispatcher ----------

async function collectSampleRowsFromStream(
	stream: Readable,
	format: ImporterFormat,
	maxRows = 25
): Promise<Record<string, unknown>[]> {
	if (format === 'csv' || format === 'tsv') {
		const delim = format === 'tsv' ? '\t' : ',';
		const rows: Record<string, unknown>[] = [];
		for await (const chunk of streamDelimitedBatches(stream, delim, maxRows, maxRows)) {
			rows.push(...chunk);
			if (rows.length >= maxRows) break;
		}
		return rows.slice(0, maxRows);
	}
	if (format === 'jsonl') {
		const rows: Record<string, unknown>[] = [];
		for await (const chunk of streamJsonlBatches(stream, maxRows, maxRows)) {
			rows.push(...chunk);
			if (rows.length >= maxRows) break;
		}
		return rows.slice(0, maxRows);
	}
	return [];
}

async function* iterateDatasetBatches(
	input: ImporterFileInput,
	datasetName: string,
	batchSize: number,
	maxRows?: number
): AsyncGenerator<Record<string, unknown>[]> {
	const { format, compression } = detectFileSpec(input.filename);

	if (isArchiveCompression(compression)) {
		const entries = await extractArchiveEntries(input, compression);
		const target =
			entries.find((e) => e.name.toLowerCase() === datasetName.toLowerCase()) ?? entries[0];
		if (!target) {
			throw new Error(`Dataset "${datasetName}" not found inside archive "${input.filename}".`);
		}
		yield* iterateDatasetBatches(
			{
				filename: target.name,
				buffer: target.buffer
			},
			target.name,
			batchSize,
			maxRows
		);
		return;
	}

	if (format === 'parquet') {
		throw new Error(
			'Direct Parquet binary decoding is not enabled on this server. Export as .jsonl.gz or .csv.gz or pipe via Command Mode.'
		);
	}

	// Streamed plain or compressed formats (csv, tsv, jsonl)
	if (format === 'csv' || format === 'tsv' || format === 'jsonl') {
		const rawStream = createRawInputStream(input);
		if (!rawStream) throw new Error('No uploaded file stream or sample data was provided.');
		const decompressedStream = createDecompressStream(rawStream, compression);
		if (format === 'jsonl') {
			yield* streamJsonlBatches(decompressedStream, batchSize, maxRows);
		} else {
			yield* streamDelimitedBatches(
				decompressedStream,
				format === 'tsv' ? '\t' : ',',
				batchSize,
				maxRows
			);
		}
		return;
	}

	// Parsed document formats (json, xlsx, xls, xml, sql)
	const rawBuf = await resolveInputBuffer(input);
	if (!rawBuf) throw new Error('Uploaded file content is required for this format.');
	const buf = await decompressSingleBuffer(rawBuf, compression);

	let rows: Record<string, unknown>[] = [];
	if (format === 'json') {
		rows = parseJsonDocument(buf.toString('utf-8'));
	} else if (format === 'xlsx' || format === 'xls') {
		const sheets = await parseWorkbookDatasets(buf);
		const matched =
			sheets.find((s) => s.name.toLowerCase() === datasetName.toLowerCase()) ?? sheets[0];
		rows = matched?.rows ?? [];
	} else if (format === 'xml') {
		const collections = parseXmlDatasets(buf.toString('utf-8'));
		const matched =
			collections.find((c) => c.name.toLowerCase() === datasetName.toLowerCase()) ??
			collections[0];
		rows = matched?.rows ?? [];
	} else if (format === 'sql') {
		const sqlSets = parseSqlDumpDatasets(buf.toString('utf-8'), maxRows);
		const matched =
			sqlSets.find((s) => s.name.toLowerCase() === datasetName.toLowerCase()) ?? sqlSets[0];
		rows = matched?.rows ?? [];
	}

	const limited = maxRows !== undefined ? rows.slice(0, maxRows) : rows;
	for (let i = 0; i < limited.length; i += batchSize) {
		yield limited.slice(i, i + batchSize);
	}
}

// ---------- Mapping, Transform & Validation ----------

export function applyColumnTransform(value: unknown, mapping: ImporterColumnMapping): unknown {
	const isNil = value === null || value === undefined;
	const str = isNil ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
	switch (mapping.transform) {
		case 'trim':
			return str.trim();
		case 'lowercase':
			return str.trim().toLowerCase();
		case 'uppercase':
			return str.trim().toUpperCase();
		case 'null_if_empty':
			return str.trim() === '' ? null : isNil ? null : value;
		case 'default_value':
			return str.trim() === '' ? (mapping.transformParam ?? '') : value;
		case 'to_integer': {
			if (str.trim() === '') return null;
			const n = Number.parseInt(str, 10);
			return Number.isNaN(n) ? str : n;
		}
		case 'to_decimal': {
			if (str.trim() === '') return null;
			const n = Number.parseFloat(str);
			return Number.isNaN(n) ? str : n;
		}
		case 'to_boolean':
			if (typeof value === 'boolean') return value;
			if (/^(true|1|yes|y)$/i.test(str.trim())) return true;
			if (/^(false|0|no|n)$/i.test(str.trim())) return false;
			return str;
		case 'to_iso_date': {
			const trimmed = str.trim();
			if (!trimmed) return null;
			const parsed = new Date(trimmed);
			return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString().slice(0, 10);
		}
		case 'json_stringify':
			return typeof value === 'string' ? value : JSON.stringify(value ?? null);
		default:
			return value === '' ? null : value;
	}
}

export function transformAndValidateRow(
	raw: Record<string, unknown>,
	rowNum: number,
	activeMappings: ImporterColumnMapping[],
	targetCols: ImporterTargetColumn[],
	seenKeys: Set<string>,
	keyCols: string[]
): {
	mappedValues: Record<string, unknown>;
	displayValues: Record<string, unknown>;
	issues: ImporterValidationIssue[];
} {
	const mappedValues: Record<string, unknown> = {};
	const displayValues: Record<string, unknown> = {};
	const issues: ImporterValidationIssue[] = [];

	for (const m of activeMappings) {
		const displayCol = m.outputName || m.targetColumn;
		const rawVal = Object.prototype.hasOwnProperty.call(raw, m.sourceField) ? raw[m.sourceField] : null;
		const transformed = applyColumnTransform(rawVal, m);
		mappedValues[m.targetColumn] = transformed;
		displayValues[displayCol] = transformed;

		const targetMeta = targetCols.find((tc) => tc.name === m.targetColumn);
		const strVal =
			transformed === null || transformed === undefined
				? ''
				: typeof transformed === 'object'
					? JSON.stringify(transformed)
					: String(transformed);

		const isRequired = Boolean(m.required || (targetMeta && !targetMeta.nullable && targetMeta.defaultValue === null));
		if (isRequired && strVal.trim() === '') {
			issues.push({
				rowIndex: rowNum,
				sourceField: m.sourceField,
				targetColumn: m.targetColumn,
				severity: 'error',
				kind: 'missing_required',
				message: `Missing required NOT NULL value for "${m.targetColumn}".`,
				rawValue: String(rawVal ?? '')
			});
			continue;
		}

		if (!targetMeta || strVal.trim() === '') continue;

		const dt = targetMeta.dataType.toLowerCase();
		if ((dt.includes('int') || dt === 'serial' || dt === 'bigserial') && !/^-?\d+$/.test(strVal)) {
			issues.push({
				rowIndex: rowNum,
				sourceField: m.sourceField,
				targetColumn: m.targetColumn,
				severity: 'error',
				kind: 'type_mismatch',
				message: `Expected integer (${targetMeta.dataType}) for "${m.targetColumn}", got "${strVal}".`,
				rawValue: String(rawVal ?? '')
			});
		} else if (
			(dt.includes('decimal') || dt.includes('numeric') || dt.includes('float') || dt.includes('double')) &&
			Number.isNaN(Number(strVal))
		) {
			issues.push({
				rowIndex: rowNum,
				sourceField: m.sourceField,
				targetColumn: m.targetColumn,
				severity: 'error',
				kind: 'type_mismatch',
				message: `Expected numeric (${targetMeta.dataType}) for "${m.targetColumn}", got "${strVal}".`,
				rawValue: String(rawVal ?? '')
			});
		} else if (
			(dt === 'date' || dt.includes('timestamp') || dt === 'datetime') &&
			!/^\d{4}-\d{2}-\d{2}/.test(strVal) &&
			Number.isNaN(Date.parse(strVal))
		) {
			issues.push({
				rowIndex: rowNum,
				sourceField: m.sourceField,
				targetColumn: m.targetColumn,
				severity: 'error',
				kind: 'type_mismatch',
				message: `Invalid date/timestamp "${strVal}" for "${m.targetColumn}".`,
				rawValue: String(rawVal ?? '')
			});
		} else if (
			(dt === 'boolean' || dt === 'bool' || dt === 'tinyint(1)') &&
			typeof transformed !== 'boolean' &&
			!/^(true|false|0|1)$/i.test(strVal)
		) {
			issues.push({
				rowIndex: rowNum,
				sourceField: m.sourceField,
				targetColumn: m.targetColumn,
				severity: 'error',
				kind: 'type_mismatch',
				message: `Invalid boolean value "${strVal}" for "${m.targetColumn}".`,
				rawValue: String(rawVal ?? '')
			});
		}
	}

	if (keyCols.length > 0) {
		const keyParts = keyCols.map((k) => mappedValues[k]);
		if (keyParts.every((p) => p !== null && p !== undefined && String(p).trim() !== '')) {
			const composite = keyParts.map(String).join('\x00');
			if (seenKeys.has(composite)) {
				issues.push({
					rowIndex: rowNum,
					sourceField: keyCols.join(', '),
					targetColumn: keyCols.join(', '),
					severity: 'warning',
					kind: 'invalid_record',
					message: `Duplicate key (${keyParts.join(', ')}) in input — duplicate policy will apply.`,
					rawValue: keyParts.join(', ')
				});
			} else {
				seenKeys.add(composite);
			}
		}
	}

	return { mappedValues, displayValues, issues };
}

function dbSchemaToTargetColumns(schema: DbTableSchema): ImporterTargetColumn[] {
	return schema.columns.map((c) => ({
		name: c.name,
		dataType: c.length ? `${c.dataType}(${c.length})` : c.dataType,
		nullable: c.nullable,
		isPrimaryKey: c.isPrimaryKey,
		defaultValue: c.defaultValue
	}));
}

// ---------- Public Importer Operations ----------

export async function getImporterTargets(
	workspace: WorkspaceData,
	options: {
		connectionId?: string;
		database?: string;
		targetTable?: string;
		refresh?: boolean;
	}
): Promise<ImporterTargetsResult> {
	const dbConns = workspace.connections.filter((c): c is DbConnection => c.type === 'db');
	const connId = options.connectionId?.trim();
	const conn = connId ? dbConns.find((c) => c.id === connId) : undefined;
	if (!conn) {
		return {
			databases: [],
			tables: [],
			targetColumns: [],
			columnsByTable: {}
		};
	}

	const databases = await fetchDatabases(workspace, conn.id, { refresh: options.refresh });
	const activeDb = options.database?.trim() || conn.database || databases[0] || '';
	const tableSummaries = activeDb
		? await fetchTables(workspace, conn.id, activeDb, { refresh: options.refresh })
		: [];
	const tables = tableSummaries.map((t) => t.name);

	const activeTable =
		options.targetTable?.trim() && tables.includes(options.targetTable.trim())
			? options.targetTable.trim()
			: '';

	let targetColumns: ImporterTargetColumn[] = [];
	const columnsByTable: Record<string, ImporterTargetColumn[]> = {};
	if (activeTable) {
		const schema = await fetchTableSchema(workspace, conn.id, activeDb, activeTable, {
			refresh: options.refresh
		});
		targetColumns = dbSchemaToTargetColumns(schema);
		columnsByTable[activeTable] = targetColumns;
	}

	return {
		databases,
		tables,
		targetColumns,
		columnsByTable
	};
}

export async function getImporterTableColumns(
	workspace: WorkspaceData,
	options: {
		connectionId?: string;
		database?: string;
		targetTable: string;
		refresh?: boolean;
	}
): Promise<ImporterTargetColumn[]> {
	const dbConns = workspace.connections.filter((c): c is DbConnection => c.type === 'db');
	const connId = options.connectionId?.trim();
	const conn = connId ? dbConns.find((c) => c.id === connId) : undefined;
	if (!conn || !options.targetTable.trim()) return [];
	const activeDb = options.database?.trim() || conn.database;
	const schema = await fetchTableSchema(
		workspace,
		conn.id,
		activeDb,
		options.targetTable.trim(),
		{ refresh: options.refresh }
	);
	return dbSchemaToTargetColumns(schema);
}

export async function inspectImportSource(
	workspace: WorkspaceData,
	input: ImporterFileInput,
	targetHint?: {
		connectionId?: string;
		database?: string;
		targetTable?: string;
	}
): Promise<ImporterInspectResponse> {
	const { format, compression } = detectFileSpec(input.filename);
	const readMode = resolveReadMode(format, compression);
	const datasets: ImporterDatasetOption[] = [];
	let rawSampleSnippet: string | undefined;

	if (isArchiveCompression(compression)) {
		const entries = await extractArchiveEntries(input, compression);
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i];
			const entrySpec = detectFileSpec(entry.name);
			const entryMode = resolveReadMode(entrySpec.format, entrySpec.compression);

			if (entrySpec.format === 'xlsx' || entrySpec.format === 'xls') {
				const sheets = await parseWorkbookDatasets(entry.buffer);
				sheets.forEach((sheet, sIdx) => {
					datasets.push({
						id: `entry_${i}_sheet_${sIdx}`,
						name: `${entry.name}#${sheet.name}`,
						kind: 'sheet',
						format: entrySpec.format,
						readMode: 'parsed',
						rowCount: sheet.rows.length,
						columns: summarizeColumnsFromRows(sheet.rows.slice(0, 25))
					});
				});
			} else if (entrySpec.format === 'json') {
				const rows = parseJsonDocument(entry.buffer.toString('utf-8'));
				datasets.push({
					id: `entry_${i}`,
					name: entry.name,
					kind: 'file',
					format: 'json',
					readMode: 'parsed',
					rowCount: rows.length,
					columns: summarizeColumnsFromRows(rows.slice(0, 25))
				});
			} else if (entrySpec.format === 'xml') {
				const collections = parseXmlDatasets(entry.buffer.toString('utf-8'));
				const rows = collections[0]?.rows ?? [];
				datasets.push({
					id: `entry_${i}`,
					name: entry.name,
					kind: 'file',
					format: 'xml',
					readMode: 'parsed',
					rowCount: rows.length,
					columns: summarizeColumnsFromRows(rows.slice(0, 25))
				});
			} else if (entrySpec.format === 'sql') {
				const sets = parseSqlDumpDatasets(entry.buffer.toString('utf-8'), 25);
				const rows = sets[0]?.rows ?? [];
				datasets.push({
					id: `entry_${i}`,
					name: entry.name,
					kind: 'file',
					format: 'sql',
					readMode: 'stream',
					columns: summarizeColumnsFromRows(rows)
				});
			} else {
				const stream = createDecompressStream(Readable.from(entry.buffer), entrySpec.compression);
				const sampleRows = await collectSampleRowsFromStream(stream, entrySpec.format, 25);
				datasets.push({
					id: `entry_${i}`,
					name: entry.name,
					kind: 'file',
					format: entrySpec.format,
					readMode: 'stream',
					columns: summarizeColumnsFromRows(sampleRows)
				});
				if (!rawSampleSnippet && sampleRows.length > 0) {
					rawSampleSnippet = entry.buffer.subarray(0, 1200).toString('utf-8');
				}
			}
		}
	} else if (format === 'xlsx' || format === 'xls') {
		const rawBuf = await resolveInputBuffer(input);
		if (!rawBuf) throw new Error('Excel file upload is required to inspect sheets.');
		const buf = await decompressSingleBuffer(rawBuf, compression);
		const sheets = await parseWorkbookDatasets(buf);
		sheets.forEach((sheet, idx) => {
			datasets.push({
				id: `sheet_${idx}`,
				name: sheet.name,
				kind: 'sheet',
				format,
				readMode: 'parsed',
				rowCount: sheet.rows.length,
				columns: summarizeColumnsFromRows(sheet.rows.slice(0, 25))
			});
		});
	} else if (format === 'json') {
		const rawBuf = await resolveInputBuffer(input);
		if (!rawBuf) throw new Error('JSON file content is required.');
		const buf = await decompressSingleBuffer(rawBuf, compression);
		const text = buf.toString('utf-8');
		const rows = parseJsonDocument(text);
		rawSampleSnippet = text.slice(0, 1200);
		datasets.push({
			id: 'ds_primary',
			name: stripSingleCompressionExt(input.filename) || input.filename,
			kind: compression !== 'none' ? 'file' : 'root',
			format: 'json',
			readMode: 'parsed',
			rowCount: rows.length,
			columns: summarizeColumnsFromRows(rows.slice(0, 25))
		});
	} else if (format === 'xml') {
		const rawBuf = await resolveInputBuffer(input);
		if (!rawBuf) throw new Error('XML file content is required.');
		const buf = await decompressSingleBuffer(rawBuf, compression);
		const text = buf.toString('utf-8');
		const collections = parseXmlDatasets(text);
		rawSampleSnippet = text.slice(0, 1200);
		collections.forEach((col, idx) => {
			datasets.push({
				id: `xml_${idx}`,
				name: col.name,
				kind: 'root',
				format: 'xml',
				readMode: 'parsed',
				rowCount: col.rows.length,
				columns: summarizeColumnsFromRows(col.rows.slice(0, 25))
			});
		});
	} else if (format === 'sql') {
		const rawBuf = await resolveInputBuffer(input);
		if (!rawBuf) throw new Error('SQL file content is required.');
		const buf = await decompressSingleBuffer(rawBuf, compression);
		const text = buf.toString('utf-8');
		const sqlSets = parseSqlDumpDatasets(text, 25);
		rawSampleSnippet = text.slice(0, 1200);
		sqlSets.forEach((s, idx) => {
			datasets.push({
				id: `tbl_${idx}`,
				name: s.name,
				kind: 'table',
				format: 'sql',
				readMode: 'stream',
				columns: summarizeColumnsFromRows(s.rows)
			});
		});
	} else if (format === 'parquet') {
		throw new Error('Direct Parquet inspection is not supported natively yet. Export as .jsonl.gz or .csv.gz.');
	} else {
		// CSV, TSV, JSONL (plain or single-compressed like .jsonl.gz / .csv.gz)
		// When sampleText is already decompressed by client for CSV/TSV/JSONL, use directly; otherwise decompress stream
		let stream: Readable | null = null;
		if (input.sampleText && (compression === 'none' || !input.buffer && !input.streamFactory && !input.filePath)) {
			stream = Readable.from(Buffer.from(input.sampleText, 'utf-8'));
			rawSampleSnippet = input.sampleText.slice(0, 1200);
		} else {
			const raw = createRawInputStream(input);
			if (!raw) throw new Error('File stream or sample data is required.');
			stream = createDecompressStream(raw, compression);
		}
		const sampleRows = await collectSampleRowsFromStream(stream, format, 25);
		const displayName =
			compression !== 'none' ? stripSingleCompressionExt(input.filename) || input.filename : input.filename;
		datasets.push({
			id: 'ds_primary',
			name: displayName,
			kind: compression !== 'none' ? 'file' : 'root',
			format,
			readMode: 'stream',
			columns: summarizeColumnsFromRows(sampleRows)
		});
	}

	if (datasets.length === 0) {
		throw new Error(`No readable records or headers found in "${input.filename}".`);
	}

	let targets: ImporterTargetsResult = {
		databases: [],
		tables: [],
		targetColumns: [],
		columnsByTable: {}
	};
	if (targetHint?.connectionId) {
		try {
			targets = await getImporterTargets(workspace, targetHint);
		} catch {
			// File inspection still succeeds even if target DB is temporarily unreachable
		}
	}

	return {
		filename: input.filename,
		sizeBytes: input.sizeBytes ?? input.buffer?.length ?? 0,
		compression,
		detectedFormat: format,
		readMode,
		rootEntryName: compression !== 'none' ? datasets[0]?.name : undefined,
		datasets,
		selectedDatasetId: datasets[0]?.id || '',
		targetColumns: targets.targetColumns,
		columnsByTable: targets.columnsByTable,
		tables: targets.tables,
		rawSampleSnippet
	};
}

export async function validateImportDataset(
	workspace: WorkspaceData,
	options: {
		input?: ImporterFileInput;
		rows?: Record<string, unknown>[];
		datasetName: string;
		connectionId?: string;
		database?: string;
		targetTable: string;
		mappings: ImporterColumnMapping[];
		targetColumns?: ImporterTargetColumn[];
		readMode?: ImporterReadMode;
		parsedRowCount?: number;
		keyColumns?: string[];
	}
): Promise<ImporterPreviewResponse> {
	const activeMappings = options.mappings.filter((m) => !m.ignore && m.targetColumn);
	let targetCols = options.targetColumns ?? [];
	if (targetCols.length === 0 && options.connectionId && options.targetTable) {
		targetCols = await getImporterTableColumns(workspace, {
			connectionId: options.connectionId,
			database: options.database,
			targetTable: options.targetTable
		});
	}

	const keyCols =
		options.keyColumns && options.keyColumns.length > 0
			? options.keyColumns
			: targetCols.filter((c) => c.isPrimaryKey).map((c) => c.name);

	const rawRows: Record<string, unknown>[] = [];
	if (Array.isArray(options.rows)) {
		rawRows.push(...options.rows.slice(0, 50));
	} else if (options.input) {
		for await (const chunk of iterateDatasetBatches(options.input, options.datasetName, 50, 50)) {
			rawRows.push(...chunk);
			if (rawRows.length >= 50) break;
		}
	}

	const columns = activeMappings.map((m) => m.outputName || m.targetColumn);
	const seenKeys = new Set<string>();
	const allIssues: ImporterValidationIssue[] = [];
	const rows: ImporterPreviewRow[] = rawRows.map((raw, idx) => {
		const rowNum = idx + 1;
		const { displayValues, issues } = transformAndValidateRow(
			raw,
			rowNum,
			activeMappings,
			targetCols,
			seenKeys,
			keyCols
		);
		allIssues.push(...issues);
		const hasErr = issues.some((i) => i.severity === 'error');
		const hasWarn = issues.some((i) => i.severity === 'warning');
		return {
			rowIndex: rowNum,
			values: displayValues,
			status: hasErr ? 'error' : hasWarn ? 'warning' : 'valid',
			issues
		};
	});

	const readMode: ImporterReadMode = options.readMode === 'parsed' ? 'parsed' : 'stream';
	return {
		columns,
		rows,
		readMode,
		...(readMode === 'parsed'
			? { totalRows: options.parsedRowCount ?? rawRows.length }
			: {}),
		validCount: rows.filter((r) => r.status === 'valid').length,
		warningCount: rows.filter((r) => r.status === 'warning').length,
		errorCount: rows.filter((r) => r.status === 'error').length,
		issues: allIssues
	};
}

export interface ExecuteImportDatasetRun {
	datasetName: string;
	connectionId?: string;
	database?: string;
	targetTable: string;
	mappings: ImporterColumnMapping[];
	rows?: Record<string, unknown>[];
	readMode?: ImporterReadMode;
	parsedRowCount?: number;
}

export async function executeDataImport(
	workspace: WorkspaceData,
	options: {
		input?: ImporterFileInput;
		defaultConnectionId?: string;
		defaultDatabase?: string;
		datasetRuns: ExecuteImportDatasetRun[];
		writeMode?: ImporterWriteMode;
		duplicatePolicy?: ImporterDuplicatePolicy;
		keyColumns?: string[];
		batchSize?: number;
		stopOnError?: boolean;
	}
): Promise<ImporterRunResult> {
	const startedAt = Date.now();
	const writeMode: ImporterWriteMode =
		options.writeMode === 'update' || options.writeMode === 'upsert'
			? options.writeMode
			: 'insert';
	const duplicatePolicy: ImporterDuplicatePolicy = options.duplicatePolicy || 'skip';
	const batchSize = Math.max(1, Math.min(5000, Number(options.batchSize) || 500));

	const validRuns = options.datasetRuns.filter(
		(r) =>
			r.targetTable?.trim() &&
			Array.isArray(r.mappings) &&
			r.mappings.some((m) => !m.ignore && m.targetColumn)
	);
	if (validRuns.length === 0) {
		throw new Error('Include at least one dataset with a target table and mapped column before importing.');
	}

	let totalRows = 0;
	let totalInserted = 0;
	let totalUpdated = 0;
	let totalSkipped = 0;
	let totalFailed = 0;
	let totalBatches = 0;
	let batchesCompleted = 0;
	let halted = false;
	const datasetResults: ImporterDatasetRunSummary[] = [];
	const allErrors: ImporterRunResult['errors'] = [];

	for (const run of validRuns) {
		const connId = run.connectionId?.trim() || options.defaultConnectionId?.trim();
		if (!connId) {
			throw new Error(`No destination connection selected for "${run.datasetName}".`);
		}
		const dbConns = workspace.connections.filter((c): c is DbConnection => c.type === 'db');
		const conn = dbConns.find((c) => c.id === connId);
		if (!conn) {
			throw new Error(`Database connection "${connId}" not found.`);
		}
		const targetDb = run.database?.trim() || options.defaultDatabase?.trim() || conn.database;
		const activeMappings = run.mappings.filter((m) => !m.ignore && m.targetColumn);
		const targetCols = await getImporterTableColumns(workspace, {
			connectionId: conn.id,
			database: targetDb,
			targetTable: run.targetTable
		});
		const tableColNames = new Set(targetCols.map((c) => c.name));
		const validMappings = activeMappings.filter((m) => tableColNames.has(m.targetColumn));
		if (validMappings.length === 0) {
			throw new Error(
				`None of the mapped columns match target table "${run.targetTable}" columns.`
			);
		}

		const dbInsertColumns = Array.from(new Set(validMappings.map((m) => m.targetColumn)));
		const pkCols = targetCols.filter((c) => c.isPrimaryKey).map((c) => c.name);
		const effectiveKeys = (
			options.keyColumns && options.keyColumns.length > 0 ? options.keyColumns : pkCols
		).filter((k) => dbInsertColumns.includes(k));

		let dsRows = 0;
		let dsInserted = 0;
		let dsUpdated = 0;
		let dsSkipped = 0;
		let dsFailed = 0;
		const seenKeys = new Set<string>();

		await withDbConnection(
			workspace,
			conn.id,
			async (session) => {
				const iterate = async function* (): AsyncGenerator<Record<string, unknown>[]> {
					if (Array.isArray(run.rows)) {
						for (let i = 0; i < run.rows.length; i += batchSize) {
							yield run.rows.slice(i, i + batchSize);
						}
					} else if (options.input) {
						yield* iterateDatasetBatches(options.input, run.datasetName, batchSize);
					}
				};

				for await (const rawChunk of iterate()) {
					totalBatches++;
					const mappedChunk: Record<string, unknown>[] = [];
					for (let i = 0; i < rawChunk.length; i++) {
						const globalRowNum = dsRows + i + 1;
						const raw = rawChunk[i];
						const { mappedValues, issues } = transformAndValidateRow(
							raw,
							globalRowNum,
							validMappings,
							targetCols,
							seenKeys,
							effectiveKeys
						);
						const rowErrors = issues.filter((is) => is.severity === 'error');
						if (rowErrors.length > 0) {
							dsFailed++;
							if (allErrors.length < 50) {
								allErrors.push({
									rowIndex: globalRowNum,
									datasetName: run.datasetName,
									reason: rowErrors.map((e) => e.message).join('; '),
									rawPreview: JSON.stringify(raw).slice(0, 180)
								});
							}
							if (options.stopOnError) {
								halted = true;
								break;
							}
							continue;
						}
						mappedChunk.push(mappedValues);
					}
					dsRows += rawChunk.length;

					if (mappedChunk.length > 0) {
						const writeRes = await writeBatchRows(session, {
							table: run.targetTable,
							columns: dbInsertColumns,
							rows: mappedChunk,
							writeMode,
							duplicatePolicy,
							keyColumns: effectiveKeys,
							batchSize,
							stopOnError: options.stopOnError,
							rowOffset: dsRows - rawChunk.length
						});
						batchesCompleted++;
						dsInserted += writeRes.inserted;
						dsUpdated += writeRes.updated;
						dsSkipped += writeRes.skipped;
						dsFailed += writeRes.failed;
						for (const err of writeRes.errors) {
							if (allErrors.length < 50) {
								allErrors.push({
									rowIndex: err.rowIndex,
									datasetName: run.datasetName,
									reason: err.error,
									rawPreview: err.rawPreview
								});
							}
						}
						if (options.stopOnError && writeRes.failed > 0) {
							halted = true;
						}
					} else {
						batchesCompleted++;
					}

					if (halted) break;
				}
			},
			targetDb
		);

		totalRows += dsRows;
		totalInserted += dsInserted;
		totalUpdated += dsUpdated;
		totalSkipped += dsSkipped;
		totalFailed += dsFailed;

		datasetResults.push({
			datasetName: run.datasetName,
			targetTable: run.targetTable,
			totalRows: dsRows,
			inserted: dsInserted,
			updated: dsUpdated,
			skipped: dsSkipped,
			failed: dsFailed
		});

		if (halted) break;
	}

	const targetLabel =
		datasetResults.length === 1 ? datasetResults[0].targetTable : `${datasetResults.length} tables`;
	const succeeded = totalInserted + totalUpdated;

	return {
		ok: !halted && totalFailed === 0,
		totalRows,
		succeeded,
		inserted: totalInserted,
		updated: totalUpdated,
		skipped: totalSkipped,
		failed: totalFailed,
		batchesCompleted,
		totalBatches: Math.max(1, totalBatches),
		durationMs: Date.now() - startedAt,
		message: halted
			? `Import halted on first error after importing ${succeeded.toLocaleString()} row(s).`
			: `Imported ${succeeded.toLocaleString()} of ${totalRows.toLocaleString()} row(s) into ${targetLabel} (${totalInserted} inserted, ${totalUpdated} updated, ${totalSkipped} skipped, ${totalFailed} failed).`,
		datasetResults,
		errors: allErrors
	};
}
