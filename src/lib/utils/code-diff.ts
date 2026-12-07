import { diffLines, diffWordsWithSpace } from 'diff';
import hljs from 'highlight.js/lib/common';

const MAX_HIGHLIGHT_CHARS = 400_000;
const MAX_HIGHLIGHT_LINES = 6000;
const MAX_INLINE_DIFF_CHARS = 500;
const DEFAULT_CONTEXT_LINES = 3;

export interface HighlightToken {
	text: string;
	cls: string;
}

export interface InlineSegment {
	text: string;
	emphasized: boolean;
}

export interface UnifiedDiffRow {
	type: 'context' | 'added' | 'removed';
	oldLineNo: number | null;
	newLineNo: number | null;
	tokens: HighlightToken[];
	inline?: InlineSegment[];
	hunkStart?: number;
}

export interface UnifiedHunkSeparator {
	type: 'hunk';
	id: string;
	hiddenCount: number;
	startOldLine: number;
	startNewLine: number;
}

export type UnifiedDisplayRow = UnifiedDiffRow | UnifiedHunkSeparator;

export interface SideBySideDiffRow {
	kind: 'context' | 'modified' | 'added' | 'removed';
	leftLineNo: number | null;
	rightLineNo: number | null;
	leftTokens: HighlightToken[];
	rightTokens: HighlightToken[];
	leftInline?: InlineSegment[];
	rightInline?: InlineSegment[];
	hunkStart?: number;
}

export interface SideBySideHunkSeparator {
	kind: 'hunk';
	id: string;
	hiddenCount: number;
	startLeftLine: number;
	startRightLine: number;
}

export type SideBySideDisplayRow = SideBySideDiffRow | SideBySideHunkSeparator;

const EXT_LANG_MAP: Record<string, string> = {
	ts: 'typescript',
	tsx: 'typescript',
	mts: 'typescript',
	js: 'javascript',
	mjs: 'javascript',
	cjs: 'javascript',
	jsx: 'javascript',
	json: 'json',
	yml: 'yaml',
	yaml: 'yaml',
	xml: 'xml',
	wsdl: 'xml',
	html: 'xml',
	svg: 'xml',
	css: 'css',
	scss: 'scss',
	sh: 'bash',
	bash: 'bash',
	zsh: 'bash',
	conf: 'nginx',
	nginx: 'nginx',
	ini: 'ini',
	env: 'ini',
	production: 'ini',
	staging: 'ini',
	sql: 'sql',
	md: 'markdown',
	py: 'python',
	go: 'go',
	php: 'php',
	txt: 'plaintext'
};

export function detectLanguage(filenameOrPath: string): string {
	const base = filenameOrPath.split('/').pop() || '';
	if (base.startsWith('.env')) return 'ini';
	const ext = base.includes('.') ? base.split('.').pop()?.toLowerCase() || '' : '';
	return EXT_LANG_MAP[ext] || 'plaintext';
}

function decodeHtmlEntities(text: string): string {
	return text
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#x27;|&#39;/g, "'")
		.replace(/&amp;/g, '&');
}

/**
 * Safely parses highlight.js HTML markup into structured per-line tokens so Svelte
 * renders pure text nodes without {@html}. Guards against huge files to keep UI responsive.
 */
export function highlightLines(code: string, language: string): HighlightToken[][] {
	const rawLines = code.split('\n');
	if (!code) return [[]];

	if (code.length > MAX_HIGHLIGHT_CHARS || rawLines.length > MAX_HIGHLIGHT_LINES) {
		return rawLines.map((line) => (line ? [{ text: line, cls: '' }] : []));
	}

	let highlightedHtml = '';
	try {
		if (language !== 'plaintext' && hljs.getLanguage(language)) {
			highlightedHtml = hljs.highlight(code, { language, ignoreIllegals: true }).value;
		} else if (language !== 'plaintext') {
			highlightedHtml = hljs.highlightAuto(code).value;
		} else {
			return rawLines.map((line) => (line ? [{ text: line, cls: '' }] : []));
		}
	} catch {
		return rawLines.map((line) => (line ? [{ text: line, cls: '' }] : []));
	}

	const lines: HighlightToken[][] = [[]];
	const classStack: string[] = [];
	const tagRegex = /<span class="([^"]+)">|<\/span>|([^<]+)/g;
	let match: RegExpExecArray | null;

	while ((match = tagRegex.exec(highlightedHtml)) !== null) {
		if (match[1] !== undefined) {
			classStack.push(match[1]);
		} else if (match[0] === '</span>') {
			classStack.pop();
		} else if (match[2] !== undefined) {
			const decoded = decodeHtmlEntities(match[2]);
			const cls = classStack.join(' ');
			const parts = decoded.split('\n');
			for (let i = 0; i < parts.length; i++) {
				if (i > 0) lines.push([]);
				if (parts[i]) {
					lines[lines.length - 1].push({ text: parts[i], cls });
				}
			}
		}
	}

	while (lines.length < rawLines.length) {
		lines.push([]);
	}
	return lines;
}

