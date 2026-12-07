import type { DbExplorerColumn, DbExplorerRowRecord } from '$lib/types/db-explorer';

function makeComputedColumn(
	name: string,
	type: string,
	opts: Partial<DbExplorerColumn> = {}
): DbExplorerColumn {
	return {
		id: `col_${name}_${Math.random().toString(36).slice(2, 6)}`,
		name,
		type,
		length: opts.length,
		nullable: opts.nullable ?? false,
		primaryKey: opts.primaryKey ?? false,
		autoIncrement: opts.autoIncrement ?? false,
		defaultValue: opts.defaultValue ?? null,
		comment: opts.comment,
		isForeignKey: opts.isForeignKey,
		foreignKeyRef: opts.foreignKeyRef
	};
}

function splitTopLevel(expr: string, splitter: RegExp): string[] {
	const parts: string[] = [];
	let current = '';
	let depth = 0;
	let inQuote: string | null = null;
	let i = 0;
	while (i < expr.length) {
		const ch = expr[i];
		if (inQuote) {
			current += ch;
			if (ch === inQuote && expr[i - 1] !== '\\') inQuote = null;
			i++;
			continue;
		}
		if (ch === "'" || ch === '"') {
			inQuote = ch;
			current += ch;
			i++;
			continue;
		}
		if (ch === '(') {
			depth++;
			current += ch;
			i++;
			continue;
		}
		if (ch === ')') {
			depth = Math.max(0, depth - 1);
			current += ch;
			i++;
			continue;
		}
		if (depth === 0) {
			const rest = expr.slice(i);
			const match = rest.match(new RegExp(`^${splitter.source}`, splitter.flags));
			if (match) {
				parts.push(current.trim());
				current = '';
				i += match[0].length;
				continue;
			}
		}
		current += ch;
		i++;
	}
	if (current.trim()) parts.push(current.trim());
	return parts;
}

function parseSqlLiteral(raw: string): unknown {
	const t = raw.trim();
	if (/^null$/i.test(t)) return null;
	if (/^true$/i.test(t)) return true;
	if (/^false$/i.test(t)) return false;
	if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
		return t.slice(1, -1).replace(/''/g, "'");
	}
	const num = Number(t);
	if (!Number.isNaN(num) && t !== '') return num;
	return t;
}

