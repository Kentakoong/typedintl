---
"@typedintl/cli": patch
---

The preload links now name the words of the app's entry chunk on a server's first request. Words that the entry chunk itself renders, such as the root route's, were left out of the chunk map, so `namespacePreloadLinks` never hinted them from a route's `head()`, and the links rendered after the page missed them on the first request of each server process. A real app loaded 48 KB of words late on every page. The entry's chunk now lists its own namespaces. A namespace that a route definition in the entry reads for its page (its `head()` or loader) is listed for the page's chunk instead, so a page never hints another page's words. That page's chunk now lists it even when the bundler put the namespace's module in the entry, as it does for TanStack Start's split route files; before, such a page's words were hinted only once a loader had preloaded them.
