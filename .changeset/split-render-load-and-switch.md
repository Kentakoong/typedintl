---
"@typedintl/core": patch
---

`splitNamespaces` options:

- `onRenderLoad(locale, namespace)` is called once per namespace that `useTranslations(namespace)` has to load during render, because no route preloaded it, on the server and in the browser. It replaces the development warning. Throw from it to fail that render, so development and tests catch a route that does not preload what it renders.
- `localeSwitch` decides what `setLocale` loads in the new locale before it switches. The default `"mounted"` loads the namespaces that mounted `useTranslations` calls read. While an unscoped `useTranslations()` is mounted, or when no React binding reports what is mounted, it loads every loaded namespace. `"loaded"` loads every namespace loaded in the current locale. 0.2.0 always did that, which in a large app is hundreds of chunks after a long session.

**Breaking:** by default a locale switch no longer loads namespaces that are loaded but not read by a mounted `useTranslations`. A page the switch navigates to preloads its own with its route, and a component that reads one through `intl.t` reports `not-loaded` and loads it.

**Migration:** apps that read namespaces through `intl.t` without mounting a `useTranslations` of them pass `splitNamespaces(modules, { localeSwitch: "loaded" })`.
