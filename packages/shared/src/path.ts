import { isObj, isSafeKey, own } from "./object.js";

/** Canonical field path: string keys and numeric array indices. */
export type FieldPath = readonly (string | number)[];
/** Rendering style: `"dot"` gives `items.0.email`, `"bracket"` gives `items[0].email`. */
export type PathStyle = "bracket" | "dot";

/** Path segment object used by Standard Schema issues. */
export interface StandardSchemaPathSegment {
  /** The property key this segment refers to. */
  readonly key: PropertyKey;
}

/** Anything accepted as a field path: a dot/bracket string or an array of keys/segment objects. */
export type FieldPathInput =
  | string
  | readonly (PropertyKey | StandardSchemaPathSegment)[]
  | undefined;

/**
 * Renames server field paths to form field paths: a lookup table keyed by bracket or dot path,
 * or a function that returns the target path (or `undefined` to keep the original).
 */
export type FieldMap =
  | Readonly<Record<string, string | FieldPath>>
  | ((dotPath: string, bracketPath: string) => string | FieldPath | undefined);

/** Matches either a `[bracket]` segment (group 1) or a bare `dot.separated` segment (group 2). */
const SEGMENT_RE = /\[([^\]]*)\]|([^.[\]]+)/gu;
/** Matches digits only; used for bracket segments such as `[12]`. */
const DIGITS_RE = /^\d+$/u;
/** Matches canonical array indices: `0`, `7`, `42` but not `01`. */
const INDEX_RE = /^(?:0|[1-9]\d*)$/u;

function tokenize(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const match of path.matchAll(SEGMENT_RE)) {
    const bracket = match[1];
    const bare = match[2];
    if (bracket !== undefined) {
      if (bracket.length > 0) out.push(DIGITS_RE.test(bracket) ? Number(bracket) : bracket);
    } else if (bare !== undefined) {
      out.push(bare);
    }
  }
  return out;
}

function toRawItems(path: unknown): readonly unknown[] {
  if (typeof path === "string") return tokenize(path);
  return Array.isArray(path) ? path : [];
}

function mapTarget(fieldMap: FieldMap | undefined, dotPath: string, bracketPath: string): unknown {
  if (fieldMap === undefined) return undefined;
  if (typeof fieldMap === "function") return fieldMap(dotPath, bracketPath);
  return own(fieldMap, bracketPath) ?? own(fieldMap, dotPath);
}

/**
 * Parse a dot/bracket path string or Standard Schema path array into canonical segments.
 *
 * @param path - Path string (`"items[0].email"`), array of keys/segment objects, or nullish.
 * @returns Canonical segments; `[]` for nullish input or when any segment is unsafe.
 * @example
 * ```ts
 * parseFieldPath("items[0].email"); // ["items", 0, "email"]
 * ```
 *
 * Canonical non-negative integer segments (`items[0]`, `items.0`, numeric elements) become array
 * indices; non-canonical ones (`01`) stay strings. Huge numeric keys may still yield sparse arrays.
 * If ANY segment is unsafe (e.g. `__proto__`), the whole path is rejected and `[]` is returned,
 * so callers treat it as form-level/ignored instead of landing on a different field.
 */
export function parseFieldPath(path: unknown): (string | number)[] {
  if (path == null) return [];
  const rawItems = toRawItems(path);
  const out: (string | number)[] = [];
  for (const item of rawItems) {
    const segment = isObj(item) ? own(item, "key") : item;
    if (typeof segment === "number") {
      if (!isSafeKey(segment)) return [];
      out.push(segment);
    } else if (typeof segment === "string" && segment.length > 0) {
      if (!isSafeKey(segment)) return [];
      out.push(INDEX_RE.test(segment) ? Number(segment) : segment);
    }
  }
  return out;
}

/**
 * Render a path as dot notation.
 *
 * @param path - Canonical path segments.
 * @returns e.g. `items.0.email`.
 */
export const toDotPath = (path: FieldPath): string => path.join(".");

/**
 * Render a path as bracket notation for array indices.
 *
 * @param path - Canonical path segments.
 * @returns e.g. `items[0].email`.
 */
export const toBracketPath = (path: FieldPath): string =>
  // Matches a purely numeric segment between dots or string edges and wraps it in brackets.
  path.join(".").replaceAll(/(^|\.)(\d+)(?=\.|$)/gu, "[$2]");

/**
 * Format path input into `"bracket"` (`items[0].email`) or `"dot"` (`items.0.email`).
 *
 * @param segments - Path string or segment array.
 * @param style - Output style.
 * @returns The formatted path.
 * @default style "dot"
 */
export const formatPath = (
  segments: Exclude<FieldPathInput, undefined>,
  style: PathStyle = "dot",
): string => {
  const path = parseFieldPath(segments);
  return style === "dot" ? toDotPath(path) : toBracketPath(path);
};

function isFieldPathTarget(value: unknown): value is string | FieldPath {
  return typeof value === "string" || Array.isArray(value);
}

/**
 * Parse a raw server path, apply an optional {@link FieldMap}, and format it.
 *
 * @param raw - Raw path from the server.
 * @param style - Output style.
 * @param fieldMap - Optional rename table or function; unmatched paths pass through.
 * @returns The (possibly renamed) path in the requested style.
 */
export function remapPath(raw: unknown, style: PathStyle, fieldMap?: FieldMap): string {
  const path = parseFieldPath(raw);
  const dotPath = toDotPath(path);
  const bracketPath = toBracketPath(path);
  const target = mapTarget(fieldMap, dotPath, bracketPath);
  if (isFieldPathTarget(target)) return formatPath(target, style);
  return style === "dot" ? dotPath : bracketPath;
}
