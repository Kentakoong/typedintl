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
/**
 * Brackets a source may nest counting every one, also in strings, comments and regexes: a second,
 * looser bound for when the first scan misreads where a string or regex ends. It is a heuristic,
 * not a guarantee: closing brackets inside strings lower its count.
 */
const MAX_RAW_NESTING = 2500;

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
/** Characters after which a `/` starts a regex, not a division. */
const BEFORE_REGEX = new Set("(,=:[!&|?{};+-*%<>~^");
/** Words after which a `/` starts a regex. */
const KEYWORDS_BEFORE_REGEX = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "void",
  "yield",
  "await",
  "delete",
  "instanceof",
  "new",
]);
const WORD_CHAR_RE = /[\w$]/u;

/** Where a `'` or `"` string starting at `index` ends (its closing quote). */
function stringEnd(source: string, index: number): number {
  const quote = source[index];
  let at = index + 1;
  while (at < source.length && source[at] !== quote) at += source[at] === "\\" ? 2 : 1;
  return at;
}

/** Where a regex starting at `index` ends (its closing `/`, or the end of its line). */
function regexEnd(source: string, index: number): number {
  let inClass = false;
  for (let at = index + 1; at < source.length; at++) {
    const char = source[at];
    if (char === "\\") at++;
    else if (char === "\n") return at;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) return at;
  }
  return source.length;
}

/**
 * Where a template's text starting at `index` stops: at its closing backtick (`opens` false), or at
 * the `{` of a `${` (`opens` true).
 */
function templateStop(source: string, index: number): { at: number; opens: boolean } {
  for (let at = index; at < source.length; at++) {
    const char = source[at];
    if (char === "\\") at++;
    else if (char === "`") return { at, opens: false };
    else if (char === "$" && source[at + 1] === "{") return { at: at + 1, opens: true };
  }
  return { at: source.length, opens: false };
}

/** Whether a `/` at `index` starts a regex, judged by what precedes it. */
function startsRegex(source: string, index: number): boolean {
  let at = index - 1;
  while (at >= 0 && /\s/u.test(source[at] ?? "")) at--;
  const before = source[at] ?? "";
  if (before === "" || BEFORE_REGEX.has(before)) return true;
  if (!WORD_CHAR_RE.test(before)) return false;
  let start = at;
  while (start > 0 && WORD_CHAR_RE.test(source[start - 1] ?? "")) start--;
  return KEYWORDS_BEFORE_REGEX.has(source.slice(start, at + 1));
}

/** Where the comment, string or regex starting at `index` ends, or `undefined` for none. */
function skipped(source: string, index: number): number | undefined {
  const char = source[index];
  if (char === '"' || char === "'") return stringEnd(source, index);
  if (char !== "/") return undefined;
  const next = source[index + 1];
  if (next === "/") {
    const end = source.indexOf("\n", index);
    return end === -1 ? source.length : end;
  }
  if (next === "*") {
    const end = source.indexOf("*/", index + 2);
    return end === -1 ? source.length : end + 1;
  }
  return startsRegex(source, index) ? regexEnd(source, index) : undefined;
}

/**
 * The deepest nesting of brackets outside strings, comments and regexes, counting a template's
 * `${}` and what it holds, stopping once past `limit`.
 */
function codeNesting(source: string, limit: number): number {
  let depth = 0;
  // The depth at which each template `${` opened, innermost last.
  const templates: number[] = [];
  for (let index = 0; index < source.length && depth <= limit; index++) {
    const char = source[index] ?? "";
    const end = skipped(source, index);
    if (end !== undefined) {
      index = end;
    } else if (char === "`" || (char === "}" && templates.at(-1) === depth)) {
      if (char === "}") {
        templates.pop();
        depth--;
      }
      const stop = templateStop(source, index + 1);
      index = stop.at;
      if (stop.opens) templates.push(++depth);
    } else if (OPENERS.has(char)) {
      depth++;
    } else if (CLOSERS.has(char)) {
      depth = Math.max(0, depth - 1);
    }
  }
  return depth;
}

/** The deepest nesting of every bracket in `source`, strings and comments too, past `limit`. */
function rawNesting(source: string, limit: number): number {
  let depth = 0;
  for (let index = 0; index < source.length && depth <= limit; index++) {
    const char = source[index] ?? "";
    if (OPENERS.has(char)) depth++;
    else if (CLOSERS.has(char)) depth = Math.max(0, depth - 1);
  }
  return depth;
}

/**
 * Whether `source` nests brackets (`(`, `[`, `{`) deeper than {@link MAX_SOURCE_NESTING} outside
 * strings, comments and regexes (a template's `${}` counted), or deeper than a higher bound
 * counting every bracket: a quick scan before parsing, since the parser crashes the process on a
 * file nested some thousands deep.
 */
export function nestsTooDeep(source: string): boolean {
  return (
    codeNesting(source, MAX_SOURCE_NESTING) > MAX_SOURCE_NESTING ||
    rawNesting(source, MAX_RAW_NESTING) > MAX_RAW_NESTING
  );
}
