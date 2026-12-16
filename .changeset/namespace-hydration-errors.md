---
"@typedintl/core": patch
---

`setupNamespaceHydration` takes `onLoadError(error, { locale, namespaces })`: a namespace that fails to load in the browser is reported and the page hydrates with what loaded, instead of one failed load stopping TanStack Start's hydration. A namespace that failed loads again when a component renders it. By default the error goes to the browser's `reportError` (which monitoring tools catch), else `console.error`, wrapped in an error that names the locale and namespaces. `hydrateNamespaces(i18n, state, { onLoadError })` takes the same option.

Breaking: a failed namespace load no longer rejects the router's `hydrate`. Migration: to stop hydrating as before, pass `onLoadError: (error) => { throw error; }`.
