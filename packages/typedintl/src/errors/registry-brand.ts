/**
 * The mark `defineErrors` puts on a registry (not enumerable, so a registry's JSON, hash and
 * spread are unchanged). A loader's module is read for it, so an export that merely looks like a
 * registry is never taken for one. A registered symbol, so a second copy of the package agrees.
 */
export const REGISTRY_BRAND: unique symbol = Symbol.for("typedintl.registry");
