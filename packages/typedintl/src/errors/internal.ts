import { isFn, UNCHECKED_PARAMS } from "@typedintl/shared";

/**
 * Calls an untyped translate function and coerces any non-string result to `""`. Outside
 * production the params are marked unchecked: the error module checks an API's params itself and
 * reports what is missing (`onIssue`, `onMissing`), so `createIntl`'s param check stays quiet.
 */
export function invokeTranslate(
  translate: unknown,
  key: string,
  params?: Record<string, unknown>,
): string {
  if (!isFn(translate)) return "";
  let args = params;
  // Inline, so production builds fold it away (the guard of `createFormats`, core/intl.ts). No
  // params stay none: a message without arguments has nothing to check.
  if (
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production" &&
    params !== undefined
  ) {
    args = { ...params, [UNCHECKED_PARAMS]: true };
  }
  const result = translate(key, args);
  return typeof result === "string" ? result : "";
}

/**
 * A short random reference, e.g. `c_3f9a0c1d2e4b` for client-side support ids.
 *
 * @param prefix - Reference prefix.
 * @returns The prefix, `_`, and 12 random hex or base-36 characters.
 */
export function generateRef(prefix: string): string {
  // `randomUUID` exists only in secure contexts (not on plain-http pages) and not in older runtimes.
  const uuid: unknown = globalThis.crypto?.randomUUID?.();
  return `${prefix}_${
    typeof uuid === "string"
      ? uuid.replaceAll("-", "").slice(0, 12)
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  }`;
}
