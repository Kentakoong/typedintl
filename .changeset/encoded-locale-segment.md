---
"@typedintl/core": patch
---

Locale routing reads a percent-encoded path as the URL it is. Escapes of unreserved characters are decoded before the locale segment, the base path, `ignoredPaths` and the file rule are matched (RFC 3986: `/%74h/x` is `/th/x`, `/%61pi/x` is `/api/x`), in `resolveLocaleRoute`, `detectLocale`, `createLocaleMiddleware`, the Hono and TanStack Start middleware, the Next proxy and the route helpers' `match`, `withoutLocale` and `withLocale`. An encoded `%2F` is never decoded into a separator.

Behaviour change: with `redirect`, a page whose locale segment (or base path) is spelled with escapes is redirected (`308`) to its plain spelling: `/%65n/%6fverview` → `/en/overview`. In 0.5.0 it named no locale and was redirected to `/en/%65n/%6fverview`. An encoded path under `ignoredPaths` is now left alone, and a function `ignoredPaths` gets the decoded path.
