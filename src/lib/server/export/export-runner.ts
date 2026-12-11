import crypto from 'node:crypto';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type {
	DbConnection,
	ExportBundleSelection,
	ExportColumnWidth,
	ExportFormat,
	ExportPreviewResponse,
	ExportQueryDefinition,
	ExportRunResult,
	ExportRunSheetSummary,
	ExportSheetPreview,
	ExportStreamEvent,
	ExportZipDecompression,
	WorkspaceData
} from '$lib/types/workspace';
import {
	dedupeZipEntryPath,
	isZipConfigReady,
	resolveZipDuplicateAction,
	resolveZipEntryPath,
	serializeZipCellContent
} from '$lib/utils/zip-export';
import { openDbSession, type DbSession } from '../drivers/db-session';
import { writeExportPreviewCache } from '../workspace/fs-store';

interface DownloadEntry {
	id: string;
	filename: string;
	contentType: string;
	buffer: Buffer;
	createdAt: number;
}

const DOWNLOAD_TTL_MS = 15 * 60 * 1000;
const MAX_DOWNLOAD_ENTRIES = 25;

const globalDownloads = globalThis as unknown as {
	__apiBenchExportDownloads?: Map<string, DownloadEntry>;
};

function getDownloadStore(): Map<string, DownloadEntry> {
	if (!globalDownloads.__apiBenchExportDownloads) {
		globalDownloads.__apiBenchExportDownloads = new Map<string, DownloadEntry>();
	}
	return globalDownloads.__apiBenchExportDownloads;
}

function pruneDownloads(store: Map<string, DownloadEntry>) {
	const now = Date.now();
	for (const [id, entry] of store.entries()) {
		if (now - entry.createdAt > DOWNLOAD_TTL_MS) {
			store.delete(id);
		}
	}
	while (store.size > MAX_DOWNLOAD_ENTRIES) {
		const oldestKey = store.keys().next().value;
		if (!oldestKey) break;
		store.delete(oldestKey);
	}
}

export function registerExportDownload(
	filename: string,
	contentType: string,
	buffer: Buffer
): { id: string; url: string } {
	const store = getDownloadStore();
	pruneDownloads(store);
	const id = crypto.randomBytes(12).toString('hex');
	store.set(id, {
		id,
		filename,
		contentType,
		buffer,
		createdAt: Date.now()
	});
	return {
		id,
		url: `/api/exports?download=${encodeURIComponent(id)}`
	};
}

export function getExportDownload(id: string): DownloadEntry | null {
	const store = getDownloadStore();
	pruneDownloads(store);
	return store.get(id) ?? null;
}

function sqlLiteral(value: string, type: 'text' | 'number' | 'date'): string {
	if (type === 'number') {
		if (value.trim() === '') return 'NULL';
		if (!Number.isNaN(Number(value))) return String(Number(value));
	}
	if (type === 'date' && value.trim() === '') {
		return 'NULL';
	}
	const escaped = String(value ?? '').replace(/'/g, "''");
	return `'${escaped}'`;
}

function bindSqlParamsForDisplay(
	query: ExportQueryDefinition,
	paramValues: Record<string, string>
): string {
	let sql = (query.sql || 'SELECT 1').trim().replace(/;+\s*$/, '');
	for (const p of query.params ?? []) {
		const raw = paramValues[p.name] ?? p.defaultValue ?? '';
		const re = new RegExp(`:${p.name}\\b`, 'g');
		sql = sql.replace(re, sqlLiteral(raw, p.type));
	}
	return sql;
}

export function compileSqlForPreview(
	query: ExportQueryDefinition,
	paramValues: Record<string, string>,
	paginate: boolean,
	page: number,
	pageSize: number
): string {
	let sql = bindSqlParamsForDisplay(query, paramValues);
	if (paginate) {
		const safeLimit = Math.max(1, pageSize);
		const safeOffset = Math.max(0, (Math.max(1, page) - 1) * safeLimit);
		const cleanSql = sql.replace(/\s+\bOFFSET\s+\d+\b/i, '').replace(/\s+\bLIMIT\s+\d+\b/i, '');
		sql =
			safeOffset > 0
				? `${cleanSql}\nLIMIT ${safeLimit} OFFSET ${safeOffset}`
				: `${cleanSql}\nLIMIT ${safeLimit}`;
	}
	return `${sql};`;
}

export function compileSqlForExport(
	query: ExportQueryDefinition,
	paramValues: Record<string, string>,
	limit: number
): string {
	let sql = bindSqlParamsForDisplay(query, paramValues);
	if (limit > 0) {
		if (/\bLIMIT\s+\d+\b/i.test(sql)) {
			sql = sql.replace(/\bLIMIT\s+\d+\b/i, `LIMIT ${limit}`);
		} else {
			sql = `${sql}\nLIMIT ${limit}`;
		}
	}
	return `${sql};`;
}

function buildSqlParamBindings(
	query: ExportQueryDefinition,
	paramValues: Record<string, string>
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const p of query.params ?? []) {
		const raw = paramValues[p.name] ?? p.defaultValue ?? '';
		if (p.type === 'number') {
			const trimmed = String(raw).trim();
			out[p.name] = trimmed !== '' && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : null;
		} else if (p.type === 'date') {
			const trimmed = String(raw).trim();
			out[p.name] = trimmed !== '' ? trimmed : null;
		} else {
			out[p.name] = String(raw ?? '');
		}
	}
	for (const [k, v] of Object.entries(paramValues)) {
		if (!Object.prototype.hasOwnProperty.call(out, k)) {
			out[k] = v;
		}
	}
	return out;
}

