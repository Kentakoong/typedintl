import type { NamespaceChunks } from "../preload.js";

/**
 * The built chunks of the app's namespace modules, for `namespacePreloadLinks`
 * (`@typedintl/core/split`). This module holds none: the `typedintl()` Vite plugin
 * (`@typedintl/cli/vite`) replaces it, in the server build, with the chunks of the client build.
 * In the browser, in development and without the plugin it stays empty, and no hint is rendered.
 */
const namespaceChunks: NamespaceChunks = { base: "/", files: [], locales: {} };

export default namespaceChunks;
