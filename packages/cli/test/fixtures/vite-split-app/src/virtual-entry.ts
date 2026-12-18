import { splitNamespaces } from "@typedintl/core/split";
import { namespaceChunks, namespacePreloadLinks } from "@typedintl/core/split/chunks";
import catalogs from "virtual:typedintl/catalogs";

/** A `load` source of the plugin's generated per-locale indexes: no index file per locale. */
export const source = splitNamespaces(catalogs);

export { catalogs, namespaceChunks, namespacePreloadLinks };
