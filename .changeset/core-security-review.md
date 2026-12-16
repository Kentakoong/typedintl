---
"@typedintl/core": minor
---

Hardening from the pre-release security review:

- Next.js (server): the instance's `setRequestLocale()` throws a `RangeError` for a locale the config does not list, so request input never reaches the request scope. The standalone `Link` adds no locale prefix when the request locale is not a plain path segment (letters and digits in `-` or `_` separated subtags), so a locale such as `/evil.example` can no longer produce a protocol-relative `//evil.example/about`.
- `withLocale` (and `build`) percent-encode the `?query#hash` suffix as they do the path: control characters are stripped, and quotes, `<`, `>`, `` ` ``, `{`, `}`, spaces and non-ASCII are encoded (`&`, `=` and existing `%XX` stay). A `?`/`#`-only input gets the same treatment.
- Error contract: a server problem whose code (or a field's code) has `visibility: "internal"` is sent as `internal.unexpected` and reported to `onInternal`, so neither the code nor its developer title reaches the wire. In-process decoding of such a `ProblemError` gives `internal.unexpected` too.
- The registry JSON Schema's `$id` (and `REGISTRY_SCHEMA_URL`) is `https://unpkg.com/@typedintl/core/schema/errors-registry-1.json`, served from the published package.
- New README "Security" section, and `setLocale` docs: params are inserted verbatim, a shared instance must not switch locales per request, and namespaces passed to a custom `load` must not come from request input.

Breaking: `setRequestLocale()` on the server now throws for an unsupported locale, and internal-visibility codes are no longer sent as themselves. Migration: check `params.locale` before calling `setRequestLocale()` (call `notFound()` for others), and give codes a client should see `visibility: "public"`.
