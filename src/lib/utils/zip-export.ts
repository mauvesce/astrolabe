import type {
	ExportZipConfig,
	ExportZipDuplicateMode,
	ExportZipDuplicateRule
} from '$lib/types/workspace';

export type DetectedZipContentKind = 'json' | 'xml' | 'text';

export function isZipConfigReady(config?: ExportZipConfig | null): boolean {
	return Boolean(config && config.contentColumn.trim() && config.filenamePattern.trim());
}

export function detectZipContentKind(rawValue: unknown): DetectedZipContentKind {
	if (rawValue === null || rawValue === undefined) return 'text';
	if (rawValue instanceof Uint8Array || rawValue instanceof Date) return 'text';
	if (typeof rawValue === 'object') return 'json';

	if (typeof rawValue === 'string') {
		const trimmed = rawValue.trim();
		if (!trimmed) return 'text';

		if (
			(trimmed.startsWith('{') && trimmed.endsWith('}')) ||
			(trimmed.startsWith('[') && trimmed.endsWith(']'))
		) {
			try {
				JSON.parse(trimmed);
				return 'json';
			} catch {
				// Not valid JSON
			}
		}

		if (
			trimmed.startsWith('<') &&
			(trimmed.startsWith('<?xml') || /^<[A-Za-z_][\w:.-]*(?:\s|>|\/>)/.test(trimmed))
		) {
			return 'xml';
		}
	}

	return 'text';
}

export function serializeZipCellContent(
	rawValue: unknown,
	autoDetectJsonXml: boolean
): {
	content: string | Uint8Array;
	detectedKind: DetectedZipContentKind;
	isEmpty: boolean;
} {
	if (rawValue === null || rawValue === undefined) {
		return { content: '', detectedKind: 'text', isEmpty: true };
	}
	if (rawValue instanceof Uint8Array) {
		return {
			content: rawValue,
			detectedKind: 'text',
			isEmpty: rawValue.byteLength === 0
		};
	}
	if (rawValue instanceof Date) {
		return {
			content: rawValue.toISOString(),
			detectedKind: 'text',
			isEmpty: false
		};
	}
	if (typeof rawValue === 'object') {
		return {
			content: JSON.stringify(rawValue, null, 2),
			detectedKind: 'json',
			isEmpty: false
		};
	}

	const text = String(rawValue);
	const isEmpty = text.length === 0;
	const detectedKind = autoDetectJsonXml ? detectZipContentKind(text) : 'text';
	return { content: text, detectedKind, isEmpty };
}

function sanitizeSegment(raw: string): string {
	return raw
		.replace(/[\x00-\x1f<>:"|?*]/g, '_')
		.replace(/^\.+$/, '')
		.trim();
}

function sanitizePlaceholderValue(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	let str: string;
	if (raw instanceof Date) {
		str = raw.toISOString().slice(0, 10);
	} else if (typeof raw === 'object') {
		str = JSON.stringify(raw);
	} else {
		str = String(raw);
	}
	return str.replace(/[\\/:\x00-\x1f<>:"|?*]/g, '_').trim();
}

function lookupRowValue(row: Record<string, unknown>, key: string): unknown {
	if (Object.prototype.hasOwnProperty.call(row, key)) {
		return row[key];
	}
	const lower = key.toLowerCase();
	for (const [k, v] of Object.entries(row)) {
		if (k.toLowerCase() === lower) {
			return v;
		}
	}
	return undefined;
}

export function resolveZipEntryPath(
	pattern: string,
	row: Record<string, unknown>,
	rowIndex: number,
	options?: {
		autoDetectJsonXml?: boolean;
		detectedKind?: DetectedZipContentKind;
	}
): string {
	const autoDetect = Boolean(options?.autoDetectJsonXml);
	const kind = options?.detectedKind ?? 'text';
	const detectedExt = kind === 'json' ? 'json' : kind === 'xml' ? 'xml' : 'txt';
	const hasExplicitExtToken = /\{ext\}/i.test(pattern);

	const expanded = (pattern || '')
		.replace(/\{([^{}]+)\}/g, (_match, rawToken: string) => {
			const token = rawToken.trim();
			const lower = token.toLowerCase();
			if (lower === 'row_number' || lower === 'index') {
				return String(rowIndex + 1);
			}
			if (lower === 'ext') {
				return detectedExt;
			}
			const val = lookupRowValue(row, token);
			return sanitizePlaceholderValue(val);
		})
		.replace(/\\/g, '/');

	const segments = expanded
		.split('/')
		.map((seg) => sanitizeSegment(seg))
		.filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');

	if (segments.length === 0) {
		segments.push(`file_${rowIndex + 1}`);
	}

	if (autoDetect && !hasExplicitExtToken) {
		const lastIdx = segments.length - 1;
		const fileName = segments[lastIdx];
		if (kind === 'json' || kind === 'xml') {
			if (/\.(json|xml|txt)$/i.test(fileName)) {
				segments[lastIdx] = fileName.replace(/\.(json|xml|txt)$/i, `.${detectedExt}`);
			} else if (!/\.[A-Za-z0-9]{1,8}$/.test(fileName)) {
				segments[lastIdx] = `${fileName}.${detectedExt}`;
			}
		} else if (!/\.[A-Za-z0-9]{1,8}$/.test(fileName)) {
			segments[lastIdx] = `${fileName}.txt`;
		}
	}

	return segments.join('/');
}

export function resolveZipDuplicateAction(
	candidatePath: string,
	defaultMode: ExportZipDuplicateMode = 'suffix',
	rules?: ExportZipDuplicateRule[]
): ExportZipDuplicateMode {
	if (rules && rules.length > 0) {
		const fullLower = candidatePath.toLowerCase();
		const lastSlash = fullLower.lastIndexOf('/');
		const baseLower = lastSlash >= 0 ? fullLower.slice(lastSlash + 1) : fullLower;

		for (const rule of rules) {
			const needle = (rule.pattern ?? '').trim().toLowerCase();
			if (!needle) continue;
			const hasSlash = needle.includes('/');

			let matched = false;
			if (rule.operator === 'starts_with') {
				matched = fullLower.startsWith(needle) || (!hasSlash && baseLower.startsWith(needle));
			} else if (rule.operator === 'ends_with') {
				matched = fullLower.endsWith(needle);
			} else if (rule.operator === 'contains') {
				matched = fullLower.includes(needle);
			} else if (rule.operator === 'equals') {
				matched = fullLower === needle || (!hasSlash && baseLower === needle);
			}

			if (matched) {
				return rule.action;
			}
		}
	}

	return defaultMode;
}

export function dedupeZipEntryPath(
	candidatePath: string,
	usedPaths: Set<string>,
	duplicateMode: ExportZipDuplicateMode = 'suffix'
): string | null {
	if (!usedPaths.has(candidatePath)) {
		usedPaths.add(candidatePath);
		return candidatePath;
	}

	if (duplicateMode === 'overwrite') {
		return candidatePath;
	}
	if (duplicateMode === 'skip') {
		return null;
	}

	const lastSlash = candidatePath.lastIndexOf('/');
	const dir = lastSlash >= 0 ? candidatePath.slice(0, lastSlash + 1) : '';
	const base = lastSlash >= 0 ? candidatePath.slice(lastSlash + 1) : candidatePath;
	const dotIdx = base.lastIndexOf('.');
	const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
	const ext = dotIdx > 0 ? base.slice(dotIdx) : '';

	let counter = 2;
	while (true) {
		const next = `${dir}${stem}_${counter}${ext}`;
		if (!usedPaths.has(next)) {
			usedPaths.add(next);
			return next;
		}
		counter += 1;
	}
}
