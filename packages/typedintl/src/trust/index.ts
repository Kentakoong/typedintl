/**
 * `trustedCatalog` alone: what the Vite plugin and Next.js loader import into the catalog modules
 * they verified, so a catalog chunk does not import the `@typedintl/core` barrel.
 *
 * @module
 */
export { trustedCatalog } from "../core/trust.js";
