import type { SqlToken } from "./types";

export interface IgnoredRange {
  from: number;
  to: number;
  kind: "comment" | "string";
  unclosed: boolean;
}

export interface TokenizeResult {
  tokens: SqlToken[];
  /** Ranges of comments and string literals, used to suppress completion inside them */
  ignoredRanges: IgnoredRange[];
}

const WORD_START = /[A-Za-z_]/;
const WORD_CHAR = /[A-Za-z0-9_$]/;
const DIGIT = /[0-9]/;

export function tokenizeSql(input: string): TokenizeResult {
  const tokens: SqlToken[] = [];
  const ignoredRanges: Array<IgnoredRange> = [];
  const len = input.length;
  let i = 0;

  while (i < len) {
    const ch = input[i];

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }

    // Single-line comment: -- ... or # ...
    if ((ch === "-" && input[i + 1] === "-") || ch === "#") {
      const start = i;
      while (i < len && input[i] !== "\n") i++;
      ignoredRanges.push({
        from: start,
        to: i,
        kind: "comment",
        unclosed: true,
      });
      continue;
    }

    // Block comment: /* ... */
    if (ch === "/" && input[i + 1] === "*") {
      const start = i;
      i += 2;
      while (i < len && !(input[i] === "*" && input[i + 1] === "/")) i++;
      let closed = false;
      if (i < len) {
        i += 2;
        closed = true;
      }
      ignoredRanges.push({
        from: start,
        to: i,
        kind: "comment",
        unclosed: !closed,
      });
      continue;
    }

    // Single-quoted string literal: '...'
    if (ch === "'") {
      const start = i;
      i++;
      let closed = false;
      while (i < len) {
        if (input[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      const raw = input.slice(start, i);
      ignoredRanges.push({
        from: start,
        to: i,
        kind: "string",
        unclosed: !closed,
      });
      tokens.push({ type: "string", value: raw, raw, from: start, to: i });
      continue;
    }

    // Quoted identifiers: `...`, "...", [...]
    if (ch === "`" || ch === '"' || ch === "[") {
      const start = i;
      const closeChar = ch === "[" ? "]" : ch;
      i++;
      let value = "";
      while (i < len) {
        if (input[i] === closeChar) {
          if (closeChar !== "]" && input[i + 1] === closeChar) {
            value += closeChar;
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += input[i];
        i++;
      }
      const raw = input.slice(start, i);
      tokens.push({ type: "quoted", value, raw, from: start, to: i });
      continue;
    }

    // Single-char punctuation
    if (ch === ".") {
      tokens.push({ type: "dot", value: ".", raw: ".", from: i, to: i + 1 });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", value: ",", raw: ",", from: i, to: i + 1 });
      i++;
      continue;
    }
    if (ch === ";") {
      tokens.push({
        type: "semicolon",
        value: ";",
        raw: ";",
        from: i,
        to: i + 1,
      });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", value: "(", raw: "(", from: i, to: i + 1 });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ")", raw: ")", from: i, to: i + 1 });
      i++;
      continue;
    }

    // Numbers
    if (DIGIT.test(ch)) {
      const start = i;
      while (i < len && (DIGIT.test(input[i]) || input[i] === ".")) i++;
      const raw = input.slice(start, i);
      tokens.push({ type: "number", value: raw, raw, from: start, to: i });
      continue;
    }

    // Words / unquoted identifiers / keywords
    if (WORD_START.test(ch)) {
      const start = i;
      i++;
      while (i < len && WORD_CHAR.test(input[i])) i++;
      const raw = input.slice(start, i);
      tokens.push({ type: "word", value: raw, raw, from: start, to: i });
      continue;
    }

    // Operators (two-char first)
    const two = input.slice(i, i + 2);
    if (
      two === "!=" ||
      two === "<>" ||
      two === "<=" ||
      two === ">=" ||
      two === "::" ||
      two === "||"
    ) {
      tokens.push({
        type: "operator",
        value: two,
        raw: two,
        from: i,
        to: i + 2,
      });
      i += 2;
      continue;
    }

    tokens.push({ type: "operator", value: ch, raw: ch, from: i, to: i + 1 });
    i++;
  }

  return { tokens, ignoredRanges };
}

export function isInsideIgnoredRange(
	pos: number,
	ignoredRanges: IgnoredRange[],
	options?: { allowStrings?: boolean }
): boolean {
	for (const r of ignoredRanges) {
		if (options?.allowStrings && r.kind === 'string') continue;
		if (pos > r.from && pos < r.to) return true;
		if (r.unclosed && pos === r.to) return true;
	}
	return false;
}
