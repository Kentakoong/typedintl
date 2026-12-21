import { createNamespaceSet } from "@typedintl/core/namespace";
// The server's entry: the app, and the preload links a cold server sends for a page's chunks.
import { namespacePreloadLinks } from "@typedintl/core/namespace/chunks";
import { i18n, imports } from "./app.mjs";

globalThis.bundledImports = imports;
globalThis.bundledLinks = namespacePreloadLinks;
/**
 * What a server sends with a page in `locale` that read only the bundled namespace.
 *
 * @param {"en" | "de" | "th"} locale - The page's locale.
 * @returns {unknown} The page's namespaces.
 */
globalThis.bundledState = (locale) => {
  const set = createNamespaceSet(i18n);
  set.record(locale, "none");
  return set.dehydrate();
};
