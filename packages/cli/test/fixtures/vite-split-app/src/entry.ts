import { splitNamespaces } from "@typedintl/core/split";
import { namespaceChunks, namespacePreloadLinks } from "@typedintl/core/split/chunks";

/** A `load` source with one index chunk per locale. */
export const source = splitNamespaces({
  en: () => import("./catalogs/en"),
  de: () => import("./catalogs/de"),
});

/** A page that `import()`s one namespace module itself: not a locale's index. */
export const page = (): Promise<unknown> => import("./page");

/** The stub in the client build; the client build's chunks in the server build that follows it. */
export { namespaceChunks, namespacePreloadLinks };
