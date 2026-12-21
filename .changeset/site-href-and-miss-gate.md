---
"@typedintl/core": minor
---

Add `localizeSiteHref(routes, href, locale, { basePath, ignoredPaths })` to `@typedintl/core/seo`: a stored link as the path the locale redirect (`resolveLocaleRoute`) would send it to, for the same base path, ignored paths and trailing-slash setting. The path is read as a URL reads it, so a space or non-ASCII character comes back percent-encoded, as the redirect's `Location` is; the `?query#hash` is kept as written. A page path with no locale gets the page's locale. A path that names a locale in its plain spelling is returned exactly as given; another case, an alias tag (`/iw` for `he`) or escapes get the redirect's plain spelling. Ignored paths, files, paths outside the base path and anything that is not a path of this site come back as given. `locale` is typed as a locale of the routes, and any other value at run time returns the href unchanged. It needs routes with `prefixMode: "always"` and does not sanitize: validate untrusted hrefs before rendering them.

Add `failOnMisses(afterEach, options?)` to `@typedintl/core/testing`: one call in a test set-up file makes a test fail when it reads a message before its namespace loaded, with the runner's `afterEach` passed in. Calls with the same `afterEach` and `strict` share one recorder, so a runner that does not isolate test files keeps one; its `stop()` takes the set-up away.
