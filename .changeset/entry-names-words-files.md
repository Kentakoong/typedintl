---
"@typedintl/cli": minor
"@typedintl/core": minor
---

A large app downloads less before its first page.

In a client build of an app that can import at least 100 namespaces, the code that loads a page's words ahead of the page (a hoisted `import()`, a `loaderFunctions` call, a route's component) names a group of words files to fetch, and the namespaces themselves stay in the page's own chunk. The startup code no longer holds the definition of every namespace its lazy pages read. The file names are in a chunk of their own, which the browser fetches when it is idle, or with the first page that needs it. The words still leave with the chunk request, and an `import()` in a `loaderFunctions` call still resolves once they loaded. The count is of the namespaces the app's own config lists and those of the workspace packages its `package.json` depends on, directly or through one another. A smaller app builds as before.

A namespace marked `{ bundled: true }` no longer puts every language in the browser's startup code. A browser build of the Vite plugin holds its main language, and each other language is a chunk the app loads for the locale it is in: at startup, and before a locale switch happens. A server build, a Worker, a dev server, Vitest, Node and a Next.js build hold every language as before. A server page hints those chunks in its locale: `namespacePreloadLinks` renders a `modulepreload` link for each (in `locale`, else the locales the page rendered in and the one `setupNamespaceHydration`'s `locale` function or `runWithLocale` gives), so the browser fetches them with the entry and not after it.

A server build no longer hands a route the namespaces of its components, which only a browser waits for.

Behaviour change: in a browser build of the Vite plugin, `bundledWords(namespace)` answers synchronously with the main language's words and with the words of each locale the app has been in. Any other locale's entry is the main language's words until that locale has loaded, so read `bundledWords(namespace)[locale]` when you render, not once at the top of a module. A translator reads a bundled namespace without suspending, as before. `setLocale` waits for the new locale's bundled words, and until it commits the active locale's words stay readable, so an error page shown during a switch renders with no request. A locale whose bundled words cannot load (offline, with its chunk not cached) shows the main language's: reading them never waits and never misses.

Behaviour change: in an app that can import at least 100 namespaces, the hoisted code of a client build is `preloadNamespaces([group("...")])` in place of a list of namespace handles, for the namespaces whose words are in files in every locale of the app. A namespace with a locale that stays code is preloaded by its handle as before, and so is every namespace in a smaller app, in development, under Vitest and in a server build. A namespace that two lazy pages share and the entry does not read is in a chunk the two share, where the startup chunk of descriptors held it before.
