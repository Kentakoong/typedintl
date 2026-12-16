---
"@typedintl/core": minor
---

Localized routes and the server presets: encoded pathnames, indexed resolution and one cookie policy.

- Non-ASCII localized pathnames work end to end. `match`, `withoutLocale` and the Next.js proxy compare pathnames decoded (a malformed escape is kept as written), so `/th/%E0%B9%80…` and `/de/%C3%BCber-uns` resolve like their raw forms instead of rewriting to a route that does not exist. `withLocale` now returns percent-encoded paths (`/th/%E0%B9%80…`), the form browsers send and the one a `Location` header, a sitemap or `hreflang` needs.

  Breaking: `withLocale` output for non-ASCII paths changes from raw to percent-encoded. Migration: compare or store localized paths in their encoded form, or `decodeURI` them for display.

- Route resolution is indexed when the routes are defined: a path costs a few map lookups at any table size. At 300 routes in 12 locales a proxied dynamic path takes about 4 µs instead of 138 µs, an unknown one 4 µs instead of up to 580 µs, and `getSeoMetadata` 14 µs instead of 2.1 ms.
- A request path that looks like a template (`/:x`, `/en/[x]`, `/foo/:id/bar`) no longer throws "Missing route param" from the proxy, `getSeoMetadata` or `getPathname` (a 500 instead of a 404). A path that matches no route is used as written; it is a template only when `params` are passed, and only then does a missing param throw.
- `match().pathname` and `withoutLocale()` are never protocol-relative (`/en//evil.com` gives `/evil.com`), and a `[param]` no longer matches an empty segment.
- The client `useRouter()` returns the same object between renders while the router, locale and provider stay the same.
- Server `getMessages()` computes each result once per catalog, locale and namespace set (in any order) and shares it between requests.
- The server instance's `IntlProvider` throws like the module-level one instead of silently dropping `messages` and `locale`.

Breaking: the server instance's `IntlProvider` throws when rendered in a Server Component. Migration: render `IntlProvider` from a `"use client"` module.

- One cookie and `Vary` policy for the presets: the cookie is written only when its value changes, and a locale named by the path adds neither `Vary` nor (in `createLocaleMiddleware` and the Hono middleware) a cookie. `createLocaleMiddleware` validates `headerName` and its cookie options when it is created, and returns `101` and error responses untouched instead of throwing while rebuilding them. The Hono `queryParam` docs explain when to set it to `false`.

  Breaking: a locale taken from the path no longer writes the cookie or adds `Vary`, and an unchanged cookie is not written again. Migration: if you relied on the path setting the cookie, set it yourself with the `Set-Cookie` helpers.
