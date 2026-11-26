import { isObj, str } from "@typedintl/shared";
import { TI_PREFIX } from "./codec.js";
import { mapStandardIssue } from "./mappers.js";
import type { FormTranslator, IssueMapOptions } from "./types.js";

/** Format a raw Standard Schema issue, TypedIntlError, `\u001Eti:` string, translated server error, or plain string. */
export function formatError(err: unknown, t: FormTranslator, opts?: IssueMapOptions): string {
  if (!err) return "";
  if (Array.isArray(err)) return formatError(err[0], t, opts);
  if (typeof err === "string") {
    if (!err.startsWith(TI_PREFIX)) return err;
  } else if (!isObj(err)) {
    return String(err);
  } else {
    const msg = str(err["message"]);
    if (err["translated"] && msg !== undefined) return msg;
    if (err["$typedintl"]) {
      return (t as (k: string, p?: unknown) => string)(err["key"] as string, err["params"]) || "";
    }
  }
  const ti = mapStandardIssue(err, opts);
  return (t as (k: string, p?: unknown) => string)(ti.code, ti.params) || ti.message || ti.code;
}

/** Create a bound formatter `(err) => formatError(err, t, opts)`. */
export const createFormErrorFormatter =
  (t: FormTranslator, opts?: IssueMapOptions) =>
  (err: unknown): string =>
    formatError(err, t, opts);
