---
"@typedintl/core": patch
---

Fix `localizeSiteHref` in `@typedintl/core/seo`. Its `locale` is now typed as a locale of the routes, and any other value at run time returns the href unchanged, so an unchecked route param can no longer put `/\host` in a path. It reads the first segment as the redirect does: an alias tag (`/iw` for `he`) names its locale, a leading space makes a page path, and an empty first segment after the base path is skipped. A path with a space or non-ASCII character comes back percent-encoded, as the redirect's `Location` is. `pathLocale` is unchanged. `failOnMisses` calls that pass the same `afterEach` share one recorder, so a runner that does not isolate test files keeps one.

Behaviour change: `localizeSiteHref` returns the href as given for a locale the routes do not have, where it used to write it into the path.
