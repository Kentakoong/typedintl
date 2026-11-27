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

/** Parse a dot/bracket path string or Standard Schema path array into canonical segments. */
export function parseFieldPath(path: FieldPathInput): (string | number)[] {
  const out: (string | number)[] = [];
  for (const item of Array.isArray(path)
    ? path
    : typeof path === "string"
      ? path.split(/[.[\]]/)
      : []) {
    const s = isObj(item) ? own<PropertyKey>(item, "key") : item;
    if ((typeof s === "number" || typeof s === "string") && s !== "" && isSafeKey(String(s))) {
      out.push(/^\d+$/.test(String(s)) ? +s : s);
    }
  }
  return out;
}

export const toDotPath = (path: FieldPath): string => path.join(".");

export const toBracketPath = (path: FieldPath): string =>
  path.join(".").replace(/(^|\.)(\d+)(?=\.|$)/g, "[$2]");

/** Format canonical path segments into `"bracket"` (`items[0].email`) or `"dot"` (`items.0.email`). */
export const formatPath = (
  segments: Exclude<FieldPathInput, undefined>,
  style: PathStyle = "dot",
): string => {
  const p = parseFieldPath(segments);
  return style === "dot" ? toDotPath(p) : toBracketPath(p);
};

export function remapPath(raw: FieldPathInput, style: PathStyle, fm?: FieldMap): string {
  const p = parseFieldPath(raw);
  const dot = toDotPath(p);
  const brk = toBracketPath(p);
  const hit =
    fm &&
    (typeof fm === "function"
      ? fm(dot, brk)
      : (own<string | FieldPath>(fm, brk) ?? own<string | FieldPath>(fm, dot)));
  return hit !== undefined ? formatPath(hit, style) : style === "dot" ? dot : brk;
}
