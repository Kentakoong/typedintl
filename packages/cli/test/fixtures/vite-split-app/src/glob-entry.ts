import { splitNamespaces } from "@typedintl/core/split";
import { namespaceChunks, namespacePreloadLinks } from "@typedintl/core/split/chunks";

/** The common shape: one lazy glob of every locale's namespace modules, in the entry. */
export const source = splitNamespaces(import.meta.glob("./locales/**/*.ts"), {
  pattern: "locales/{namespace}/{locale}.ts",
});

export { namespaceChunks, namespacePreloadLinks };
