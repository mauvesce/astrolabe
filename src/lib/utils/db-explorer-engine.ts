import type { DbExplorerValueFormat } from '$lib/types/db-explorer';

export {
	applyGroupByClause,
	applyOrderByClause,
	evaluateWhereClause
} from './db-explorer-core';

export {
	buildMigrationSqlScript,
	compareTableSchemas,
	escapeSqlString,
	formatColumnTypeForEngine,
	formatColumnTypeSpec,
	formatSqlDefaultValue,
	formatSqlLiteral,
	formatTableIdentifier,
	generateAlterTableDdl,
	generateDatabaseDdl,
	generateTableDdl,
	NO_LENGTH_COLUMN_TYPES,
	quoteSqlIdentifier,
	quoteSqlStringLiteral
} from './sql-ddl';

export function inferValueFormat(val: unknown): Exclude<DbExplorerValueFormat, 'auto'> {
	if (val === null || val === undefined) return 'text';
	if (typeof val === 'object') return 'json';
	const raw = String(val).trim();
	if (!raw) return 'text';

	// JWT check: 3 base64url segments
	if (/^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{4,}$/.test(raw)) {
		try {
			const hdr = JSON.parse(atob(raw.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
			if (hdr && typeof hdr === 'object' && ('alg' in hdr || 'typ' in hdr)) {
				return 'jwt';
			}
		} catch {
			// not a valid JWT
		}
	}

	if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']'))) {
		try {
			JSON.parse(raw);
			return 'json';
		} catch {
			// fall through
		}
	}

	if (raw.startsWith('<?xml') || (/^<[a-zA-Z][\w:-]*(\s|>)/.test(raw) && raw.endsWith('>'))) {
		if (/^<!DOCTYPE html|^<html\b|^<div\b|^<p\b|^<section\b/i.test(raw)) {
			return 'html';
		}
		return 'xml';
	}

	if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WITH)\s+/i.test(raw)) {
		return 'sql';
	}

	if (/^[\w-]+:\s+.+\n[\w-]+:\s+/m.test(raw)) {
		return 'yaml';
	}

	return 'text';
}

export function decodeJwtParts(raw: string): { header: unknown; payload: unknown; signature: string } | null {
	try {
		const parts = raw.trim().split('.');
		if (parts.length !== 3) return null;
		const decodeSeg = (seg: string) => {
			const norm = seg.replace(/-/g, '+').replace(/_/g, '/');
			const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
			return JSON.parse(atob(padded));
		};
		return {
			header: decodeSeg(parts[0]),
			payload: decodeSeg(parts[1]),
			signature: parts[2]
		};
	} catch {
		return null;
	}
}

export function isLongOrStructuredValue(val: unknown): boolean {
	if (val === null || val === undefined) return false;
	if (typeof val === 'object') return true;
	const s = String(val);
	if (s.length > 48 || s.includes('\n')) return true;
	const fmt = inferValueFormat(s);
	return fmt !== 'text';
}
