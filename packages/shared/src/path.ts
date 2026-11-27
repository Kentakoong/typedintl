import { isObj, isSafeKey, own } from "./object.js";

export type FieldPath = readonly (string | number)[];
export type PathStyle = "bracket" | "dot";

export interface StandardSchemaPathSegment {
  readonly key: PropertyKey;
}

export type FieldPathInput =
  | string
  | readonly (PropertyKey | StandardSchemaPathSegment)[]
  | undefined;

export type FieldMap =
  | Readonly<Record<string, string | FieldPath>>
  | ((dotPath: string, bracketPath: string) => string | FieldPath | undefined);

const DIGITS_RE = /^\d+$/u;
const PATH_SPLIT_RE = /[.[\]]/u;

/** Parse a dot/bracket path string or Standard Schema path array into canonical segments. */
export function parseFieldPath(path: unknown): (string | number)[] {
  if (path == null) return [];
  const rawItems: readonly unknown[] =
    typeof path === "string" ? path.split(PATH_SPLIT_RE) : Array.isArray(path) ? path : [];
  const out: (string | number)[] = [];
  for (const item of rawItems) {
    const s = isObj(item) ? own(item, "key") : item;
    if (typeof s === "number" && isSafeKey(s)) {
      out.push(s);
    } else if (typeof s === "string" && s.length > 0 && isSafeKey(s)) {
      out.push(DIGITS_RE.test(s) ? Number(s) : s);
    }
  }
  return out;
}

export const toDotPath = (path: FieldPath): string => path.join(".");

export const toBracketPath = (path: FieldPath): string =>
  path.join(".").replaceAll(/(^|\.)(\d+)(?=\.|$)/gu, "[$2]");

/** Format canonical path segments into `"bracket"` (`items[0].email`) or `"dot"` (`items.0.email`). */
export const formatPath = (
  segments: Exclude<FieldPathInput, undefined>,
  style: PathStyle = "dot",
): string => {
  const p = parseFieldPath(segments);
  return style === "dot" ? toDotPath(p) : toBracketPath(p);
};

function isFieldPathTarget(val: unknown): val is string | FieldPath {
  return typeof val === "string" || Array.isArray(val);
}

export function remapPath(raw: unknown, style: PathStyle, fm?: FieldMap): string {
  const p = parseFieldPath(raw);
  const dot = toDotPath(p);
  const brk = toBracketPath(p);
  const hit =
    fm === undefined
      ? undefined
      : typeof fm === "function"
        ? fm(dot, brk)
        : (own(fm, brk) ?? own(fm, dot));
  return isFieldPathTarget(hit) ? formatPath(hit, style) : style === "dot" ? dot : brk;
}
