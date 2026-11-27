import { isObj, isSafeKey } from "@typedintl/shared";
import { formatError } from "./format.js";
import type { FormTranslator, IssueMapOptions } from "./types.js";

/** Format Conform `field.errors` arrays or `submission.error` maps with the active translator. */
export function formatConformErrors(
  errors: readonly unknown[] | undefined,
  t: FormTranslator,
  opts?: IssueMapOptions,
): string[];
export function formatConformErrors<
  T extends Record<string, readonly unknown[] | null | undefined>,
>(errors: T, t: FormTranslator, opts?: IssueMapOptions): { [K in keyof T]: string[] };
export function formatConformErrors(
  errors: readonly unknown[] | Record<string, readonly unknown[] | null | undefined> | undefined,
  t: FormTranslator,
  opts?: IssueMapOptions,
): string[] | Record<string, string[]> {
  if (!errors) return [];
  if (Array.isArray(errors)) {
    return errors.map((e) => formatError(e, t, opts)).filter(Boolean);
  }
  const out: Record<string, string[]> = {};
  if (isObj(errors)) {
    for (const k of Object.keys(errors)) {
      if (!isSafeKey(k)) continue;
      const v = errors[k];
      out[k] = Array.isArray(v) ? v.map((e) => formatError(e, t, opts)).filter(Boolean) : [];
    }
  }
  return out;
}
