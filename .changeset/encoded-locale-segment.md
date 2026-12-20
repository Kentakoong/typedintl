---
"@typedintl/core": patch
---

Locale routing reads a percent-encoded path as the URL it is. Escapes of unreserved characters are decoded before the locale segment, the base path, `ignoredPaths` and the file rule are matched (RFC 3986: `/%74h/x` is `/th/x`, `/%61pi/x` is `/api/x`), in `resolveLocaleRoute`, `detectLocale`, `createLocaleMiddleware`, the Hono and TanStack Start middleware, the Next proxy and the route helpers' `match`, `withoutLocale` and `withLocale`. An encoded `%2F` is never decoded into a separator, and only unreserved escapes are decoded, so no other character can lower-case into a locale (`/u%E2%84%AA/x`, with the Kelvin sign, names no locale). An explicit `pathname` option is read as a URL path, so `%2e%2e` never becomes a literal `..`.

Behaviour change: with `redirect`, a page whose locale segment (or base path) is spelled with escapes is redirected (`308`) to its plain spelling: `/%65n/%6fverview` → `/en/overview`, with `Cache-Control: private` so no shared cache keeps a redirect for a spelling it may key apart. The Next proxy decodes the rest of such a path too, as the server middleware does. In 0.5.0 it named no locale and was redirected to `/en/%65n/%6fverview`. An encoded path under `ignoredPaths` is now left alone, and a function `ignoredPaths` gets the decoded path.
