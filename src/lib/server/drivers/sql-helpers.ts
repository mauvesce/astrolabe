import * as i18n from '$lib/paraglide/messages';
import type { SqlEngine } from '$lib/types/workspace';
import { getSqlEngineProfile, type SqlDialect } from '$lib/utils/sql-engines';

export type { SqlDialect };

export function engineToDialect(engine?: SqlEngine | string | null): SqlDialect {
	return getSqlEngineProfile(engine).dialect;
}

export interface CompiledSql {
	text: string;
	values: unknown[];
	paramNames: string[];
}

/**
 * Safely quotes a SQL table or column identifier (supports schema.table).
 */
export function quoteIdentifier(identifier: string, dialect: SqlDialect): string {
	const trimmed = identifier.trim();
	if (!trimmed) {
		throw new Error(i18n.srv_sql_ident_empty());
	}
	const parts = trimmed.split('.');
	for (const part of parts) {
		if (!/^[A-Za-z0-9_$-]+$/.test(part)) {
			throw new Error(i18n.srv_sql_ident_invalid({ identifier }));
		}
	}
	const [open, close] =
		dialect === 'mysql' ? ['`', '`'] : dialect === 'mssql' ? ['[', ']'] : ['"', '"'];
	return parts.map((p) => `${open}${p}${close}`).join('.');
}

export function splitQualifiedTable(
	identifier: string,
	defaultSchema?: string
): { schema?: string; table: string } {
	const parts = identifier
		.trim()
		.split('.')
		.map((p) => p.trim())
		.filter(Boolean);
	if (parts.length >= 2) {
		return { schema: parts[0], table: parts.slice(1).join('.') };
	}
	return { schema: defaultSchema, table: parts[0] || '' };
}

/**
 * Validates a user-supplied WHERE predicate to reject multi-statement injection,
 * comments, UNION SELECT, or mutating statements outside string literals.
 */
export function validateSafeWhereClause(rawWhere: string): string | null {
	let cleaned = rawWhere.trim();
	if (!cleaned) return null;
	if (/^where\s+/i.test(cleaned)) {
		cleaned = cleaned.replace(/^where\s+/i, '').trim();
	}
	if (!cleaned) return null;

	// Strip single-quoted string literals before scanning for dangerous tokens
	let outsideLiterals = '';
	let i = 0;
	while (i < cleaned.length) {
		const ch = cleaned[i];
		if (ch === "'") {
			let j = i + 1;
			while (j < cleaned.length) {
				if (cleaned[j] === "'" && cleaned[j + 1] === "'") {
					j += 2;
					continue;
				}
				if (cleaned[j] === '\\') {
					j += 2;
					continue;
				}
				if (cleaned[j] === "'") {
					j++;
					break;
				}
				j++;
			}
			outsideLiterals += ' ';
			i = j;
			continue;
		}
		outsideLiterals += ch;
		i++;
	}

	if (outsideLiterals.includes(';') || outsideLiterals.includes('--') || outsideLiterals.includes('/*')) {
		throw new Error(i18n.srv_sql_where_single());
	}
	if (
		/\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|exec|execute|union\s+select|into\s+outfile|into\s+dumpfile)\b/i.test(
			outsideLiterals
		)
	) {
		throw new Error(i18n.srv_sql_where_disallowed());
	}

	return cleaned;
}

/**
 * Compiles SQL containing `:param_name` named placeholders into positional
 * `$1, $2` (PostgreSQL) or `?` (MySQL) placeholders, while preserving string
 * literals, quoted identifiers, comments, and PostgreSQL `::type` casts.
 */
export function compileNamedSql(
	sql: string,
	params: Record<string, unknown> = {},
	dialect: SqlDialect
): CompiledSql {
	const values: unknown[] = [];
	const paramNames: string[] = [];
	const pgIndexByName = new Map<string, number>();

	let out = '';
	let i = 0;
	const len = sql.length;

	while (i < len) {
		const ch = sql[i];
		const next = sql[i + 1] ?? '';

		// Single-quoted string literal (handles '' escapes)
		if (ch === "'") {
			let j = i + 1;
			while (j < len) {
				if (sql[j] === "'" && sql[j + 1] === "'") {
					j += 2;
					continue;
				}
				if (sql[j] === '\\' && dialect === 'mysql') {
					j += 2;
					continue;
				}
				if (sql[j] === "'") {
					j++;
					break;
				}
				j++;
			}
			out += sql.slice(i, j);
			i = j;
			continue;
		}

		// Double-quoted identifier or backtick identifier
		if (ch === '"' || ch === '`') {
			const quote = ch;
			let j = i + 1;
			while (j < len) {
				if (sql[j] === quote && sql[j + 1] === quote) {
					j += 2;
					continue;
				}
				if (sql[j] === quote) {
					j++;
					break;
				}
				j++;
			}
			out += sql.slice(i, j);
			i = j;
			continue;
		}

		// Single-line comment --
		if (ch === '-' && next === '-') {
			const nl = sql.indexOf('\n', i);
			const end = nl === -1 ? len : nl + 1;
			out += sql.slice(i, end);
			i = end;
			continue;
		}

		// Block comment /* ... */
		if (ch === '/' && next === '*') {
			const close = sql.indexOf('*/', i + 2);
			const end = close === -1 ? len : close + 2;
			out += sql.slice(i, end);
			i = end;
			continue;
		}

		// PostgreSQL ::type cast
		if (ch === ':' && next === ':') {
			out += '::';
			i += 2;
			continue;
		}

		// Named parameter :name (not preceded by alphanumeric or underscore)
		if (ch === ':' && /[A-Za-z_]/.test(next)) {
			const prev = i > 0 ? sql[i - 1] : '';
			if (prev && /[A-Za-z0-9_:]/.test(prev)) {
				out += ch;
				i++;
				continue;
			}
			let j = i + 1;
			while (j < len && /[A-Za-z0-9_]/.test(sql[j])) {
				j++;
			}
			const name = sql.slice(i + 1, j);
			const val = Object.prototype.hasOwnProperty.call(params, name) ? params[name] : null;
			if (dialect === 'pg') {
				let idx = pgIndexByName.get(name);
				if (!idx) {
					values.push(val ?? null);
					paramNames.push(name);
					idx = values.length;
					pgIndexByName.set(name, idx);
				}
				out += `$${idx}`;
			} else {
				values.push(val ?? null);
				paramNames.push(name);
				out += '?';
			}
			i = j;
			continue;
		}

		out += ch;
		i++;
	}

	return { text: out, values, paramNames };
}