function stripIdent(raw: string): string {
	const cleaned = raw.replace(/[`"]/g, '').trim();
	const dot = cleaned.lastIndexOf('.');
	return dot >= 0 ? cleaned.slice(dot + 1) : cleaned;
}

function evaluateSinglePredicate(row: DbExplorerRowRecord, rawPred: string): boolean {
	const pred = rawPred.replace(/^\((.*)\)$/, '$1').trim();
	if (!pred) return true;

	// IS NOT NULL / IS NULL
	let m = pred.match(/^([\w."`]+)\s+IS\s+NOT\s+NULL$/i);
	if (m) {
		const colName = stripIdent(m[1]);
		return row[colName] !== null && row[colName] !== undefined;
	}
	m = pred.match(/^([\w."`]+)\s+IS\s+NULL$/i);
	if (m) {
		const colName = stripIdent(m[1]);
		return row[colName] === null || row[colName] === undefined;
	}

	// IN (...) / NOT IN (...)
	m = pred.match(/^([\w."`]+)\s+(NOT\s+)?IN\s*\((.+)\)$/i);
	if (m) {
		const colName = stripIdent(m[1]);
		const negate = Boolean(m[2]);
		const list = m[3].split(',').map((s) => parseSqlLiteral(s));
		const cellVal = row[colName];
		const matched = list.some(
			(v) => String(cellVal ?? '').toLowerCase() === String(v ?? '').toLowerCase()
		);
		return negate ? !matched : matched;
	}

	// LIKE / ILIKE
	m = pred.match(/^([\w."`]+)\s+(NOT\s+)?(I?LIKE)\s+(.+)$/i);
	if (m) {
		const colName = stripIdent(m[1]);
		const negate = Boolean(m[2]);
		const caseInsensitive = m[3].toUpperCase() === 'ILIKE';
		const pattern = String(parseSqlLiteral(m[4]) ?? '');
		const cellVal = row[colName];
		if (cellVal === null || cellVal === undefined) return false;
		const regexStr =
			'^' +
			pattern
				.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
				.replace(/%/g, '.*')
				.replace(/_/g, '.') +
			'$';
		const re = new RegExp(regexStr, caseInsensitive ? 'i' : '');
		const matched = re.test(String(cellVal));
		return negate ? !matched : matched;
	}

	// Binary comparison operators
	m = pred.match(/^([\w."`]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
	if (m) {
		const colName = stripIdent(m[1]);
		const op = m[2];
		const target = parseSqlLiteral(m[3]);
		const cellVal = row[colName];
		if (cellVal === null || cellVal === undefined) {
			return op === '!=' || op === '<>' ? target !== null : false;
		}
		const aNum = Number(cellVal);
		const bNum = Number(target);
		const bothNumeric = typeof target === 'number' && !Number.isNaN(aNum) && !Number.isNaN(bNum);
		const a = bothNumeric ? aNum : String(cellVal).toLowerCase();
		const b = bothNumeric ? bNum : String(target ?? '').toLowerCase();
		switch (op) {
			case '=':
				return a === b;
			case '!=':
			case '<>':
				return a !== b;
			case '>':
				return a > b;
			case '<':
				return a < b;
			case '>=':
				return a >= b;
			case '<=':
				return a <= b;
		}
	}

	// Fallback: free-text match across all columns if user typed a bare search token
	const needle = pred.toLowerCase();
	return Object.entries(row).some(
		([k, v]) => !k.startsWith('__') && String(v ?? '').toLowerCase().includes(needle)
	);
}

export function evaluateWhereClause(
	rows: DbExplorerRowRecord[],
	whereRaw: string
): DbExplorerRowRecord[] {
	const clause = whereRaw.trim();
	if (!clause) return rows;

	if (/(?:=|!=|<>|>=|<=|>|<|\bAND\b|\bOR\b)\s*$/i.test(clause)) {
		throw new Error(`Syntax error near end of WHERE clause: "${clause}"`);
	}

	const orGroups = splitTopLevel(clause, /\s+OR\s+/i);
	return rows.filter((row) =>
		orGroups.some((group) => {
			const andTerms = splitTopLevel(group, /\s+AND\s+/i);
			return andTerms.every((term) => evaluateSinglePredicate(row, term.trim()));
		})
	);
}

export function applyGroupByClause(
	rows: DbExplorerRowRecord[],
	columns: DbExplorerColumn[],
	groupByRaw: string
): { rows: DbExplorerRowRecord[]; columns: DbExplorerColumn[] } {
	const clause = groupByRaw.trim();
	if (!clause) return { rows, columns };

	const groupCols = clause
		.split(',')
		.map((c) => stripIdent(c.trim()))
		.filter(Boolean);

	if (groupCols.length === 0) return { rows, columns };

	const numericCols = columns
		.filter(
			(c) =>
				!groupCols.includes(c.name) &&
				!c.primaryKey &&
				/(int|numeric|decimal|float|double|real|money)/i.test(c.type)
		)
		.slice(0, 2);

	const buckets = new Map<string, DbExplorerRowRecord[]>();
	for (const r of rows) {
		const key = groupCols.map((c) => String(r[c] ?? 'NULL')).join('||');
		const list = buckets.get(key) ?? [];
		list.push(r);
		buckets.set(key, list);
	}

	const groupedCols: DbExplorerColumn[] = [
		...groupCols.map((name) => {
			const existing = columns.find((c) => c.name === name);
			return existing
				? { ...existing, primaryKey: false }
				: makeComputedColumn(name, 'text', { nullable: true });
		}),
		makeComputedColumn('row_count', 'bigint'),
		...numericCols.map((nc) => makeComputedColumn(`sum_${nc.name}`, 'numeric'))
	];

	const groupedRows: DbExplorerRowRecord[] = [];
	let idx = 0;
	for (const [bucketKey, bucketRows] of buckets.entries()) {
		const rec: DbExplorerRowRecord = {
			__rowKey: `grp_${idx++}_${bucketKey}`
		};
		for (const gc of groupCols) {
			rec[gc] = bucketRows[0]?.[gc] ?? null;
		}
		rec.row_count = bucketRows.length;
		for (const nc of numericCols) {
			const sum = bucketRows.reduce((acc, r) => acc + (Number(r[nc.name]) || 0), 0);
			rec[`sum_${nc.name}`] = Number(sum.toFixed(2));
		}
		groupedRows.push(rec);
	}

	return { rows: groupedRows, columns: groupedCols };
}

export function applyOrderByClause(
	rows: DbExplorerRowRecord[],
	orderByRaw: string
): DbExplorerRowRecord[] {
	const clause = orderByRaw.trim();
	if (!clause) return rows;

	const specs = clause
		.split(',')
		.map((part) => {
			const tokens = part.trim().split(/\s+/);
			const colName = stripIdent(tokens[0] || '');
			const dir = tokens[1]?.toUpperCase() === 'DESC' ? -1 : 1;
			return { colName, dir };
		})
		.filter((s) => s.colName);

	if (specs.length === 0) return rows;

	return [...rows].sort((a, b) => {
		for (const { colName, dir } of specs) {
			const av = a[colName];
			const bv = b[colName];
			if (av === bv) continue;
			if (av === null || av === undefined) return 1 * dir;
			if (bv === null || bv === undefined) return -1 * dir;
			const aNum = Number(av);
			const bNum = Number(bv);
			if (!Number.isNaN(aNum) && !Number.isNaN(bNum) && av !== '' && bv !== '') {
				if (aNum !== bNum) return (aNum - bNum) * dir;
			} else {
				const cmp = String(av).localeCompare(String(bv));
				if (cmp !== 0) return cmp * dir;
			}
		}
		return 0;
	});
}

export { generateAlterTableDdl, generateDatabaseDdl, generateTableDdl } from './sql-ddl';
