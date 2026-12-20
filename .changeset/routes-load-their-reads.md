---
"@typedintl/core": minor
"@typedintl/cli": minor
---

A route's code outside components now finds its words loaded, with no preload to write. The Vite plugin follows the imports of a TanStack Router or Start route's `head`, `loader` and `beforeLoad`, and of a React Router route module's loaders, actions and `meta` (not their components, which `useTranslations` already waits for), and loads the namespaces they reach before that code runs: through the route's `beforeLoad` on TanStack, in the route's locale (its `$locale` param, the router context's `locale`, or the request's), recorded on the request's namespace set so the page sends them; through each loader and action on React Router; and, under Vitest, as each route module is imported, so a test can call `head()` or `meta()` directly. Before, those reads rendered their keys until something else loaded the words.

Minor because it adds public exports: `routeReads`, `withReads` and `readsLoaded` from `@typedintl/core/namespace`, the runtime the plugin's code calls (not meant to be written by hand). Nothing changes for an app that already preloads: those calls keep working, and loading twice costs nothing.