function stripLeadingComments(sql: string): string {
	let s = sql.trim();
	while (true) {
		if (s.startsWith('--')) {
			const nl = s.indexOf('\n');
			s = nl === -1 ? '' : s.slice(nl + 1).trim();
			continue;
		}
		if (s.startsWith('/*')) {
			const end = s.indexOf('*/');
			s = end === -1 ? '' : s.slice(end + 2).trim();
			continue;
		}
		break;
	}
	return s;
}

function isWrappableSelect(sql: string): boolean {
	const cleaned = stripLeadingComments(sql);
	return /^(select|with)\b/i.test(cleaned);
}

function inferSelectColumns(sql: string): string[] {
	const match = sql.match(/select\s+([\s\S]*?)\s+from\b/i);
	if (!match) return [];
	const selectList = match[1]
		.split(',')
		.map((part) => part.trim())
		.filter(Boolean);

	const cols: string[] = [];
	for (const expr of selectList) {
		if (expr === '*' || expr.endsWith('.*')) continue;
		const asMatch = expr.match(/\bAS\s+["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*$/i);
		if (asMatch) {
			cols.push(asMatch[1]);
			continue;
		}
		const plainMatch = expr.match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*$/);
		if (plainMatch) {
			cols.push(plainMatch[1]);
		}
	}
	return cols;
}

function formatDateIsoDate(date: Date): string {
	const year = date.getUTCFullYear();
	const month = String(date.getUTCMonth() + 1).padStart(2, '0');
	const day = String(date.getUTCDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

function normalizeCellForPreview(val: unknown): unknown {
	if (val === null || val === undefined) return null;
	if (val instanceof Date) {
		return Number.isNaN(val.getTime()) ? null : formatDateIsoDate(val);
	}
	if (typeof val === 'bigint') {
		const n = Number(val);
		return Number.isSafeInteger(n) ? n : val.toString();
	}
	if (Buffer.isBuffer(val)) {
		return val.toString('utf-8');
	}
	if (typeof val === 'object') {
		return JSON.stringify(val);
	}
	return val;
}

function normalizeRowsForPreview(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
	return rows.map((row) => {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(row)) {
			out[k] = normalizeCellForPreview(v);
		}
		return out;
	});
}

function normalizeCellForExcel(val: unknown): ExcelJS.CellValue {
	if (val === null || val === undefined) return null;
	if (val instanceof Date) {
		if (Number.isNaN(val.getTime())) return null;
		return new Date(Date.UTC(val.getUTCFullYear(), val.getUTCMonth(), val.getUTCDate()));
	}
	if (typeof val === 'bigint') {
		const n = Number(val);
		return Number.isSafeInteger(n) ? n : val.toString();
	}
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : null;
	}
	if (typeof val === 'boolean') {
		return val;
	}
	if (typeof val === 'string') {
		const dateOnly = val.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]00:00:00(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
		if (dateOnly) {
			const y = Number(dateOnly[1]);
			const m = Number(dateOnly[2]);
			const d = Number(dateOnly[3]);
			if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
				return new Date(Date.UTC(y, m - 1, d));
			}
		}
		return val;
	}
	if (Buffer.isBuffer(val)) {
		return val.toString('utf-8');
	}
	if (typeof val === 'object') {
		return JSON.stringify(val);
	}
	return String(val);
}

function extractColumns(rows: Array<Record<string, unknown>>, fallbackSql: string): string[] {
	const cols: string[] = [];
	const seen = new Set<string>();
	for (const row of rows) {
		for (const k of Object.keys(row)) {
			if (!seen.has(k)) {
				seen.add(k);
				cols.push(k);
			}
		}
	}
	if (cols.length > 0) return cols;
	return inferSelectColumns(fallbackSql);
}

