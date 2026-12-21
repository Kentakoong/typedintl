---
"@typedintl/core": minor
---

Add `localizeSiteHref(routes, href, locale, { basePath, ignoredPaths })` to `@typedintl/core/seo`: a stored link as the address the locale redirect would send it to, answering as `resolveLocaleRoute` does for the same base path, ignored paths and trailing-slash setting. A page path with no locale gets the page's locale (keeping `?query#hash`), a path that names a locale in its plain spelling is returned exactly as given, and ignored paths, files, paths outside the base path and anything that is not a path of this site come back as given. It needs routes with `prefixMode: "always"` and does not sanitize: validate untrusted hrefs before rendering them. Add `failOnMisses(afterEach, options?)` to `@typedintl/core/testing`: one call in a test set-up file makes a test fail when it reads a message before its namespace loaded, with the runner's `afterEach` passed in; its `stop()` takes the set-up away.
