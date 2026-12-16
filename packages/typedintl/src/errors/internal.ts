import { isFn } from "@typedintl/shared";

/** Calls an untyped translate function and coerces any non-string result to `""`. */
export function invokeTranslate(
  translate: unknown,
  key: string,
  params?: Record<string, unknown>,
): string {
  if (!isFn(translate)) return "";
  const result = translate(key, params);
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