function splitChunkLines(value: string): string[] {
	const lines = value.split('\n');
	if (lines.length > 0 && lines[lines.length - 1] === '') {
		lines.pop();
	}
	return lines;
}

function computePairedInlineDiff(
	leftLine: string,
	rightLine: string
): { leftInline: InlineSegment[]; rightInline: InlineSegment[] } | null {
	if (leftLine.length > MAX_INLINE_DIFF_CHARS || rightLine.length > MAX_INLINE_DIFF_CHARS) {
		return null;
	}
	const parts = diffWordsWithSpace(leftLine, rightLine);
	const leftInline: InlineSegment[] = [];
	const rightInline: InlineSegment[] = [];

	for (const part of parts) {
		if (part.removed) {
			leftInline.push({ text: part.value, emphasized: true });
		} else if (part.added) {
			rightInline.push({ text: part.value, emphasized: true });
		} else {
			leftInline.push({ text: part.value, emphasized: false });
			rightInline.push({ text: part.value, emphasized: false });
		}
	}

	return { leftInline, rightInline };
}

export interface DiffHunkRange {
	index: number;
	masterStart: number;
	masterEnd: number;
	targetStart: number;
	targetEnd: number;
	masterLines: string[];
	targetLines: string[];
}

export interface ComputedDiff {
	unified: UnifiedDiffRow[];
	sideBySide: SideBySideDiffRow[];
	hunkCount: number;
	hunks: DiffHunkRange[];
	stats: {
		added: number;
		removed: number;
		unchanged: number;
	};
	masterLines: HighlightToken[][];
	targetLines: HighlightToken[][];
}

export function applyHunkResolution(
	customText: string,
	hunk: DiffHunkRange,
	choice: 'target' | 'both'
): string {
	const lines = customText.split('\n');
	const replacement =
		choice === 'both' ? [...hunk.masterLines, ...hunk.targetLines] : [...hunk.targetLines];
	const deleteCount = Math.max(0, hunk.masterEnd - hunk.masterStart);
	const insertAt = Math.min(Math.max(0, hunk.masterStart), lines.length);
	lines.splice(insertAt, deleteCount, ...replacement);
	return lines.join('\n');
}

function annotateHunkStarts<T>(rows: T[], isChanged: (row: T) => boolean, setHunk: (row: T, index: number) => void): number {
	let hunkCount = 0;
	let inHunk = false;
	for (const row of rows) {
		if (isChanged(row)) {
			if (!inHunk) {
				setHunk(row, hunkCount);
				hunkCount++;
				inHunk = true;
			}
		} else {
			inHunk = false;
		}
	}
	return hunkCount;
}

function computeVisibleMask<T>(rows: T[], isChanged: (row: T) => boolean, contextLines: number): boolean[] {
	const n = rows.length;
	const mask = new Array<boolean>(n).fill(false);
	for (let i = 0; i < n; i++) {
		if (!isChanged(rows[i])) continue;
		const start = Math.max(0, i - contextLines);
		const end = Math.min(n - 1, i + contextLines);
		for (let j = start; j <= end; j++) {
			mask[j] = true;
		}
	}
	// Close tiny 1–2 line gaps so separators only appear for meaningful stretches
	let i = 0;
	while (i < n) {
		if (!mask[i]) {
			const gapStart = i;
			while (i < n && !mask[i]) i++;
			const gapLen = i - gapStart;
			if (gapStart > 0 && i < n && gapLen <= 2) {
				for (let k = gapStart; k < i; k++) mask[k] = true;
			}
		} else {
			i++;
		}
	}
	return mask;
}

