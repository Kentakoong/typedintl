import { isFn } from "@typedintl/shared";

/** True outside production builds. Bundlers statically replace `process.env.NODE_ENV`. */
export const isDevelopment = (): boolean =>
  typeof process !== "undefined" && process.env.NODE_ENV !== "production";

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
  const cryptoApi: unknown = Reflect.get(globalThis, "crypto");
  const randomUUID: unknown =
    typeof cryptoApi === "object" && cryptoApi !== null
      ? Reflect.get(cryptoApi, "randomUUID")
      : undefined;
  if (isFn(randomUUID)) {
    const uuid = randomUUID.call(cryptoApi);
    if (typeof uuid === "string") return `${prefix}_${uuid.replaceAll("-", "").slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
