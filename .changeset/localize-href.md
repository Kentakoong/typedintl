---
"@typedintl/core": minor
---

`routes.localizeHref(href, locale, params?)` gives the href for a link: an outside link, one that starts with `http://`, `https://`, `mailto:` or `tel:`, is returned as it is, and any other href is localized as `withLocale.unsafe` does (`/courses` → `/th/courses`; `javascript:` and `//host` become paths). It is for link lists that mix the site's pages and other sites. Its output can be another site, so a redirect built from a visitor's input still goes through `withLocale` or `withLocale.unsafe`, which always return a path on this site.

Behaviour change: `localizeHref` is a new required member of the `LocalizedRouteHelpers` interface, so a hand-written object typed as it no longer compiles. Route helpers from `defineLocalizedRoutes` (and `createNextIntl`'s `routes`) have it; add it to a hand-written one.