export function collapseUnifiedHunks(
	rows: UnifiedDiffRow[],
	contextLines = DEFAULT_CONTEXT_LINES
): UnifiedDisplayRow[] {
	const mask = computeVisibleMask(rows, (r) => r.type !== 'context', contextLines);
	const out: UnifiedDisplayRow[] = [];
	let i = 0;
	while (i < rows.length) {
		if (mask[i]) {
			out.push(rows[i]);
			i++;
		} else {
			const start = i;
			while (i < rows.length && !mask[i]) i++;
			const firstHidden = rows[start];
			out.push({
				type: 'hunk',
				id: `uh_${start}_${i}`,
				hiddenCount: i - start,
				startOldLine: firstHidden.oldLineNo ?? 1,
				startNewLine: firstHidden.newLineNo ?? 1
			});
		}
	}
	return out;
}

export function collapseSideBySideHunks(
	rows: SideBySideDiffRow[],
	contextLines = DEFAULT_CONTEXT_LINES
): SideBySideDisplayRow[] {
	const mask = computeVisibleMask(rows, (r) => r.kind !== 'context', contextLines);
	const out: SideBySideDisplayRow[] = [];
	let i = 0;
	while (i < rows.length) {
		if (mask[i]) {
			out.push(rows[i]);
			i++;
		} else {
			const start = i;
			while (i < rows.length && !mask[i]) i++;
			const firstHidden = rows[start];
			out.push({
				kind: 'hunk',
				id: `sh_${start}_${i}`,
				hiddenCount: i - start,
				startLeftLine: firstHidden.leftLineNo ?? 1,
				startRightLine: firstHidden.rightLineNo ?? 1
			});
		}
	}
	return out;
}

/**
 * Compares Target (current) -> Master (reference), so:
 *   - removed = present on Target only (will be replaced/removed on sync)
 *   - added   = present on Master only (will be written on sync)
 */
