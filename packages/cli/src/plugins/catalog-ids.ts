/** The module that exports the per-locale index loaders. */
export const CATALOGS_SPECIFIER = "virtual:typedintl/catalogs";

/** The resolved id of {@link CATALOGS_SPECIFIER}. */
export const CATALOGS_ID = `\0${CATALOGS_SPECIFIER}`;

/**
 * Resolved ids of the locale indexes start with this; the rest is the locale. The last segment
 * names the chunk (`typedintl-catalogs-en-<hash>.js`).
 */
export const LOCALE_ID_PREFIX = `${CATALOGS_ID}/typedintl-catalogs-`;

const LOCALE_ID_RE = /^\0?virtual:typedintl\/catalogs\/typedintl-catalogs-([^/]+)$/u;

/**
 * The locale of a module id of `virtual:typedintl/catalogs/<locale>`, the index the `typedintl()`
 * Vite plugin generates for that locale, as bundler hooks see it (`manualChunks`, chunk groups):
 * for an app that groups chunks and must keep each locale's index on its own. Stable across
 * versions; the id itself is not a public contract.
 *
 * @param id - A module id.
 * @returns The locale, or `undefined` for any other module.
 * @example
 * ```ts
 * manualChunks: (id) => (catalogIndexLocale(id) === undefined ? group(id) : undefined),
 * ```
 */
export function catalogIndexLocale(id: string): string | undefined {
  return LOCALE_ID_RE.exec(id)?.[1];
}

/**
 * Whether a module id is one of the locale indexes the `typedintl()` Vite plugin generates
 * (`virtual:typedintl/catalogs/<locale>`). See {@link catalogIndexLocale}.
 *
 * @param id - A module id.
 * @returns Whether it is a locale index.
 */
export const isCatalogIndexId = (id: string): boolean => catalogIndexLocale(id) !== undefined;
