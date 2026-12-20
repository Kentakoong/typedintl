---
"@typedintl/core": minor
---

The locale cookie helpers work in the browser. `serializeLocaleCookie` and `clearLocaleCookie` are exported from `@typedintl/core` (no `node:` import), and `@typedintl/core/server` re-exports the same functions. In the browser, `document.cookie = serializeLocaleCookie(picked, options)` stores a language the user picks. The new `localeCookie(locale | null, options)` gives the cookie as a name, a value and attributes, for APIs that set cookies by name: Next.js `cookies().set()`, Hono's or Start's `setCookie`, an app's own cookie collector. `null` deletes the cookie. Its `value` is the locale as given, not encoded (the cookie API encodes it). `secure` is off unless set, in the browser too: pass `secure: true` on an https site.

`persist: { initial: false }` stores only later locale changes, not the locale `ready()` starts in, so a visitor who never picks a language keeps following the browser's. Behaviour change: `ready()` no longer stores the still-active default locale while the first locale loads. It stores only the locale it ends up in. The last language the user picks while that first load runs (any configured locale, the one active before included) is stored once that load settles, also when it fails, if it is then the active locale (it was lost before). A locale outside `locales`, or a pick whose own load failed, is not stored.
