/**
 * Catalogs whose keys were verified when the app was built. Membership is by identity, so it
 * cannot be forged by data: `JSON.parse` output, a spread or `structuredClone` copy of a trusted
 * catalog, or an object with a look-alike property are all new objects, never members. Internal:
 * only {@link trustedCatalog} is public.
 */
export const trustedCatalogs = new WeakSet<object>();

/**
 * Mark a catalog whose keys a build tool has already verified, so loading it stores it as it is,
 * without scanning every key for `__proto__`, `constructor` and `prototype` (an 8k-key locale took
 * ~0.5 ms to scan). The typedintl Vite plugin and Next.js loader wrap the catalog modules they
 * verify in this call; application code rarely needs it.
 *
 * Only pass objects built from source that the build checked. Never pass data from `fetch`,
 * `JSON.parse`, storage or user input: those must keep the runtime check, which drops unsafe keys.
 * A trusted catalog must not be mutated afterwards. Anything that is not an object is returned
 * unmarked.
 *
 * @param catalog - The verified catalog (a module's default export).
 * @returns `catalog` itself.
 * @example
 * ```ts
 * // What the plugin emits for a verified catalog module:
 * import { trustedCatalog } from "@typedintl/core";
 * export default trustedCatalog({ hello: "Hello" });
 * ```
 */
export function trustedCatalog<TCatalog>(catalog: TCatalog): TCatalog {
  if (typeof catalog === "object" && catalog !== null) trustedCatalogs.add(catalog);
  return catalog;
}
