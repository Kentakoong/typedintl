const PRIM_DELIM_RE = /[\s,\]}]/u;
const JSON_PRIMITIVE_RE = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/u;

/** A key that appears twice in one JSON object: the later value replaces the earlier one. */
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
      /** Keys written more than once in this object (JSON allows it; the last one wins). */
      readonly duplicates?: readonly DuplicateObjectKey[] | undefined;
    };

function isJsonWhitespace(code: number | undefined): boolean {
  // space, tab, line feed, carriage return (RFC 8259)
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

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

interface JsonCursor {
  readonly source: string;
  readonly starts: readonly number[];
  pos: number;
}

interface Loc {
  readonly line: number;
  readonly column: number;
}

function skipWs(cur: JsonCursor): void {
  while (cur.pos < cur.source.length && isJsonWhitespace(cur.source.codePointAt(cur.pos))) {
    cur.pos++;
  }
}

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
const HEX4_RE = /^[\dA-Fa-f]{4}$/u;

/**
 * Decode one escape sequence; `cur.pos` points at the escape character after the backslash and is
 * left on its last character. Escapes JSON does not define throw, as `JSON.parse` does.
 */
function readEscape(cur: JsonCursor): string {
  const esc = cur.source[cur.pos] ?? "";
  if (esc === "u") {
    const hex = cur.source.slice(cur.pos + 1, cur.pos + 5);
    if (!HEX4_RE.test(hex)) throw new SyntaxError("Bad Unicode escape in JSON string");
    cur.pos += 4;
    return String.fromCodePoint(Number.parseInt(hex, 16));
  }
  const decoded = Object.hasOwn(SIMPLE_ESCAPES, esc) ? SIMPLE_ESCAPES[esc] : undefined;
  if (decoded === undefined) {
    throw new SyntaxError(
      esc === "" ? "Unterminated JSON string" : "Bad escaped character in JSON string",
    );
  }
  return decoded;
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
/** Code points below this must be escaped inside a JSON string (RFC 8259, section 7). */
const FIRST_UNESCAPED = 0x20;

/** Read a string; runs without escapes are copied with one `slice`, not char by char. */
function parseStr(cur: JsonCursor): string {
  const { source } = cur;
  cur.pos++; // skip '"'
  let out = "";
  let runStart = cur.pos;
  while (cur.pos < source.length) {
    const code = source.codePointAt(cur.pos);
    if (code === QUOTE) {
      out += source.slice(runStart, cur.pos);
      cur.pos++;
      return out;
    }
    if (code === BACKSLASH) {
      out += source.slice(runStart, cur.pos);
      cur.pos++;
      out += readEscape(cur);
      runStart = cur.pos + 1;
    } else if (code !== undefined && code < FIRST_UNESCAPED) {
      throw new SyntaxError("Bad control character in JSON string");
    }
    cur.pos++;
  }
  throw new SyntaxError("Unterminated JSON string");
}

/** Consume `,` (returns true) or the closing token (returns false); anything else throws. */
function nextSeparator(cur: JsonCursor, close: "}" | "]"): boolean {
  skipWs(cur);
  const ch = cur.source[cur.pos];
  if (ch === ",") {
    cur.pos++;
    return true;
  }
  if (ch === close) {
    cur.pos++;
    return false;
  }
  throw new SyntaxError(`Expected ',' or '${close}' in JSON ${close === "}" ? "object" : "array"}`);
}

function parseObject(cur: JsonCursor, loc: Loc): ParsedValueNode {
  cur.pos++;
  const map = new Map<string, ParsedValueNode>();
  let duplicates: DuplicateObjectKey[] | undefined;
  const done = (): ParsedValueNode => ({
    kind: "object",
    value: map,
    ...loc,
    ...(duplicates === undefined ? {} : { duplicates }),
  });
  skipWs(cur);
  if (cur.source[cur.pos] === "}") {
    cur.pos++;
    return { kind: "object", value: map, ...loc };
  }
  while (cur.pos < cur.source.length) {
    skipWs(cur);
    if (cur.source[cur.pos] !== '"') throw new SyntaxError("Expected JSON object key");
    const key = parseStr(cur);
    skipWs(cur);
    if (cur.source[cur.pos] !== ":") throw new SyntaxError("Expected ':' after JSON key");
    cur.pos++;
    const value = parseVal(cur);
    const previous = map.get(key);
    if (previous !== undefined) {
      duplicates ??= [];
      duplicates.push({
        key,
        previousLine: previous.line,
        previousColumn: previous.column,
        line: value.line,
        column: value.column,
      });
    }
    map.set(key, value);
    if (!nextSeparator(cur, "}")) return done();
  }
  throw new SyntaxError("Unterminated JSON object");
}

function parseArray(cur: JsonCursor, loc: Loc): ParsedValueNode {
  cur.pos++;
  const arr: ParsedValueNode[] = [];
  skipWs(cur);
  if (cur.source[cur.pos] === "]") {
    cur.pos++;
    return { kind: "array", value: arr, ...loc };
  }
  while (cur.pos < cur.source.length) {
    arr.push(parseVal(cur));
    if (!nextSeparator(cur, "]")) return { kind: "array", value: arr, ...loc };
  }
  throw new SyntaxError("Unterminated JSON array");
}

function parsePrimitive(cur: JsonCursor, loc: Loc): ParsedValueNode {
  const primStart = cur.pos;
  while (cur.pos < cur.source.length) {
    const nextChar = cur.source[cur.pos];
    if (nextChar === undefined || PRIM_DELIM_RE.test(nextChar)) break;
    cur.pos++;
  }
  const raw = cur.source.slice(primStart, cur.pos);
  if (raw.length === 0) {
    const ch = cur.source[cur.pos];
    throw new SyntaxError(ch === undefined ? "Unexpected end of JSON" : `Unexpected "${ch}"`);
  }
  if (!JSON_PRIMITIVE_RE.test(raw)) {
    throw new SyntaxError(`Unexpected JSON token "${raw}"`);
  }
  return { kind: "string", value: raw === "null" ? "" : raw, ...loc };
}

function parseVal(cur: JsonCursor): ParsedValueNode {
  skipWs(cur);
  const loc = offsetToLineCol(cur.starts, cur.pos);
  const ch = cur.source[cur.pos];
  if (ch === '"') return { kind: "string", value: parseStr(cur), ...loc };
  if (ch === "{") return parseObject(cur, loc);
  if (ch === "[") return parseArray(cur, loc);
  return parsePrimitive(cur, loc);
}

/** A JSON syntax error with the 1-based position where parsing stopped. */
export class JsonLocationError extends SyntaxError {
  /** 1-based line. */
  readonly line: number;
  /** 1-based column. */
  readonly column: number;

  constructor(message: string, loc: Loc) {
    super(`${message} (at ${loc.line}:${loc.column})`);
    this.name = "JsonLocationError";
    this.line = loc.line;
    this.column = loc.column;
  }
}

/**
 * Parse JSON into a value tree that records the line/column of every value. A leading UTF-8 BOM
 * is ignored.
 *
 * @throws {JsonLocationError} On invalid JSON.
 */
export function parseJsonWithLocations(input: string): ParsedValueNode {
  const source = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const cur: JsonCursor = { source, starts: buildLineStarts(source), pos: 0 };
  try {
    const root = parseVal(cur);
    skipWs(cur);
    if (cur.pos < source.length) throw new SyntaxError("Unexpected content after JSON value");
    return root;
  } catch (error) {
    if (!(error instanceof SyntaxError) || error instanceof JsonLocationError) throw error;
    throw new JsonLocationError(error.message, offsetToLineCol(cur.starts, cur.pos));
  }
}
