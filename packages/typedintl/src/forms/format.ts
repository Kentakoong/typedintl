import { isFn, isObj, primitiveStr, str } from "@typedintl/shared";
import { TI_PREFIX } from "./codec.js";
import { mapStandardIssue } from "./mappers.js";
import type { FormTranslator, IssueMapOptions } from "./types.js";

function callTranslator(tFn: unknown, key: string, params?: Record<string, unknown>): string {
  if (!isFn(tFn)) return "";
  const out = tFn(key, params);
  return typeof out === "string" ? out : "";
}

/** Format a raw Standard Schema issue, TypedIntlError, `\u001Eti:` string, translated server error, or plain string. */
export function formatError(err: unknown, t: FormTranslator, opts?: IssueMapOptions): string {
  if (err == null || err === false || err === "") return "";
  if (Array.isArray(err)) return formatError(err[0], t, opts);
  const tFn: unknown = t;
  if (typeof err === "string") {
    if (!err.startsWith(TI_PREFIX)) return err;
  } else if (isObj(err)) {
    const msg = str(err["message"]);
    if (err["translated"] === true && msg !== undefined) return msg;
    const key = str(err["key"]);
    if (err["$typedintl"] !== undefined && key !== undefined) {
      const params = isObj(err["params"]) ? err["params"] : undefined;
      return callTranslator(tFn, key, params);
    }
  } else {
    return primitiveStr(err) ?? "";
  }
  const ti = mapStandardIssue(err, opts);
  const translated = callTranslator(tFn, ti.code, ti.params);
  if (translated.length > 0) return translated;
  if (ti.message !== undefined && ti.message.length > 0) return ti.message;
  return ti.code;
}

/** Create a bound formatter `(err) => formatError(err, t, opts)`. */
export const createFormErrorFormatter =
  (t: FormTranslator, opts?: IssueMapOptions) =>
  (err: unknown): string =>
    formatError(err, t, opts);