function groupRowsIntoSheets(
	query: ExportQueryDefinition,
	columns: string[],
	rows: Array<Record<string, unknown>>,
	assignedSheetLabel?: string,
	isMultiQuery?: boolean
): { hasSheetColumn: boolean; sheetField: string; sheets: ExportSheetPreview[] } {
	const configuredField = query.sheetField?.trim() || 'sheet';
	const sheetColKey = columns.find((c) => c.toLowerCase() === configuredField.toLowerCase());
	const hasSheetColumn = Boolean(sheetColKey);
	const displayCols =
		hasSheetColumn && sheetColKey ? columns.filter((c) => c !== sheetColKey) : columns;
	const baseLabel = (assignedSheetLabel || query.sheetName || query.name || 'Sheet1').trim();
	const widthMap = new Map<string, ExportColumnWidth>(
		(query.columnWidths ?? []).map((cw) => [cw.column, cw])
	);
	const resolvedWidths: ExportColumnWidth[] = displayCols.map(
		(col) => widthMap.get(col) ?? { column: col, width: Math.max(14, col.length + 4), wrap: false }
	);

	if (!hasSheetColumn || !sheetColKey) {
		return {
			hasSheetColumn: false,
			sheetField: configuredField,
			sheets: [
				{
					sheetName: baseLabel,
					title: query.name || baseLabel,
					columns: displayCols,
					columnWidths: resolvedWidths,
					rows,
					totalRows: rows.length
				}
			]
		};
	}

	const groups = new Map<string, Array<Record<string, unknown>>>();
	for (const row of rows) {
		const rawSheet = String(row[sheetColKey] ?? 'Default').trim() || 'Default';
		const resolvedSheetName = isMultiQuery ? `${baseLabel} - ${rawSheet}` : rawSheet;
		let bucket = groups.get(resolvedSheetName);
		if (!bucket) {
			bucket = [];
			groups.set(resolvedSheetName, bucket);
		}
		const cleanRow: Record<string, unknown> = {};
		for (const col of displayCols) {
			cleanRow[col] = row[col];
		}
		bucket.push(cleanRow);
	}

	if (groups.size === 0) {
		return {
			hasSheetColumn: true,
			sheetField: configuredField,
			sheets: [
				{
					sheetName: baseLabel,
					title: query.name || baseLabel,
					columns: displayCols,
					columnWidths: resolvedWidths,
					rows: [],
					totalRows: 0
				}
			]
		};
	}

	const sheets: ExportSheetPreview[] = [];
	for (const [sheetName, groupRows] of groups.entries()) {
		sheets.push({
			sheetName,
			title: query.name ? `${query.name} — ${sheetName}` : sheetName,
			columns: displayCols,
			columnWidths: resolvedWidths,
			rows: groupRows,
			totalRows: groupRows.length
		});
	}

	return { hasSheetColumn: true, sheetField: configuredField, sheets };
}

