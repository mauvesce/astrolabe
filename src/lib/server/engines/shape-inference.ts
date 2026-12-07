import type { InferredVariable } from '$lib/types/workspace';

function describeType(value: unknown): string {
	if (value === null) return 'null';
	if (Array.isArray(value)) return `array[${value.length}]`;
	return typeof value;
}

function formatSample(value: unknown): string | undefined {
	if (value === null || value === undefined) return undefined;
	if (typeof value === 'object') return undefined;
	const str = String(value);
	return str.length > 36 ? `${str.slice(0, 33)}…` : str;
}

/**
 * Recursively infers field paths, runtime types, and sample values from JSON/XML objects
 * to power Scenario variable autocomplete.
 */
export function inferResponseShape(
	value: unknown,
	prefix = '',
	maxFields = 32,
	maxDepth = 5
): InferredVariable[] {
	const out: InferredVariable[] = [];
	const seen = new Set<string>();

	function walk(node: unknown, path: string, depth: number): void {
		if (out.length >= maxFields || depth > maxDepth) return;

		if (Array.isArray(node)) {
			if (path && !seen.has(path)) {
				seen.add(path);
				out.push({ path, type: `array[${node.length}]` });
			}
			if (node.length > 0) {
				walk(node[0], `${path}[0]`, depth + 1);
			}
			return;
		}

		if (node !== null && typeof node === 'object') {
			for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
				if (out.length >= maxFields) break;
				const nextPath = path ? `${path}.${k}` : k;
				if (v !== null && typeof v === 'object') {
					walk(v, nextPath, depth + 1);
				} else if (!seen.has(nextPath)) {
					seen.add(nextPath);
					out.push({
						path: nextPath,
						type: describeType(v),
						sample: formatSample(v)
					});
				}
			}
			return;
		}

		if (path && !seen.has(path)) {
			seen.add(path);
			out.push({
				path,
				type: describeType(node),
				sample: formatSample(node)
			});
		}
	}

	walk(value, prefix, 0);
	return out;
}

/**
 * Resolves dotted + bracketed path expressions like `s1.data.rooms[0].hash` or `data.booking_id`.
 */
export function resolvePathExpression(root: unknown, expr: string): unknown {
	const cleaned = expr.trim().replace(/^\$\.?/, '');
	if (!cleaned) return root;

	const tokens = cleaned
		.replace(/\[(\d+|\*)\]/g, '.$1')
		.split('.')
		.filter(Boolean);

	let current: unknown = root;
	for (const token of tokens) {
		if (current === null || current === undefined) return undefined;
		if (token === '*' && Array.isArray(current)) {
			return current;
		}
		if (Array.isArray(current)) {
			const idx = Number(token);
			if (Number.isInteger(idx)) {
				current = current[idx];
				continue;
			}
			return undefined;
		}
		if (typeof current === 'object') {
			current = (current as Record<string, unknown>)[token];
			continue;
		}
		return undefined;
	}
	return current;
}

/**
 * Extracts an array of items from a JSONPath-like expression such as `$.data.rooms[*]`.
 * Automatically falls back to stripping leading `data.` when the response payload isn't wrapped in `{ data }`.
 */
export function extractJsonPathList(root: unknown, pathExpr: string): unknown[] {
	const raw = pathExpr.trim().replace(/\[\*\]/g, '');
	let resolved = resolvePathExpression(root, raw);
	if (resolved === undefined) {
		const withoutData = raw.replace(/^\$\.?data\.?/, '$.').replace(/^data\./, '');
		resolved = resolvePathExpression(root, withoutData);
	}
	if (Array.isArray(resolved)) return resolved;
	if (resolved !== undefined && resolved !== null) return [resolved];
	return [];
}

/**
 * Interpolates `{{s1.data.path}}` references and `$.field` row references in a template string.
 */
export function resolveTemplateString(
	template: string,
	stepContext: Record<string, unknown>,
	rowItem?: unknown
): string {
	let result = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
		const val = resolvePathExpression(stepContext, expr);
		if (val === undefined || val === null) return '';
		return typeof val === 'object' ? JSON.stringify(val) : String(val);
	});

	if (rowItem !== undefined) {
		const trimmed = result.trim();
		if (trimmed.startsWith('$.')) {
			const val = resolvePathExpression(rowItem, trimmed.slice(2));
			if (val === undefined || val === null) return '';
			return typeof val === 'object' ? JSON.stringify(val) : String(val);
		}
		result = result.replace(/\$\.([A-Za-z0-9_.\[\]]+)/g, (_m, expr: string) => {
			const val = resolvePathExpression(rowItem, expr);
			if (val === undefined || val === null) return '';
			return typeof val === 'object' ? JSON.stringify(val) : String(val);
		});
	}

	return result;
}
