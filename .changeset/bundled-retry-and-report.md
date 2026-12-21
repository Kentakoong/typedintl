---
"@typedintl/core": patch
---

A bundled namespace's file that failed to load in a browser build recovers and is reported in two more cases.

- With a `fallbackLocale` that is not the main language, a failed file of the fallback locale is asked for again with the next load of any namespace, in whatever language. Before, only a load in the file's own language or the browser coming back online asked for it, so the keys the page's language lacks stayed in the main language until then.
- A file that fails before the app's first `hydrateNamespaces` call (or `setupNamespaceHydration`) is told to that call's `onLoadError` once it is there. Before, it was never reported. In development, an app that gives no `onLoadError` gets one console warning for the first such file.
