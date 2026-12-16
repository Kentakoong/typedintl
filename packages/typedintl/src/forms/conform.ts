import { isObj, isSafeKey } from "@typedintl/shared";
import { formatError } from "./format.js";
import type { FormTranslators, IssueMapOptions } from "./types.js";

/**
 * Format Conform `field.errors` arrays or `submission.error` maps with the active translator.
 *
 * @param errors - A `field.errors` array, or a `{ field: errors[] }` map.
 * @param t - Translator used for codes, or several tried in order (see `formatError`).
 * @param options - Issue mapping options (`prefix`).
 * @returns Formatted messages (empty ones removed), or the same map shape with formatted arrays.
 * @example
 * ```ts
 * const messages = formatConformErrors(fields.email.errors, intl.t);
 * ```
 */
export function formatConformErrors(
  errors: readonly unknown[] | undefined,
  t: FormTranslators,
  options?: IssueMapOptions,
): string[];
/**
 * Format a Conform `submission.error` map, keeping its field keys.
 *
 * @param errors - A `{ field: errors[] }` map; `null` / `undefined` entries become `[]`.
 * @param t - Translator used for codes, or several tried in order (see `formatError`).
 * @param options - Issue mapping options (`prefix`).
 * @returns The same keys, each with its formatted messages (empty ones removed).
 * @example
 * ```ts
 * const messages = formatConformErrors(submission.error ?? {}, intl.t);
 * ```
 */
export function formatConformErrors<
  TErrors extends Record<string, readonly unknown[] | null | undefined>,
>(
  errors: TErrors,
  t: FormTranslators,
  options?: IssueMapOptions,
): { [TKey in keyof TErrors]: string[] };
export function formatConformErrors(
  errors: readonly unknown[] | Record<string, readonly unknown[] | null | undefined> | undefined,
  t: FormTranslators,
  options?: IssueMapOptions,
): string[] | Record<string, string[]> {
  if (!errors) return [];
  if (Array.isArray(errors)) {
    return errors.map((error) => formatError(error, t, options)).filter(Boolean);
  }
  const out: Record<string, string[]> = {};
  if (isObj(errors)) {
    for (const key of Object.keys(errors)) {
      if (!isSafeKey(key)) continue;
      const value = errors[key];
      out[key] = Array.isArray(value)
        ? value.map((error) => formatError(error, t, options)).filter(Boolean)
        : [];
    }
  }
  return out;
}
