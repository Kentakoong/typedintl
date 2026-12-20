---
"@typedintl/core": patch
---

Locale routing and the locale cookie trust less of the request.

- Behaviour change: TanStack Start's `localeMiddleware` takes a request as a server function call only when Start says so (`handlerType: "serverFn"`, which Start sets from the request's path). Before, the `x-tsr-serverFn` header, which any client can send, was enough: a page request carrying it read its locale from the locale header and was never redirected. Server function calls from the browser run in their page's locale as before. Start sets `handlerType` from `@tanstack/react-start` 1.168.0, which `@typedintl/core` now lists as its optional peer dependency; before that, `localeMiddleware` takes every request for a page, so a server function call loses its page's locale and a `GET` one is redirected.
- Behaviour change: a locale cookie whose `sameSite` is not `Lax`, `Strict` or `None` throws a `TypeError` at setup (`createLocaleMiddleware`, `i18nMiddleware`, `createProxy`, `serializeLocaleCookie` and `persist`), as an invalid name, path or domain does. Before, it was written into the `Set-Cookie` header as given, so `"Lax; Domain=example.com"` added an attribute.
