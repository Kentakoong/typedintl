// Internal: the CLI and `extendConfig` combine configs with these; they are not public API.

/** Fields whose maps merge key by key when configs are combined. */
const MERGED_MAPS: ReadonlySet<string> = new Set(["rules", "errors"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** Keys a merge drops: `extends`, and those that reach the prototype (a JSON `__proto__` would act as config). */
const DROPPED_KEY = /^(?:__proto__|constructor|prototype|extends)$/u;

/**
 * Combine a base config and the config that extends it, as `extends` does: the child's fields
 * replace the base's, except `rules` and `errors` (merged key by key), `overrides` (the base's
 * first, so the child's win) and `requiredLocales` (united). Keys named `__proto__`, `constructor`
 * or `prototype` are dropped. Neither input is changed.
 *
 * @param base - The config being extended.
 * @param child - The extending config.
 * @returns The combined config, without `extends`.
 */
export function mergeConfigs(
  base: Readonly<Record<string, unknown>>,
  child: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const [key, value] of [...Object.entries(base), ...Object.entries(child)]) {
    if (value === undefined || DROPPED_KEY.test(key)) continue;
    const before = merged[key];
    if (MERGED_MAPS.has(key) && isRecord(before) && isRecord(value)) {
      merged[key] = { ...before, ...value };
    } else if ((key === "overrides" || key === "requiredLocales") && isList(before)) {
      const joined = [...before, ...(isList(value) ? value : [])];
      merged[key] = key === "overrides" ? joined : [...new Set(joined)];
    } else merged[key] = value;
  }
  return merged;
}

/**
 * The `requiredLocales` of a config that its `locales` drop.
 *
 * @param config - A combined config.
 * @returns The missing locales, in the order they are required.
 */
export function missingRequiredLocales(config: {
  readonly locales?: readonly string[] | undefined;
  readonly requiredLocales?: readonly string[] | undefined;
}): string[] {
  const { locales = [], requiredLocales = [] } = config;
  // Locale tags are case-insensitive (`pt-br` is `pt-BR`).
  const have = new Set(locales.map((locale) => locale.toLowerCase()));
  return requiredLocales.filter((locale) => !have.has(locale.toLowerCase()));
}