export function computeCodeDiff(
	targetContent: string,
	masterContent: string,
	filename: string
): ComputedDiff {
	const lang = detectLanguage(filename);
	const targetTokensByLine = highlightLines(targetContent, lang);
	const masterTokensByLine = highlightLines(masterContent, lang);

	const changes = diffLines(targetContent, masterContent);

	const unified: UnifiedDiffRow[] = [];
	const sideBySide: SideBySideDiffRow[] = [];
	let targetLineCursor = 0;
	let masterLineCursor = 0;
	let added = 0;
	let removed = 0;
	let unchanged = 0;

	const hunks: DiffHunkRange[] = [];
	let openHunk: DiffHunkRange | null = null;
	const ensureOpenHunk = () => {
		if (!openHunk) {
			openHunk = {
				index: hunks.length,
				masterStart: masterLineCursor,
				masterEnd: masterLineCursor,
				targetStart: targetLineCursor,
				targetEnd: targetLineCursor,
				masterLines: [],
				targetLines: []
			};
			hunks.push(openHunk);
		}
		return openHunk;
	};

	let idx = 0;
	while (idx < changes.length) {
		const curr = changes[idx];
		const next = changes[idx + 1];

		if (curr.removed && next?.added) {
			const remLines = splitChunkLines(curr.value);
			const addLines = splitChunkLines(next.value);
			const pairCount = Math.max(remLines.length, addLines.length);
			const hunk = ensureOpenHunk();
			hunk.targetLines.push(...remLines);
			hunk.masterLines.push(...addLines);

			const remRows: UnifiedDiffRow[] = [];
			const addRows: UnifiedDiffRow[] = [];

			for (let k = 0; k < pairCount; k++) {
				const hasRem = k < remLines.length;
				const hasAdd = k < addLines.length;
				const remTokens = hasRem ? (targetTokensByLine[targetLineCursor] ?? []) : [];
				const addTokens = hasAdd ? (masterTokensByLine[masterLineCursor] ?? []) : [];
				const remNo = hasRem ? targetLineCursor + 1 : null;
				const addNo = hasAdd ? masterLineCursor + 1 : null;

				let leftInline: InlineSegment[] | undefined;
				let rightInline: InlineSegment[] | undefined;
				if (hasRem && hasAdd) {
					const inline = computePairedInlineDiff(remLines[k], addLines[k]);
					if (inline) {
						leftInline = inline.leftInline;
						rightInline = inline.rightInline;
					}
				}

				if (hasRem) {
					remRows.push({
						type: 'removed',
						oldLineNo: remNo,
						newLineNo: null,
						tokens: remTokens,
						inline: leftInline
					});
					targetLineCursor++;
					removed++;
				}
				if (hasAdd) {
					addRows.push({
						type: 'added',
						oldLineNo: null,
						newLineNo: addNo,
						tokens: addTokens,
						inline: rightInline
					});
					masterLineCursor++;
					added++;
				}

				sideBySide.push({
					kind: hasRem && hasAdd ? 'modified' : hasAdd ? 'added' : 'removed',
					leftLineNo: addNo,
					rightLineNo: remNo,
					leftTokens: addTokens,
					rightTokens: remTokens,
					leftInline: rightInline,
					rightInline: leftInline
				});
			}

			hunk.masterEnd = masterLineCursor;
			hunk.targetEnd = targetLineCursor;
			unified.push(...remRows, ...addRows);
			idx += 2;
			continue;
		}

		const chunkLines = splitChunkLines(curr.value);
		if (curr.removed) {
			const hunk = ensureOpenHunk();
			hunk.targetLines.push(...chunkLines);
			for (let k = 0; k < chunkLines.length; k++) {
				const no = targetLineCursor + 1;
				const tokens = targetTokensByLine[targetLineCursor] ?? [];
				unified.push({
					type: 'removed',
					oldLineNo: no,
					newLineNo: null,
					tokens
				});
				sideBySide.push({
					kind: 'removed',
					leftLineNo: null,
					rightLineNo: no,
					leftTokens: [],
					rightTokens: tokens
				});
				targetLineCursor++;
				removed++;
			}
			hunk.targetEnd = targetLineCursor;
		} else if (curr.added) {
			const hunk = ensureOpenHunk();
			hunk.masterLines.push(...chunkLines);
			for (let k = 0; k < chunkLines.length; k++) {
				const no = masterLineCursor + 1;
				const tokens = masterTokensByLine[masterLineCursor] ?? [];
				unified.push({
					type: 'added',
					oldLineNo: null,
					newLineNo: no,
					tokens
				});
				sideBySide.push({
					kind: 'added',
					leftLineNo: no,
					rightLineNo: null,
					leftTokens: tokens,
					rightTokens: []
				});
				masterLineCursor++;
				added++;
			}
			hunk.masterEnd = masterLineCursor;
		} else {
			openHunk = null;
			for (let k = 0; k < chunkLines.length; k++) {
				const oldNo = targetLineCursor + 1;
				const newNo = masterLineCursor + 1;
				const tokens = masterTokensByLine[masterLineCursor] ?? [];
				unified.push({
					type: 'context',
					oldLineNo: oldNo,
					newLineNo: newNo,
					tokens
				});
				sideBySide.push({
					kind: 'context',
					leftLineNo: newNo,
					rightLineNo: oldNo,
					leftTokens: tokens,
					rightTokens: targetTokensByLine[targetLineCursor] ?? []
				});
				targetLineCursor++;
				masterLineCursor++;
				unchanged++;
			}
		}
		idx++;
	}

	const hunkCount = annotateHunkStarts(
		unified,
		(r) => r.type !== 'context',
		(r, h) => {
			r.hunkStart = h;
		}
	);
	annotateHunkStarts(
		sideBySide,
		(r) => r.kind !== 'context',
		(r, h) => {
			r.hunkStart = h;
		}
	);

	return {
		unified,
		sideBySide,
		hunkCount,
		hunks,
		stats: { added, removed, unchanged },
		masterLines: masterTokensByLine,
		targetLines: targetTokensByLine
	};
}
