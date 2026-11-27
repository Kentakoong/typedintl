---
"typedintl": minor
---

Typed routes, locale-typed server helpers and sounder type-level results. Most changes are type-level only; code that compiled may now report real mismatches.

### Breaking changes

- **Typed routes:** when `defineLocalizedRoutes` gets `pathnames`, `withLocale` and `build` accept only its route keys, and their params are inferred from `[slug]`, `[...slug]`, `[[...slug]]` and `:slug` segments (missing or extra params are type errors). Concrete paths (`/blog/hello`), paths with `?query`/`#hash` and runtime-built paths go through the new escape hatch `routes.withLocale.unsafe(pathname, locale, params?)`. Without `pathnames`, any string is still accepted. `getSeoMetadata`, `getSitemapEntries` and the Next.js `Link` accept any route table through the new `LocalizedRouteHelpers` type.
- **`isValidLocale(value, supported)` matches exactly** and narrows `value` to the `supported` union (`"FR"` no longer matches `"fr"`), so the narrowed value is safe to pass to `setLocale`. A `string` that fails the check is no longer narrowed to `never`. Use `detectLocale` for case-insensitive negotiation.
- **`detectLocale`, `detectLocaleDetails` and `createLocaleMiddleware`** require `defaultLocale` to be one of `locales` and return the `locales` union instead of widening it.
- **`t.list()` returns an array, not a tuple,** and **`t.map(key)` returns optional entries**, because the active locale's array or object can differ from the default-locale catalog that types `t`.
- **`ErrorWireAdapter.parse` is a function property** and `createErrorResolver` takes `ErrorWireAdapter<unknown>[]`, so an adapter typed for a narrower input no longer compiles.
- **`IntlInstance.getLocale` is a readonly bound function property** (like `has`, `getSnapshot` and `subscribe`). Custom objects implementing `IntlInstance` must provide it as a property.
- **Error resolver `onMissing` keys:** when no message matches, `onMissing` reports the code under the namespace (`errors.AUTH_EXPIRED`, not `errors.AUTH.AUTH_EXPIRED`), and a message that exists but lacks params is reported under its own key with the new `reason: "missing-params"`.

### Features

- `runWithLocale(locale, fn)` passes the locale to `fn`, typed as given; `getRequestLocale(locales)` returns the locale typed as the `locales` union (or `undefined`).
- `VerifyErrorMessages` takes the message syntax as a fourth type parameter (default: the registered syntax), so ICU plurals and i18next `{{name}}` placeholders are checked correctly.
- Route matching and localization support optional catch-all segments (`[[...slug]]`).
- New exported types: `RouteParams`, `RouteParamsArgs`, `RouteParamValues`, `RouteKey`, `LocalizeFn`, `UnsafeLocalize`, `LocalizedRouteHelpers`.
