import type { DehydratedNamespaces } from "../hydrate.js";
import type { NamespaceChunks, NamespacePreloadLink, NamespacePreloadOptions } from "../preload.js";

/**
 * The built chunks of the app's namespace modules. This module holds none: the `typedintl()` Vite
 * plugin (`@typedintl/cli/vite`) replaces it, in the server build, with the chunks of the client
 * build. In the browser, in development and without the plugin it stays empty.
 */
export const namespaceChunks: NamespaceChunks = { base: "/", files: [], locales: {} };

/**
 * The `<link rel="modulepreload">` hints for the namespace chunks a page loads, for the server to
 * render in its `<head>`: the browser then requests them with the page, instead of after the
 * entry script ran and asked for them. Pass the request's namespace set once its routes preloaded,
 * or its `dehydrate()` output: the hints name exactly the chunks of those locales and namespaces,
 * with the chunks they import.
 *
 * It needs the `typedintl()` Vite plugin (`@typedintl/cli/vite`), which gives the server build the
 * chunks of the client build. This module is what everything else gets (the browser bundle,
 * development, a build without the plugin): it returns `[]`, and costs a browser bundle nothing
 * more. `namespacePreloadLinks(chunks, namespaces)` from `@typedintl/core/namespace` is the same
 * with a chunk map of your own.
 *
 * @param _namespaces - The request's `createNamespaceSet(i18n)`, or its `dehydrate()` output.
 * @param _options - Code chunks the page preloads (a route's), whose namespaces to hint as well.
 * @returns One link per chunk, without duplicates.
 * @example
 * ```ts
 * // TanStack Start: render these after the page, where React hoists them into the streamed
 * // <head>; `routeChunks(router)` is from `@typedintl/core/providers/tanstack-start`.
 * namespacePreloadLinks(set, { code: routeChunks(router), locale });
 * ```
 */
export function namespacePreloadLinks(
  _namespaces: DehydratedNamespaces | { dehydrate(this: void): DehydratedNamespaces },
  _options?: NamespacePreloadOptions,
): NamespacePreloadLink[] {
  return [];
}
