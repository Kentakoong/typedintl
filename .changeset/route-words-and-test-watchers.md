---
"@typedintl/core": minor
---

Route words, and tests that listen to the app's own instance:

- A TanStack route whose path leaves out an optional locale param (`{-$locale}`, `{-$lang}`) loads its reads in the default locale. It used to load them in the active locale, which on a client navigation is still the locale of the page before it, so a link from `/th/billing` to `/billing` loaded Thai words for a page that renders in the default locale. A locale param that is there, the router context's `locale` and the request's locale still come first.
- In the browser, a TanStack route's `loader` also waits for the words its components use, and a route without a `loader` gets one. `beforeLoad` started them already; now the page renders once they are here, as the router waits for the component's code. A route with `ssr: false`, a client navigation and an app without a server no longer show a fallback while words load, and a loader that only preloaded the page's namespaces can go. Nothing changes on a server.
- New `relayMisses` from `@typedintl/core` and `watchMisses(listener)` from `@typedintl/core/testing`. An app builds its instance with `onMissing: relayMisses` outside production, and a test set-up hears its misses with `watchMisses(recorder.onMissing)`, also when the instance was built first. One watcher is in place at a time, and the function `watchMisses` returns puts the earlier one back.
- New `createEchoI18n(i18n, { namespaces, onMissing })` from `@typedintl/core/testing`: the app's `i18n` again (same locales, fallback, syntax and time zone) with every message read as its key, the given namespaces loaded in every locale. Bind hooks to it with `createReactI18n`.
