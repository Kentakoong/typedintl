---
"@typedintl/core": minor
---

Add `localizeSiteHref(routes, href, locale, { ignoredPaths })` to `@typedintl/core/seo`: a stored link as the address the locale redirect would send it to. A page path with no locale gets the page's locale (keeping `?query#hash`), a path that names a locale keeps it, and ignored paths, files and anything that is not a path of this site come back as given. It answers as `resolveLocaleRoute` does for the same paths. Add `failOnMisses(afterEach, options?)` to `@typedintl/core/testing`: one call in a test set-up file makes a test fail when it reads a message before its namespace loaded, with the runner's `afterEach` passed in.
