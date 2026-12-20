---
"@typedintl/core": patch
"@typedintl/cli": patch
---

A route's code outside components now finds its words loaded, with no preload to write. The Vite plugin follows the imports of a TanStack Router or Start route's `beforeLoad`, `loader`, `head`, `scripts` and `headers`, and of a React Router route module's loaders, actions and `meta` (not their components, which `useTranslations` already waits for), and loads the namespaces they reach before that code runs. On TanStack, `beforeLoad` starts them all and each option waits for its own, in the route's locale (its `$locale` or `$lang` param, else the router context's `locale`, else the request's), recorded on the request's namespace set so the page sends them. On React Router, each loader and action waits for them, and in the browser they also start as the module evaluates. Under Vitest, they load as each route module is imported, so a test can call `head()` or `meta()` directly. `TYPEDINTL_DEBUG_ROUTES=1` logs each route's reads. Before, those reads rendered their keys until something else loaded the words.

Nothing changes for an app that already preloads: those calls keep working, and loading twice costs nothing. The runtime the plugin's code calls (`routeReads`, `withReads`, `readsLoaded` from `@typedintl/core/namespace`) is internal, not for hand-written code.
