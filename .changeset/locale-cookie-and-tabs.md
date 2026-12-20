---
"@typedintl/core": minor
---

The locale cookie and the other tabs:

- New `serializeLocaleCookie(locale, options)` from `@typedintl/core` builds the `Set-Cookie` value that writes the locale cookie, with its name, `domain`, `path`, `secure`, `sameSite` and `maxAge`, for a response the presets do not write (a server function that switches the locale). `serializeLocaleCookie(null, options)` deletes it (sign-out).
- `persist` (cookie storage) takes `domain`, `path`, `secure` and `sameSite`, so the browser writes the same cookie as the server. `defineI18n` checks them as the server does: `sameSite: "None"` without `secure: true`, or a name, path or domain not valid in a cookie, throws a `TypeError`.
- New subpath `@typedintl/core/tabs` with `syncTabs(i18n, options?)`: a locale the user picks in one tab applies to the site's other tabs, over a `BroadcastChannel`. It announces only the user's changes (none before the page's first click or key press, so the locale `ready()` picks or the page is hydrated in never switches another tab), never re-announces a locale it followed, and returns `{ announce, close }`. With `announce: "manual"` only `announce(locale)` tells the other tabs, for an app that announces a locale once it has saved it to an account. `follow(locale)` replaces the switch to an announced locale (load the account again, open the page's URL in that locale): it runs one at a time, and of the announcements that arrive meanwhile only the newest is followed. A second handle in the same tab does not follow the first (also one from another bundled copy of the library), a `follow` that switches the locale after it resolved is not announced back, and `announce()` after `close()` does nothing. `defineI18n` does not include it.
