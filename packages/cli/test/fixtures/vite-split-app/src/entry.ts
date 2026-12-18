import { splitNamespaces } from "@typedintl/core/split";
import namespaceChunks from "@typedintl/core/split/chunks";

/** A `load` source with one index chunk per locale. */
export const source = splitNamespaces({
  en: () => import("./catalogs/en"),
  de: () => import("./catalogs/de"),
});

/** Empty in the client build; the client build's chunks in the server build that follows it. */
export { namespaceChunks };
