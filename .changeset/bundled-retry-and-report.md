---
"@typedintl/core": patch
---

A bundled namespace's file that failed to load in a browser build recovers and is reported in two more cases.

- With a `fallbackLocale` that is not the main language, a failed file of the fallback locale is asked for again as the app loads other namespaces, in whatever language. Before, only a load in the file's own language or the browser coming back online asked for it, so the keys the page's language lacks stayed in the main language until then. A load in another language asks at most once a second, and the wait doubles up to a minute while the file keeps failing.
- A file that fails before the app's first `hydrateNamespaces` call (or `setupNamespaceHydration`) and has not loaded since is told to that call's `onLoadError`, with the page's next load. Before, it was never reported. A throw from `onLoadError` about such a file is ignored, since the failure is not that load's: it never fails the load of another file, and the other files that wait are told with the load after. Only a throw about the file being loaded fails its load.
  

The README says when a failed file is asked for again: at each load in the file's own language without a limit, and at loads in other languages at most once a second.
