// `virtual:typedintl/catalogs` of the `typedintl()` Vite plugin, without generated types: its
// loaders keyed by any string. Reference it from a tsconfig (`"types": ["@typedintl/cli/vite/client"]`)
// or a `/// <reference types="@typedintl/cli/vite/client" />`. The plugin's `catalogs.types` option
// (or `typedintl gen catalog-types`) writes a declaration keyed by the config's locales, with the
// catalog's type: use that one instead, not both.
declare module "virtual:typedintl/catalogs" {
  import type { SplitCatalog } from "@typedintl/core/split";
  /** Each locale's namespace index, for `splitNamespaces(catalogs)`. */
  const catalogs: Readonly<Record<string, () => Promise<{ readonly default: SplitCatalog }>>>;
  export default catalogs;
}