function escapeCsvCell(val: unknown): string {
	if (val === null || val === undefined) return '';
	const normalized = normalizeCellForPreview(val);
	if (normalized === null || normalized === undefined) return '';
	const str = String(normalized);
	if (/[",\n\r]/.test(str)) {
		return `"${str.replace(/"/g, '""')}"`;
	}
	return str;
}

function buildCsvText(columns: string[], rows: Array<Record<string, unknown>>): string {
	const header = columns.map(escapeCsvCell).join(',');
	const lines = rows.map((row) => columns.map((col) => escapeCsvCell(row[col])).join(','));
	return [header, ...lines].join('\n');
}

function allocateSheetName(rawName: string, usedNames: Set<string>): string {
	const cleaned = (rawName || 'Sheet1')
		.replace(/[\\/*?:[\]]/g, '-')
		.trim()
		.replace(/^'+|'+$/g, '') || 'Sheet1';
	const base = cleaned.slice(0, 31);
	if (!usedNames.has(base.toLowerCase())) {
		usedNames.add(base.toLowerCase());
		return base;
	}
	let n = 2;
	while (true) {
		const suffix = ` (${n})`;
		const candidate = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
		if (!usedNames.has(candidate.toLowerCase())) {
			usedNames.add(candidate.toLowerCase());
			return candidate;
		}
		n += 1;
	}
}


async function buildXlsxBuffer(sheets: ExportSheetPreview[]): Promise<Buffer> {
	const workbook = new ExcelJS.Workbook();
	workbook.creator = 'API Bench';
	workbook.created = new Date();

	const PALETTE = {
		text: 'FF4C4F69',
		mantle: 'FFE6E9EF',
		base: 'FFEFF1F5',
		white: 'FFFFFFFF',
		hairline: 'FFCCD0DA',
		mauve: 'FF8839EF'
	};

	const hairlineBorder: Partial<ExcelJS.Borders> = {
		bottom: { style: 'thin', color: { argb: PALETTE.hairline } }
	};
	const headerBorder: Partial<ExcelJS.Borders> = {
		bottom: { style: 'medium', color: { argb: PALETTE.text } }
	};
	const titleBorder: Partial<ExcelJS.Borders> = {
		bottom: { style: 'medium', color: { argb: PALETTE.mauve } }
	};

	const usedSheetNames = new Set<string>();
	const targetSheets =
		sheets.length > 0
			? sheets
			: [
					{
						sheetName: 'Sheet1',
						title: 'Database',
						columns: ['result'],
						columnWidths: [{ column: 'result', width: 20, wrap: false }],
						rows: [],
						totalRows: 0
					}
				];

	for (const sheet of targetSheets) {
		const safeName = allocateSheetName(sheet.sheetName, usedSheetNames);
		const ws = workbook.addWorksheet(safeName, {
			views: [{ state: 'frozen', ySplit: 2 }],
			properties: { tabColor: { argb: PALETTE.mauve } },
			pageSetup: {
				paperSize: 9,
				orientation: 'landscape',
				fitToPage: true,
				fitToWidth: 1,
				fitToHeight: 0,
				margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 }
			}
		});
		ws.pageSetup.orientation = 'landscape';
		ws.pageSetup.fitToPage = true;

		const cols = sheet.columns.length > 0 ? sheet.columns : ['result'];

		const titleRow = ws.addRow([sheet.title || safeName]);
		titleRow.height = 30;
		ws.mergeCells(titleRow.number, 1, titleRow.number, cols.length);
		const titleCell = titleRow.getCell(1);
		titleCell.font = { name: 'Calibri', bold: true, size: 15, color: { argb: PALETTE.text } };
		titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
		titleCell.border = titleBorder;
		titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALETTE.white } };

		const headerRow = ws.addRow(cols);
		headerRow.height = 26;
		headerRow.eachCell((cell) => {
			cell.font = { name: 'Calibri', bold: true, size: 12, color: { argb: PALETTE.text } };
			cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALETTE.mantle } };
			cell.alignment = { horizontal: 'left', vertical: 'middle' };
			cell.border = headerBorder;
		});

		const widthCfgByCol = new Map<string, ExportColumnWidth>(
			sheet.columnWidths.map((cw) => [cw.column, cw])
		);
		const wrapColFlags = cols.map((col) => {
			const cfg = widthCfgByCol.get(col);
			if (cfg?.wrap !== undefined) return Boolean(cfg.wrap);
			return sheet.rows.some((r) => typeof r[col] === 'string' && r[col].length > 36);
		});

		for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
			const rawRow = sheet.rows[rIdx];
			const values = cols.map((col) => normalizeCellForExcel(rawRow[col]));
			const dataRow = ws.addRow(values);
			const isShaded = rIdx % 2 === 1;

			for (let cIdx = 0; cIdx < cols.length; cIdx++) {
				const cell = dataRow.getCell(cIdx + 1);
				const excelVal = values[cIdx];
				const shouldWrap = wrapColFlags[cIdx];

				cell.font = { name: 'Calibri', size: 12, color: { argb: PALETTE.text } };
				cell.border = hairlineBorder;
				cell.fill = {
					type: 'pattern',
					pattern: 'solid',
					fgColor: { argb: isShaded ? PALETTE.base : PALETTE.white }
				};

				if (excelVal instanceof Date) {
					cell.numFmt = 'yyyy-mm-dd';
					cell.alignment = { horizontal: 'center', vertical: 'middle' };
				} else if (typeof excelVal === 'number') {
					cell.numFmt = Number.isInteger(excelVal) ? '#,##0' : '#,##0.00';
					cell.alignment = { horizontal: 'right', vertical: 'middle' };
				} else if (typeof excelVal === 'boolean') {
					cell.alignment = { horizontal: 'center', vertical: 'middle' };
				} else {
					cell.alignment = {
						horizontal: 'left',
						vertical: shouldWrap ? 'top' : 'middle',
						wrapText: shouldWrap
					};
				}
			}
		}

		for (let cIdx = 0; cIdx < cols.length; cIdx++) {
			const colName = cols[cIdx];
			const cfg = widthCfgByCol.get(colName);
			let width = cfg?.width;
			if (!width || width <= 0) {
				let maxLen = colName.length + 4;
				for (let rIdx = 0; rIdx < Math.min(sheet.rows.length, 200); rIdx++) {
					const val = sheet.rows[rIdx]?.[colName];
					if (val !== null && val !== undefined) {
						const len = String(normalizeCellForPreview(val) ?? '').length + 3;
						if (len > maxLen) maxLen = len;
					}
				}
				width = Math.min(52, Math.max(14, maxLen));
			}
			ws.getColumn(cIdx + 1).width = width;
		}

		ws.autoFilter = {
			from: { row: 2, column: 1 },
			to: { row: 2, column: cols.length }
		};
	}

	const arrayBuffer = await workbook.xlsx.writeBuffer();
	return Buffer.from(arrayBuffer);
}


export async function runLiveExportPreview(
	workspace: WorkspaceData,
	query: ExportQueryDefinition,
	connection: DbConnection | undefined,
	paramValues: Record<string, string>,
	options?: {
		paginate?: boolean;
		page?: number;
		pageSize?: number;
	}
): Promise<{ preview: ExportPreviewResponse; cachedPreview?: ExportPreviewResponse }> {
	const startedAt = Date.now();
	const paginate = options?.paginate ?? true;
	const pageSize = Math.max(1, options?.pageSize ?? 10);
	const requestedPage = Math.max(1, options?.page ?? 1);
	const generatedSql = compileSqlForPreview(query, paramValues, paginate, requestedPage, pageSize);

	if (!connection) {
		return {
			preview: {
				ok: false,
				queryId: query.id,
				title: query.name || 'Untitled Query',
				connectionName: 'No connection selected',
				generatedSql,
				paginate,
				page: requestedPage,
				pageSize,
				totalPages: 1,
				totalMatchingRows: 0,
				durationMs: Date.now() - startedAt,
				hasSheetColumn: false,
				sheetField: query.sheetField?.trim() || 'sheet',
				sheets: [],
				isCached: false,
				error: 'Select a database connection before running the query.'
			}
		};
	}

	const rawSql = (query.sql || '').trim().replace(/;+\s*$/, '');
	if (!rawSql) {
		return {
			preview: {
				ok: false,
				queryId: query.id,
				title: query.name || 'Untitled Query',
				connectionName: `${connection.name} (${connection.engine})`,
				generatedSql,
				paginate,
				page: requestedPage,
				pageSize,
				totalPages: 1,
				totalMatchingRows: 0,
				durationMs: Date.now() - startedAt,
				hasSheetColumn: false,
				sheetField: query.sheetField?.trim() || 'sheet',
				sheets: [],
				isCached: false,
				error: 'SQL query is empty.'
			}
		};
	}

	const bindings = buildSqlParamBindings(query, paramValues);
	const timeoutMs = query.timeoutMs > 0 ? query.timeoutMs : 30000;
	let session: DbSession | null = null;

	try {
		session = await openDbSession(workspace, connection.id, query.database || undefined);
		let visibleRawRows: Array<Record<string, unknown>> = [];
		let totalMatchingRows = 0;
		let effectivePage = requestedPage;
		let totalPages = 1;

		if (paginate && isWrappableSelect(rawSql)) {
			try {
				const countSql = `SELECT COUNT(*) AS _bench_total FROM (${rawSql}) AS _bench_cnt`;
				const countRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					countSql,
					bindings,
					{ timeoutMs }
				);
				totalMatchingRows = Number(countRes.rows[0]?._bench_total ?? 0);
				totalPages = Math.max(1, Math.ceil(totalMatchingRows / pageSize));
				effectivePage = Math.min(requestedPage, totalPages);
				const offset = (effectivePage - 1) * pageSize;

				const pageSql =
					offset > 0
						? `SELECT * FROM (${rawSql}) AS _bench_page LIMIT ${pageSize} OFFSET ${offset}`
						: `SELECT * FROM (${rawSql}) AS _bench_page LIMIT ${pageSize}`;
				const pageRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					pageSql,
					bindings,
					{ timeoutMs }
				);
				visibleRawRows = pageRes.rows;
			} catch {
				// Fallback for queries with duplicate column names or engine-specific syntax
				const directRes = await session.driver.query<Record<string, unknown>>(
					session.handle,
					rawSql,
					bindings,
					{ timeoutMs }
				);
				totalMatchingRows = directRes.rows.length;
				totalPages = Math.max(1, Math.ceil(totalMatchingRows / pageSize));
				effectivePage = Math.min(requestedPage, totalPages);
				const offset = (effectivePage - 1) * pageSize;
				visibleRawRows = directRes.rows.slice(offset, offset + pageSize);
			}
		} else {
			const directRes = await session.driver.query<Record<string, unknown>>(
				session.handle,
				rawSql,
				bindings,
				{ timeoutMs }
			);
			totalMatchingRows = directRes.rows.length;
			if (paginate) {
				totalPages = Math.max(1, Math.ceil(totalMatchingRows / pageSize));
				effectivePage = Math.min(requestedPage, totalPages);
				const offset = (effectivePage - 1) * pageSize;
				visibleRawRows = directRes.rows.slice(offset, offset + pageSize);
			} else {
				effectivePage = 1;
				totalPages = 1;
				visibleRawRows = directRes.rows;
			}
		}

		const normalizedRows = normalizeRowsForPreview(visibleRawRows);
		const columns = extractColumns(normalizedRows, rawSql);
		const grouped = groupRowsIntoSheets(query, columns, normalizedRows, query.sheetName, false);
		const resolvedSql = compileSqlForPreview(query, paramValues, paginate, effectivePage, pageSize);

		const preview: ExportPreviewResponse = {
			ok: true,
			queryId: query.id,
			title: query.name || 'Untitled Query',
			connectionName: `${connection.name} (${connection.engine})`,
			generatedSql: resolvedSql,
			paginate,
			page: effectivePage,
			pageSize: paginate ? pageSize : totalMatchingRows,
			totalPages,
			totalMatchingRows,
			durationMs: Math.max(1, Date.now() - startedAt),
			hasSheetColumn: grouped.hasSheetColumn,
			sheetField: grouped.sheetField,
			sheets: grouped.sheets,
			isCached: false
		};

		if (query.id === 'scratch_query') {
			return { preview };
		}

		const cachedPreview = await writeExportPreviewCache(
			query.id,
			preview,
			workspace.settings.dataDir
		);

		return { preview, cachedPreview };
	} catch (err) {
		return {
			preview: {
				ok: false,
				queryId: query.id,
				title: query.name || 'Untitled Query',
				connectionName: `${connection.name} (${connection.engine})`,
				generatedSql,
				paginate,
				page: requestedPage,
				pageSize,
				totalPages: 1,
				totalMatchingRows: 0,
				durationMs: Math.max(1, Date.now() - startedAt),
				hasSheetColumn: false,
				sheetField: query.sheetField?.trim() || 'sheet',
				sheets: [],
				isCached: false,
				error: err instanceof Error ? err.message : 'Query execution failed.'
			}
		};
	} finally {
		if (session) {
			await session.close();
		}
	}
}

function tryDecompressBuffer(buf: Buffer, mode: ExportZipDecompression): Buffer | null {
	if (buf.length === 0) return buf;
	try {
		if (mode === 'gzdecode') return zlib.gunzipSync(buf);
		if (mode === 'gzuncompress') return zlib.inflateSync(buf);
		if (mode === 'gzinflate') return zlib.inflateRawSync(buf);
		if (mode === 'brotli') return zlib.brotliDecompressSync(buf);
		if (mode === 'auto') {
			// Check GZIP magic bytes (1f 8b)
			if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
				try {
					return zlib.gunzipSync(buf);
				} catch {
					// fall through
				}
			}
			// Check ZLIB header (78 01 / 78 5e / 78 9c / 78 da)
			if (
				buf.length >= 2 &&
				buf[0] === 0x78 &&
				(buf[1] === 0x01 || buf[1] === 0x5e || buf[1] === 0x9c || buf[1] === 0xda)
			) {
				try {
					return zlib.inflateSync(buf);
				} catch {
					// fall through
				}
			}
			// Fallback: raw deflate, then brotli
			try {
				return zlib.inflateRawSync(buf);
			} catch {
				// fall through
			}
			try {
				return zlib.brotliDecompressSync(buf);
			} catch {
				return null;
			}
		}
	} catch {
		return null;
	}
	return null;
}

function isLikelyUtf8Text(buf: Buffer): boolean {
	// Reject buffers containing NUL bytes (binary payloads)
	const sampleLen = Math.min(buf.length, 4096);
	for (let i = 0; i < sampleLen; i++) {
		if (buf[i] === 0) return false;
	}
	return true;
}

function decompressZipCellValue(rawCell: unknown, mode: ExportZipDecompression): unknown {
	if (mode === 'none' || rawCell === null || rawCell === undefined) return rawCell;

	const candidates: Buffer[] = [];
	if (Buffer.isBuffer(rawCell)) {
		candidates.push(rawCell);
	} else if (rawCell instanceof Uint8Array) {
		candidates.push(Buffer.from(rawCell));
	} else if (typeof rawCell === 'string') {
		const trimmed = rawCell.trim();
		if (!trimmed) return rawCell;
		if (trimmed.startsWith('\\x') && trimmed.length > 2 && /^[0-9a-fA-F]+$/.test(trimmed.slice(2))) {
			candidates.push(Buffer.from(trimmed.slice(2), 'hex'));
		} else {
			if (/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed) && trimmed.length >= 4) {
				candidates.push(Buffer.from(trimmed, 'base64'));
			}
			candidates.push(Buffer.from(rawCell, 'latin1'));
		}
	} else {
		return rawCell;
	}

	for (const candidate of candidates) {
		const out = tryDecompressBuffer(candidate, mode);
		if (out !== null) {
			return isLikelyUtf8Text(out) ? out.toString('utf-8') : out;
		}
	}

	return rawCell;
}

export async function runLiveExport(
	workspace: WorkspaceData,
	input: {
		queries: ExportQueryDefinition[];
		bundle: ExportBundleSelection[];
		paramValuesByQuery: Record<string, Record<string, string>>;
		format: ExportFormat;
		timeoutMs: number;
		limit: number;
		filename: string;
		connectionOverrideId?: string;
	},
	onEvent?: (ev: ExportStreamEvent) => void
): Promise<ExportRunResult> {
	const startedAt = Date.now();
	const activeItems =
		input.bundle.length > 0
			? input.bundle
			: input.queries[0]
				? [
						{
							queryId: input.queries[0].id,
							sheetName: input.queries[0].sheetName || input.queries[0].name
						}
					]
				: [];

	if (activeItems.length === 0) {
		throw new Error('No export queries selected.');
	}

	const isMultiQuery = activeItems.length > 1 && input.format === 'xlsx';
	const sessions = new Map<string, DbSession>();

	const getSession = async (connectionId: string, database?: string): Promise<DbSession> => {
		const key = `${connectionId}::${database || ''}`;
		const existing = sessions.get(key);
		if (existing) return existing;
		const opened = await openDbSession(workspace, connectionId, database || undefined);
		sessions.set(key, opened);
		return opened;
	};

	const initialConnId =
		input.queries.find((q) => q.id === activeItems[0]?.queryId)?.connectionId ||
		input.connectionOverrideId ||
		'';
	const initialConn = workspace.connections.find(
		(c): c is DbConnection => c.type === 'db' && c.id === initialConnId
	);

	onEvent?.({
		type: 'stage',
		stage: 'connecting',
		label: initialConn
			? `Connecting to ${initialConn.name} (${initialConn.engine})…`
			: 'Connecting to database…',
		percent: 10
	});

	if (input.format === 'zip') {
		const zipQuery = input.queries.find((q) => q.id === activeItems[0]?.queryId);
		if (!zipQuery || !isZipConfigReady(zipQuery.zipConfig)) {
			throw new Error('ZIP export requires both a filename pattern and a content column.');
		}
	}

	const allSheetPreviews: ExportSheetPreview[] = [];
	const allSheetSummaries: ExportRunSheetSummary[] = [];
	const jsonPayloadRecords: Array<Record<string, unknown>> = [];
	const multiJsonSections: Array<{ query: string; rows: Array<Record<string, unknown>> }> = [];
	let csvContent = '';
	let totalRows = 0;
	let zipRawRows: Array<Record<string, unknown>> = [];
	let zipColumns: string[] = [];
	let zipSourceQuery: ExportQueryDefinition | undefined;

	try {
		for (let i = 0; i < activeItems.length; i++) {
			const item = activeItems[i];
			const query = input.queries.find((q) => q.id === item.queryId);
			if (!query) continue;

			const connId = query.connectionId || input.connectionOverrideId || '';
			if (!connId) {
				throw new Error(`Query "${query.name}" has no database connection selected.`);
			}

			const basePct = 15 + Math.round((i / Math.max(1, activeItems.length)) * 65);
			onEvent?.({
				type: 'stage',
				stage: 'querying',
				label: `Running "${query.name}"…`,
				percent: basePct
			});

			const session = await getSession(connId, query.database);
			const paramValues = input.paramValuesByQuery[query.id] ?? {};
			const bindings = buildSqlParamBindings(query, paramValues);
			const rawSql = (query.sql || '').trim().replace(/;+\s*$/, '');
			if (!rawSql) {
				throw new Error(`Query "${query.name}" has empty SQL.`);
			}

			const effectiveLimit =
				input.limit > 0 ? input.limit : query.limit > 0 ? query.limit : 0;
			const timeoutMs =
				input.timeoutMs > 0
					? input.timeoutMs
					: query.timeoutMs > 0
						? query.timeoutMs
						: 30000;

			let rawRows: Array<Record<string, unknown>> = [];
			if (effectiveLimit > 0 && isWrappableSelect(rawSql)) {
				try {
					const limitedSql = `SELECT * FROM (${rawSql}) AS _bench_exp LIMIT ${effectiveLimit}`;
					const res = await session.driver.query<Record<string, unknown>>(
						session.handle,
						limitedSql,
						bindings,
						{ timeoutMs }
					);
					rawRows = res.rows;
				} catch {
					const res = await session.driver.query<Record<string, unknown>>(
						session.handle,
						rawSql,
						bindings,
						{ timeoutMs }
					);
					rawRows = res.rows.slice(0, effectiveLimit);
				}
			} else {
				const res = await session.driver.query<Record<string, unknown>>(
					session.handle,
					rawSql,
					bindings,
					{ timeoutMs }
				);
				rawRows = effectiveLimit > 0 ? res.rows.slice(0, effectiveLimit) : res.rows;
			}

			const assignedSheet = item.sheetName?.trim() || query.sheetName || query.name;
			onEvent?.({
				type: 'query-progress',
				queryId: query.id,
				queryName: query.name,
				sheetName: assignedSheet,
				rowsFetched: rawRows.length,
				percent: Math.min(82, basePct + Math.round(65 / Math.max(1, activeItems.length)))
			});

			const columns = extractColumns(rawRows, rawSql);
			const groupedRaw = groupRowsIntoSheets(query, columns, rawRows, assignedSheet, isMultiQuery);
			for (const sheet of groupedRaw.sheets) {
				allSheetPreviews.push(sheet);
				allSheetSummaries.push({
					sheetName: sheet.sheetName,
					title: sheet.title,
					rowCount: sheet.rows.length,
					columnCount: sheet.columns.length
				});
				totalRows += sheet.rows.length;
			}

			const normalizedRows = normalizeRowsForPreview(rawRows);
			if (i === 0 && input.format === 'csv') {
				csvContent = buildCsvText(columns, normalizedRows);
			}
			if (i === 0 && input.format === 'zip') {
				zipSourceQuery = query;
				zipRawRows = rawRows;
				zipColumns = columns;
			}
			if (input.format === 'json') {
				if (activeItems.length === 1) {
					jsonPayloadRecords.push(...normalizedRows);
				} else {
					multiJsonSections.push({ query: query.name, rows: normalizedRows });
				}
			}
		}
	} finally {
		await Promise.all([...sessions.values()].map((s) => s.close().catch(() => {})));
	}

	onEvent?.({
		type: 'stage',
		stage: 'formatting',
		label:
			input.format === 'xlsx'
				? 'Building XLSX workbook…'
				: input.format === 'csv'
					? 'Formatting CSV output…'
					: input.format === 'zip'
						? 'Packing ZIP archive…'
						: 'Serializing JSON output…',
		percent: 92
	});

	const ext =
		input.format === 'xlsx'
			? 'xlsx'
			: input.format === 'csv'
				? 'csv'
				: input.format === 'zip'
					? 'zip'
					: 'json';
	const cleanBase = (input.filename || 'export').trim().replace(/\.(xlsx|csv|json|zip|sql)$/i, '');
	const resolvedFilename = `${cleanBase || 'export'}.${ext}`;

	let downloadId: string | undefined;
	let downloadUrl: string | undefined;
	let zipFileCount: number | undefined;
	let zipSkippedCount: number | undefined;

	if (input.format === 'xlsx') {
		const xlsxBuffer = await buildXlsxBuffer(allSheetPreviews);
		const download = registerExportDownload(
			resolvedFilename,
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			xlsxBuffer
		);
		downloadId = download.id;
		downloadUrl = download.url;
	} else if (input.format === 'zip') {
		const zipCfg = zipSourceQuery?.zipConfig;
		if (!zipCfg || !isZipConfigReady(zipCfg)) {
			throw new Error('ZIP export requires both a filename pattern and a content column.');
		}
		const targetCol = zipCfg.contentColumn.trim();
		const matchedCol =
			zipColumns.find((c) => c === targetCol) ??
			zipColumns.find((c) => c.toLowerCase() === targetCol.toLowerCase());
		if (zipRawRows.length > 0 && !matchedCol) {
			throw new Error(
				`Content column "${targetCol}" was not found in query results (columns: ${zipColumns.join(', ')}).`
			);
		}
		const colKey = matchedCol ?? targetCol;
		const zip = new JSZip();
		const usedPaths = new Set<string>();
		const autoDetectJsonXml = Boolean(zipCfg.autoDetectJsonXml);
		const decompression: ExportZipDecompression = zipCfg.decompression ?? 'none';
		const defaultDuplicateMode = zipCfg.duplicateMode ?? 'suffix';
		const duplicateRules = zipCfg.duplicateRules ?? [];
		const nullMode = zipCfg.nullMode ?? 'skip';
		let skipped = 0;

		for (let idx = 0; idx < zipRawRows.length; idx++) {
			const row = zipRawRows[idx];
			const rawCell = Object.prototype.hasOwnProperty.call(row, colKey) ? row[colKey] : undefined;
			const processedCell =
				decompression !== 'none' ? decompressZipCellValue(rawCell, decompression) : rawCell;
			const { content, detectedKind, isEmpty } = serializeZipCellContent(
				processedCell,
				autoDetectJsonXml
			);
			if (isEmpty && nullMode === 'skip') {
				skipped += 1;
				continue;
			}
			const candidatePath = resolveZipEntryPath(zipCfg.filenamePattern, row, idx, {
				autoDetectJsonXml,
				detectedKind
			});
			const duplicateAction = resolveZipDuplicateAction(
				candidatePath,
				defaultDuplicateMode,
				duplicateRules
			);
			const finalPath = dedupeZipEntryPath(candidatePath, usedPaths, duplicateAction);
			if (!finalPath) {
				skipped += 1;
				continue;
			}
			zip.file(finalPath, content);
		}

		const zipBuffer = await zip.generateAsync({
			type: 'nodebuffer',
			compression: 'DEFLATE',
			compressionOptions: { level: 6 }
		});
		zipFileCount = Object.values(zip.files).filter((entry) => !entry.dir).length;
		zipSkippedCount = skipped;

		const download = registerExportDownload(resolvedFilename, 'application/zip', zipBuffer);
		downloadId = download.id;
		downloadUrl = download.url;
	}

	const jsonContent =
		input.format === 'json'
			? JSON.stringify(activeItems.length === 1 ? jsonPayloadRecords : multiJsonSections, null, 2)
			: undefined;

	const result: ExportRunResult = {
		ok: true,
		format: input.format,
		filename: resolvedFilename,
		durationMs: Math.max(10, Date.now() - startedAt),
		totalRows,
		jsonContent,
		csvContent: input.format === 'csv' ? csvContent : undefined,
		downloadId,
		downloadUrl,
		zipFileCount,
		zipSkippedCount,
		sheets: allSheetSummaries,
		stubbed: false,
		message:
			input.format === 'json'
				? `Generated JSON export (${totalRows} rows).`
				: input.format === 'csv'
					? `Generated CSV export (${totalRows} rows).`
					: input.format === 'zip'
						? `Built ZIP archive (${zipFileCount ?? 0} file${zipFileCount === 1 ? '' : 's'}${zipSkippedCount ? `, ${zipSkippedCount} skipped` : ''}).`
						: `Built XLSX workbook (${allSheetSummaries.length} sheet${allSheetSummaries.length === 1 ? '' : 's'}).`
	};

	onEvent?.({ type: 'done', result });
	return result;
}
