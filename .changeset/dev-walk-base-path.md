---
"@typedintl/cli": patch
---

Under `vite dev`, an app served under a base path (Vite's `base`, such as `/app/`) got no namespace preload on any lazy route: the plugin looked up the served imports (`/app/src/...`) in Vite's module graph with the base still on them and found nothing. Routes rendered only in the browser then loaded their words during render. The base is now taken off first, so dev preloads match the build's. A lazy import of a virtual module (`import("virtual:...")`) no longer fails the importing file's transform in dev either: the walk skips modules that are not files. Builds were not affected.
