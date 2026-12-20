/** A catalog value tree with the source position of every value, and line/column helpers. */

/** A key written twice in one object literal: the later value replaces the earlier one. */
export interface DuplicateObjectKey {
  /** The repeated key (one segment, relative to its object). */
  readonly key: string;
  /** 1-based line of the value that was replaced. */
  readonly previousLine: number;
  /** 1-based column of the value that was replaced. */
  readonly previousColumn: number;
  /** 1-based line of the value that replaced it. */
  readonly line: number;
  /** 1-based column of the value that replaced it. */
  readonly column: number;
}

/** A catalog value with its 1-based source position; objects and arrays hold their children. */
export type ParsedValueNode =
  | {
      readonly kind: "string";
      readonly value: string;
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly kind: "array";
      readonly value: readonly ParsedValueNode[];
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly kind: "object";
      readonly value: ReadonlyMap<string, ParsedValueNode>;
      readonly line: number;
      readonly column: number;
      /** Keys written twice in the object literal. */
      readonly duplicates?: readonly DuplicateObjectKey[] | undefined;
    };

/** Offsets where each line of `source` starts. */
export function buildLineStarts(source: string): number[] {
  const starts = [0];
  let newline = source.indexOf("\n");
  while (newline !== -1) {
    starts.push(newline + 1);
    newline = source.indexOf("\n", newline + 1);
  }
  return starts;
}

export function offsetToLineCol(
  starts: readonly number[],
  offset: number,
): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midStart = starts[mid] ?? 0;
    if (midStart <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, column: offset - (starts[lineIdx] ?? 0) + 1 };
}

/** Brackets a source may nest before its parser is not asked to read it (it can crash deeper). */
export const MAX_SOURCE_NESTING = 1000;

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
const QUOTES = new Set(['"', "'", "`"]);

/** Where the string or comment starting at `index` ends (its last character), or `undefined`. */
function skipQuoted(source: string, index: number): number | undefined {
  const char = source[index] ?? "";
  if (QUOTES.has(char)) {
    let at = index + 1;
    while (at < source.length && source[at] !== char) at += source[at] === "\\" ? 2 : 1;
    return at;
  }
  if (char !== "/") return undefined;
  const next = source[index + 1];
  if (next === "/") {
    const end = source.indexOf("\n", index);
    return end === -1 ? source.length : end;
  }
  if (next !== "*") return undefined;
  const end = source.indexOf("*/", index + 2);
  return end === -1 ? source.length : end + 1;
}

/**
 * Whether `source` nests brackets (`(`, `[`, `{`) deeper than {@link MAX_SOURCE_NESTING}, outside
 * strings and comments: a quick scan before parsing, since the parser crashes the process on a
 * file nested some thousands deep. A template's `${}` counts as a string, so it may undercount.
 */
export function nestsTooDeep(source: string): boolean {
  let depth = 0;
  for (let index = 0; index < source.length; index++) {
    const skipped = skipQuoted(source, index);
    if (skipped !== undefined) {
      index = skipped;
      continue;
    }
    const char = source[index] ?? "";
    if (OPENERS.has(char)) {
      depth++;
      if (depth > MAX_SOURCE_NESTING) return true;
    } else if (CLOSERS.has(char)) {
      depth = Math.max(0, depth - 1);
    }
  }
  return false;
}
