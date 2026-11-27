# `typedintl/seo`

Localized route tables, `hreflang` metadata, sitemap entries and `lang`/`dir` values. Pure functions with no framework dependency. Guide: [Locale detection and routing](../guides/locale-detection-and-routing.md#localized-routes).

```ts
import {
  defineLocalizedRoutes,
  getSeoMetadata,
  getSitemapEntries,
  getLocaleInfo,
} from "typedintl/seo";
```

## `defineLocalizedRoutes(config)`

```typescript
function defineLocalizedRoutes<const TLocale extends string, const TPathnames>(
  config: DefineLocalizedRoutesConfig<TLocale, TPathnames>,
): LocalizedRoutes<TLocale, TPathnames>;
```

| Option          | Type                                               | Default  | Description                                                                                                                                                                                                    |
| --------------- | -------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locales`       | `readonly TLocale[]`                               | required | Supported locales.                                                                                                                                                                                             |
| `defaultLocale` | `TLocale`                                          | required | Locale used when a path carries no locale prefix.                                                                                                                                                              |
| `prefixMode`    | `"as-needed" \| "always" \| "never"`               | required | `"as-needed"` omits the prefix for the default locale, `"always"` adds it everywhere, `"never"` never adds one.                                                                                                |
| `pathnames`     | `Record<string, string \| Record<locale, string>>` | `{}`     | Canonical route keys mapped to one pathname for every locale or a per-locale map: `{ "/about": { de: "/ueber-uns" } }`. Dynamic segments are `[id]`, `[...rest]`, `[[...rest]]` (optional catch-all) or `:id`. |

### `LocalizedRoutes`

| Member                                                | Description                                                                                                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locales`, `defaultLocale`, `prefixMode`, `pathnames` | The configuration.                                                                                                                                                                                   |
| `withLocale(pathname, locale, params?)`               | Localize a route key for `locale`. With a route table, `pathname` must be one of its keys and `params` must match its dynamic segments (values are URI-encoded; `.` and `..` throw). Alias: `build`. |
| `withLocale.unsafe(pathname, locale, params?)`        | Unchecked form for concrete or runtime-built paths (the current `usePathname()`); keeps any `?query` or `#hash`.                                                                                     |
| `withoutLocale(pathname)`                             | Convert a localized pathname (with or without prefix) back to its canonical form.                                                                                                                    |
| `match(pathname)`                                     | Match a request pathname: `{ locale, pathname, routeKey, params } \| null`. `null` only when `prefixMode` is `"always"` and the prefix is missing.                                                   |
| `getAvailableLocales(pathname)`                       | Locales that have a pathname for the route (all of them for a shared pathname).                                                                                                                      |

```ts
import { defineLocalizedRoutes } from "typedintl/seo";

const routes = defineLocalizedRoutes({
  locales: ["en", "de"],
  defaultLocale: "en",
  prefixMode: "as-needed",
  pathnames: {
    "/": "/",
    "/about": { en: "/about", de: "/ueber-uns" },
    "/blog/[slug]": "/blog/[slug]",
  },
});

routes.withLocale("/about", "de"); // "/de/ueber-uns"
routes.withLocale("/about", "en"); // "/about"
routes.withLocale("/blog/[slug]", "de", { slug: "hello" }); // "/de/blog/hello"
routes.withLocale.unsafe("/blog/x?page=2", "de"); // "/de/blog/x?page=2"
routes.withoutLocale("/de/ueber-uns"); // "/about"
routes.match("/de/ueber-uns"); // { locale: "de", pathname: "/about", routeKey: "/about", params: {} }
routes.match("/blog/hello"); // { locale: "en", pathname: "/blog/hello", routeKey: "/blog/[slug]", params: { slug: "hello" } }
```

Types exported alongside: `LocalizedRouteHelpers` (what any route table is assignable to, so a locale switcher can accept any), `LocalizeFn`, `UnsafeLocalize`, `LocalizedRouteMatch`, `PathnameEntry`, `PrefixMode`, `RouteKey`, `RouteParams`, `RouteParamValues`, `RouteParamsArgs`, `DefineLocalizedRoutesConfig`.

## `getSeoMetadata(options)`

```typescript
function getSeoMetadata<TLocale extends string>(
  options: GetSeoMetadataOptions<TLocale>,
): SeoMetadata;
```

Canonical URL, `hreflang` alternates (with `x-default` only when the page exists in the default locale) and OpenGraph locales for one page.

| Option             | Type                             | Default                        | Description                                              |
| ------------------ | -------------------------------- | ------------------------------ | -------------------------------------------------------- |
| `origin`           | `string`                         | required                       | Site origin, e.g. `"https://example.com"`.               |
| `locale`           | `TLocale`                        | required                       | Locale of the current page.                              |
| `pathname`         | `string`                         | required                       | Canonical or localized pathname of the current page.     |
| `routes`           | `LocalizedRouteHelpers<TLocale>` | required                       | The result of `defineLocalizedRoutes` (any route table). |
| `availableLocales` | `readonly TLocale[]`             | all locales the route supports | Restrict alternates to these locales.                    |
| `params`           | `Record<string, string>`         | none                           | Values for dynamic route segments.                       |

Returns `{ canonical, alternates, languages, openGraph }`: `alternates` is `{ hreflang, href }[]`, `languages` is the same as a `{ hreflang: href }` map (the shape Next.js `alternates.languages` expects), and `openGraph` is `{ locale: "de", alternateLocale: ["en"] }`.

```ts
import { defineLocalizedRoutes, getSeoMetadata } from "typedintl/seo";

const routes = defineLocalizedRoutes({
  locales: ["en", "de"],
  defaultLocale: "en",
  prefixMode: "as-needed",
  pathnames: { "/about": { en: "/about", de: "/ueber-uns" } },
});

const seo = getSeoMetadata({
  origin: "https://example.com",
  locale: "de",
  pathname: "/about",
  routes,
});
seo.canonical; // "https://example.com/de/ueber-uns"
seo.languages; // { en: "https://example.com/about", de: "https://example.com/de/ueber-uns", "x-default": "https://example.com/about" }
```

## `getSitemapEntries(options)`

```typescript
function getSitemapEntries<TLocale extends string>(
  options: GetSitemapEntriesOptions<TLocale>,
): SitemapEntry[];
```

One entry per localized URL, de-duplicated by URL, each with `xhtml:link` alternates.

| Option          | Type                                                | Default                         | Description                                                                          |
| --------------- | --------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------ |
| `origin`        | `string`                                            | required                        | Site origin.                                                                         |
| `routes`        | route helpers with `pathnames`                      | required                        | Result of `defineLocalizedRoutes`.                                                   |
| `paths`         | `readonly string[]`                                 | `Object.keys(routes.pathnames)` | Route keys to include.                                                               |
| `dynamicParams` | `Record<string, readonly Record<string, string>[]>` | none                            | One param set per page for dynamic routes. Dynamic routes without a set are skipped. |

An entry is `{ url, locale, pathname, "xhtml:link": [{ rel: "alternate", hreflang, href }, ...] }`.

```ts
import { defineLocalizedRoutes, getSitemapEntries } from "typedintl/seo";

const routes = defineLocalizedRoutes({
  locales: ["en", "de"],
  defaultLocale: "en",
  prefixMode: "as-needed",
  pathnames: { "/about": { en: "/about", de: "/ueber-uns" }, "/blog/[slug]": "/blog/[slug]" },
});

const entries = getSitemapEntries({
  origin: "https://example.com",
  routes,
  dynamicParams: { "/blog/[slug]": [{ slug: "hello" }] },
});
entries.map((entry) => entry.url);
// ["https://example.com/about", "https://example.com/de/ueber-uns", "https://example.com/blog/hello", "https://example.com/de/blog/hello"]
```

## `getLocaleInfo(locale)`

```typescript
function getLocaleInfo(locale: string): { lang: string; dir: "ltr" | "rtl" };
```

The canonical tag for the `lang` attribute and the text direction for `dir`, using `Intl.Locale#getTextInfo()` with a fallback table of right-to-left scripts and languages. Never throws on an invalid tag.

```ts
import { getLocaleInfo } from "typedintl/seo";

getLocaleInfo("ar-EG"); // { lang: "ar-EG", dir: "rtl" }
getLocaleInfo("en"); // { lang: "en", dir: "ltr" }
```

## Related

- [`typedintl/server`](server.md): detection and `Vary` headers
- [Next.js](../integrations/nextjs.md#7-seo): metadata and sitemaps in the App Router
