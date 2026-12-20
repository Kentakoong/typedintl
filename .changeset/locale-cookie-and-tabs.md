---
"@typedintl/core": minor
---

The locale cookie and the other tabs:

- New `clearLocaleCookie(options)` and `serializeLocaleCookie(locale, options)` from `@typedintl/core/server` build the `Set-Cookie` value that deletes or writes the locale cookie, with its name, `domain`, `path`, `secure`, `sameSite` and `maxAge`, for a response the presets do not write (sign-out, a server function that switches the locale).
- `persist` (cookie storage) takes `domain`, `path`, `secure` and `sameSite`, so the browser writes the same cookie as the server.
- `persist: { sync: true }` applies a locale change made in one tab to the site's other tabs that called `ready()`, over a `BroadcastChannel`. Off by default.
