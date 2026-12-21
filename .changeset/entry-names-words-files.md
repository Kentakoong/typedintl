---
"@typedintl/cli": minor
"@typedintl/core": minor
---

A large app downloads less before its first page.

In a client build of an app that can import at least 100 namespaces, the code that loads a page's words ahead of the page (a hoisted `import()`, a `loaderFunctions` call, a route's component) names a group of words files to fetch, and the namespaces themselves stay in the page's own chunk. The startup code no longer holds the definition of every namespace its lazy pages read. The file names are in a chunk of their own, which the browser fetches when it is idle, or with the first page that needs it. The words still leave with the chunk request, and an `import()` in a `loaderFunctions` call still resolves once they loaded. The count is of the namespaces the app's own config lists and those of the workspace packages its `package.json` depends on, directly or through one another. A smaller app builds as before.

A namespace marked `{ bundled: true }` no longer puts every language in the browser's startup code. A browser build of the Vite plugin holds its main language, and each other language is a file of its own. A server-rendered page carries the words of its own language in its HTML: `NamespaceSet.dehydrate()` adds them to the page's state (for the page's locale and its parent languages, `de` for `de-CH`, compiled ICU messages included), and `hydrateNamespaces` hands them to the app, so the page hydrates with no request for them and no wait. A server build, a Worker, a dev server, Vitest, Node and a Next.js build hold every language as before.

A server build no longer hands a route the namespaces of its components, which only a browser waits for.

Behaviour change: in a browser build of the Vite plugin, a bundled namespace is read in three ways, depending on what the page has.

- The page locale's words come with the HTML. A page rendered by a server that sends `NamespaceSet.dehydrate()` (or `setupNamespaceHydration`) has them when it hydrates, for `useTranslations`, `t.scope` and `bundledWords` alike. A locale's list in `DehydratedNamespaces` now names those namespaces too, and may end with an object that holds their words, so code that reads the lists must skip what is not a string.
- Where the page carried no words for the locale, reading waits like any other namespace. A client-only app that starts in another language, a link to another language's page, and a bundled namespace no page carried: `useTranslations(namespace)` suspends until the language's file has loaded, and `setLocale` waits before it switches for the ones on screen, as it does for any namespace a component reads. The main language never renders first. A bundled namespace that nothing shows (an error page's, a `missing` callback's) starts loading in each language the app loads a namespace in: as a page hydrates, and as a switch loads what is on screen. The switch does not wait for it, so an error a moment after the switch renders in the new language.
- The main language is the offline fallback. It shows only after the file of the locale's words could not be fetched, and then at once: no render waits for that file again, and `hydrateNamespaces` resolves (it does not reject, with or without `onLoadError`, which is not called for it). The file is asked for again when the browser is back online, and its words replace the main language then.

`bundledWords(namespace)[locale]` is plain data and cannot wait. A locale whose words have not loaded reads as the main language's, so read the entry when you render, not once at the top of a module, and where the words must be there at once, load them first (`await intl.loadNamespace(namespace)`): a switch starts their load and does not wait for it. A translator read without a component (`t.scope(namespace)`) is the same: it reads what has loaded.

With `precompile: "client"` a server has no compiled messages to send, so the browser requests the file of the page's language as it starts. `namespacePreloadLinks` renders a `modulepreload` link for it then (and for a regional locale's parent, `de` for `de-CH`), in the page's `locale`, else the one `setupNamespaceHydration`'s `locale` function or `runWithLocale` gives.

Behaviour change: in an app that can import at least 100 namespaces, the hoisted code of a client build is `preloadNamespaces([group("...")])` in place of a list of namespace handles, for the namespaces whose words are in files in every locale of the app. A namespace with a locale that stays code is preloaded by its handle as before, and so is every namespace in a smaller app, in development, under Vitest and in a server build. A namespace that two lazy pages share and the entry does not read is in a chunk the two share, where the startup chunk of descriptors held it before.
