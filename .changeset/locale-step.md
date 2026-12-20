---
"@typedintl/core": minor
---

`localeStep(i18n, options)` from `@typedintl/core/providers/tanstack-start`: the decision `localeMiddleware` makes, as a step an app calls between its own request steps. It takes the same options. Each call takes Start's middleware options plus an optional `preferred` for that call: a locale, a function of the request, or `null` for none. Use the per-call `preferred` for an account's language that is only known once the session is read. The step returns the locale, its source, the path the app's routes see, whether routing ignores the request, and the redirect. The redirect is handed back, not thrown, so the app can add its cookies or send another target. `run(next)` then runs the rest of the request in the locale, as the middleware does: its catalog loaded, inside `runWithLocale`, with `Vary`.
