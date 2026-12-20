---
"@typedintl/core": minor
---

Locale routing for apps whose page URLs start with the locale, so an app no longer writes its own. New options on `createLocaleMiddleware` (`@typedintl/core/server`), `i18nMiddleware` (`@typedintl/core/server/hono`) and `localeMiddleware` (`@typedintl/core/providers/tanstack-start`):

- `basePath`: the path the app is served under (`/admin`). The locale is the first segment after it. `detectLocale` and `detectLocaleDetails` take it too, so an app no longer passes a made-up `pathname`.
- `redirect`: a `GET` or `HEAD` page request whose path does not name its locale exactly is answered with a redirect to the URL that does (`/admin/courses` to `/admin/th/courses`, `/TH/courses` to `/th/courses`), keeping the query. `Location` is a path on the request's origin, so a proxy that ends TLS cannot turn it into an `http:` URL. A redirect that depends on the cookie, `Accept-Language` or the preferred locale is a `307` with `Cache-Control: no-store` and `Vary`; one that only fixes the case of the locale segment is a `308`. TanStack Start never redirects a server function call or a server route (by Start's `handlerType`, and the server function header).
- `ignoredPaths`: prefixes, matched ignoring case against the path without the base path and the locale segment (`"/api"` covers `/api/users` and `/th/API/users`, not `/apis`), never redirected. Files are skipped without being listed: a last segment with a dot (`/favicon.ico`, `/robots.txt`, `/assets/app.js`) or `/.well-known/...`. A function instead decides alone.
- `trailingSlash`: whether redirect URLs end with a slash, as the app's router wants them.
- `preferred`: a function of the request (it may be async) that returns the user's own choice, such as an account's language. It wins over the path, the cookie and `Accept-Language`, and a page in another locale redirects to it. It is not called for a request routing leaves alone (outside `basePath`, a file, `ignoredPaths`). Hono checks `?lang=` first; its `i18nMiddleware<Context<AppEnv>>(...)` types the context `preferred` receives.

New export `resolveLocaleRoute(request, config)` from `@typedintl/core/server` does the same for any server: the locale, its source, the path the app's routes see, whether the path is ignored, and the redirect to send. New types: `LocaleRoutingOptions`, `LocaleRouteConfig`, `LocaleRoute`, `IgnoredPaths` and `PreferredLocale`.

`setupNamespaceHydration` takes `locale`: `true` sends the locale `localeMiddleware` detected with the page (a function sends its own), and the browser's `i18n.intl` switches to it before hydrating, so code outside components uses it from the start.

`createProxy` (`@typedintl/core/providers/next/proxy`) takes `preferred` (the proxy returns a promise only when it does; a redirect or rewrite it decided gets `Cache-Control: no-store` and `Vary: Cookie`, and the cookie is set to it) and `ignoredPaths`, passed through untouched without calling `preferred`. Its redirects that depend on detection now also carry `Cache-Control: no-store`, so no cache hands one visitor's redirect to another.

Every option is off by default: an app that sets none behaves as before, apart from that `no-store` and one check at setup. The locale cookie is now validated when `createLocaleMiddleware`, `i18nMiddleware` or `createProxy` is created, not on the first response that writes it, and `sameSite: "None"` without `secure: true` throws a `TypeError` there (browsers reject that cookie, so it never worked).
