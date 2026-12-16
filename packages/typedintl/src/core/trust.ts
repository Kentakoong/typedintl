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
 * ~0.5 ms to scan). The typedintl Vite plugin and Next.js loader mark the catalog modules they
 * verify (importing this from `@typedintl/core/trust`); application code rarely needs it.
 *
 * Only pass objects built from source that the build checked. Never pass data from `fetch`,
 * `JSON.parse`, storage or user input: those must keep the runtime check, which drops unsafe keys.
 * The mark is permanent and follows the object, not its contents, so a trusted catalog must never
 * be mutated afterwards: in production a key added later is stored unchecked, and lookups already
 * memoized for the stored catalog keep their old answers. In development (`process.env.NODE_ENV`
 * is not `"production"`), loading still scans a trusted catalog and throws if it holds an unsafe
 * key. A trusted catalog loaded into a slot that already holds data is merged and sanitized like
 * any other. Anything that is not an object is returned unmarked.
 *
 * @param catalog - The verified catalog (a module's default export or exported object).
 * @returns `catalog` itself.
 * @example
 * ```ts
 * // What the plugin emits for a verified catalog module:
 * import { trustedCatalog } from "@typedintl/core/trust";
 * const catalog = { hello: "Hello" };
 * export default catalog;
 * trustedCatalog(catalog);
 * ```
 */
export function trustedCatalog<TCatalog>(catalog: TCatalog): TCatalog {
  if (typeof catalog === "object" && catalog !== null) trustedCatalogs.add(catalog);
  return catalog;
}
