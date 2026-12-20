import { type IgnoredRange, tokenizeSql } from "./tokenizer";
import type { SqlToken } from "./types";

export interface ActiveStatement {
  text: string;
  /** Start offset of this statement in the full document */
  offset: number;
  /** Cursor offset relative to this statement */
  cursorOffset: number;
  tokens: SqlToken[];
  ignoredRanges: Array<IgnoredRange>;
}

export function sliceActiveStatement(
  doc: string,
  cursorPos: number,
): ActiveStatement {
  const { tokens } = tokenizeSql(doc);

  let stmtStart = 0;
  let stmtEnd = doc.length;

  for (const tok of tokens) {
    if (tok.type !== "semicolon") continue;
    if (tok.to <= cursorPos) {
      stmtStart = tok.to;
    } else {
      stmtEnd = tok.from;
      break;
    }
  }

  const text = doc.slice(stmtStart, stmtEnd);
  const sliced = tokenizeSql(text);

  return {
    text,
    offset: stmtStart,
    cursorOffset: Math.max(0, cursorPos - stmtStart),
    tokens: sliced.tokens,
    ignoredRanges: sliced.ignoredRanges,
  };
}

export interface SlicedStatement {
  index: number;
  text: string;
  /** Exact character start/end of the trimmed statement in `doc` */
  from: number;
  to: number;
  /** Raw segment bounds (between semicolons) for cursor matching */
  rawFrom: number;
  rawTo: number;
}

/**
 * Splits a SQL script into individual executable statements using the SQL tokenizer
 * (ignoring semicolons inside strings, quoted identifiers, and comments).
 */
export function sliceAllStatements(doc: string): SlicedStatement[] {
  const { tokens } = tokenizeSql(doc);
  const boundaries: Array<{ rawFrom: number; rawTo: number }> = [];

  let segStart = 0;
  for (const tok of tokens) {
    if (tok.type !== "semicolon") continue;
    boundaries.push({ rawFrom: segStart, rawTo: tok.from });
    segStart = tok.to;
  }
  boundaries.push({ rawFrom: segStart, rawTo: doc.length });

  const results: SlicedStatement[] = [];
  for (const { rawFrom, rawTo } of boundaries) {
    const raw = doc.slice(rawFrom, rawTo);
    const { tokens: stmtTokens } = tokenizeSql(raw);
    if (stmtTokens.length === 0) continue;

    // Slice from first executable SQL token to last token so leading/trailing
    // commented-out queries are never included in the executed or logged statement.
    const firstTok = stmtTokens[0];
    const lastTok = stmtTokens[stmtTokens.length - 1];
    const from = rawFrom + firstTok.from;
    const to = rawFrom + lastTok.to;
    const trimmed = doc.slice(from, to).trim();
    if (!trimmed) continue;

    results.push({
      index: results.length,
      text: trimmed,
      from,
      to,
      rawFrom,
      rawTo,
    });
  }

  return results;
}
