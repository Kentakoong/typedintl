import { isObj, isSafeKey, parseFieldPath, str, type FieldPath } from "@typedintl/shared";
import type { NormalizedFieldError } from "./types.js";

export function coerceParams(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (isObj(raw)) {
    for (const k of Object.keys(raw)) {
      if (!isSafeKey(k)) continue;
      let v = raw[k];
      if (typeof v === "function") continue;
      if (typeof v === "string") {
        if (v === "true" || v === "false") v = v === "true";
        else if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v)) v = +v;
        else if (/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(v)) {
          const d = new Date(v);
          if (!Number.isNaN(+d) && (v.length > 10 || d.toISOString().slice(0, 10) === v)) v = d;
        }
      }
      out[k] = v;
    }
  }
  return out;
}

export function normalizeFields(raw: unknown): NormalizedFieldError[] | undefined {
  const out: NormalizedFieldError[] = [];
  if (Array.isArray(raw)) {
    for (const i of raw) {
      if (isObj(i)) {
        out.push({
          path: parseFieldPath((i["path"] ?? i["field"] ?? i["name"]) as FieldPath),
          code: str(i["code"]),
          message: str(i["message"] ?? i["reason"]),
          params: isObj(i["params"]) ? i["params"] : undefined,
        });
      }
    }
  } else if (isObj(raw)) {
    for (const k of Object.keys(raw)) {
      if (!isSafeKey(k)) continue;
      const v = raw[k];
      const path = parseFieldPath(k);
      if (typeof v === "string") out.push({ path, message: v });
      else if (isObj(v)) {
        out.push({
          path,
          code: str(v["code"]),
          message: str(v["message"] ?? v["reason"]),
          params: isObj(v["params"]) ? v["params"] : undefined,
        });
      }
    }
  }
  return out.length ? out : undefined;
}
