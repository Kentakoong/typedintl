// Internal: the CLI and `extendConfig` combine configs with these; they are not public API.

/** Fields whose maps merge key by key when configs are combined. */
const MERGED_MAPS: ReadonlySet<string> = new Set(["rules", "errors"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * Combine a base config and the config that extends it, as `extends` does: the child's fields
 * replace the base's, except `rules` and `errors` (merged key by key), `overrides` (the base's
 * first, so the child's win) and `requiredLocales` (united). Neither input is changed.
 *
 * @param base - The config being extended.
 * @param child - The extending config.
 * @returns The combined config, without `extends`.
 */
export function mergeConfigs(
  base: Readonly<Record<string, unknown>>,
  child: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(child)) {
    if (value === undefined) continue;
    const before = merged[key];
    if (MERGED_MAPS.has(key) && isRecord(before) && isRecord(value)) {
      merged[key] = { ...before, ...value };
    } else if ((key === "overrides" || key === "requiredLocales") && isList(before)) {
      const joined = [...before, ...(isList(value) ? value : [])];
      merged[key] = key === "overrides" ? joined : [...new Set(joined)];
    } else merged[key] = value;
  }
  delete merged["extends"];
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
