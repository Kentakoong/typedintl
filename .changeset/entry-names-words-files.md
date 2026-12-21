---
"@typedintl/cli": minor
"@typedintl/core": minor
---

A large app's startup code no longer holds the definition of every namespace its lazy pages read. In a client build of an app that lists at least 100 namespaces, the code that loads a page's words ahead of the page (a hoisted `import()`, a `loaderFunctions` call, a route's component) names the words files to fetch, and the namespaces themselves stay in the page's own chunk. The words still leave with the chunk request, and an `import()` in a `loaderFunctions` call still resolves once they loaded. Measured on an app with 12 locales and 461 namespaces: 13 definitions in the startup code where there were 407, and 5.5 KB gzip less to download before the first page.

A server build no longer hands a route the namespaces of its components, which only a browser waits for.

Behaviour change: in such an app the hoisted code of a client build is `preloadNamespaces([group("...")])` in place of a list of namespace handles, for the namespaces whose words are in files in every locale of the app. A namespace with a locale that stays code is preloaded by its handle as before, and so is every namespace in a smaller app, in development, under Vitest and in a server build. A namespace that two lazy pages share and the entry does not read is in a chunk the two share, where the startup chunk of descriptors held it before. The namespace runtime is about 220 B gzip larger in every app.
