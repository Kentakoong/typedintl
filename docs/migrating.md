# Migrating

typedintl keeps the shapes you already know (a `t` function, dotted keys, ICU messages, a provider and hooks), so migration is mostly mechanical. The biggest change is typing: catalogs become `as const` objects and mistakes become compile errors.

Plan for any migration:

1. Convert catalogs. `typedintl migrate` converts i18next and next-intl JSON to ICU, and can emit `as const` TypeScript modules (see [CLI](reference/cli.md#typedintl-migrate)).
2. Create the instance and the bound provider and hooks with `defineI18n` (see [Simplified setup](#simplified-setup-from-createintl--register) and [Getting started](getting-started.md#hello-world)).
3. Replace call sites, then run `tsc` and `typedintl check`: the compiler finds missing keys and parameter mismatches, and the checker finds unused keys, hardcoded text and parity problems.

Examples of the old libraries below are shown as plain text because they depend on packages this repository does not install. Every typedintl snippet is type-checked.

## Simplified setup (from `createIntl` + `Register`)

If you already use typedintl with `createIntl`, `createReactIntl` and a `Register` augmentation, you can move to `defineI18n` one piece at a time. Everything below is additive: `createIntl`, `createReactIntl`, `Register` and `LocaleShape` keep working.

| Before                                                                                              | After                                                                                |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `typedintl.config.json` for the CLI, locales repeated in the app                                    | One `typedintl.config.ts` (`defineConfig`), imported by the app and read by the CLI  |
| `createIntl({ defaultLocale, locales: { en, de: undefined }, syntax: icuSyntax })`                  | `defineI18n({ config, messages: en, load, syntax: icuSyntax })`                      |
| `declare module "typedintl" { interface Register { intl: typeof intl } }` + `createReactIntl(intl)` | Hooks returned by `defineI18n` from `typedintl/providers/react`, already typed       |
| A hand-written loader map per locale and namespace                                                  | `load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"]))` plus `lazy` |
| `locale-storage.ts` (read storage, `navigator.languages`, write back, `<html lang>`)                | `await i18n.ready()` with `persist: "localStorage"` (the default)                    |
| `createRequestIntl(locale)` creating an instance per request                                        | `i18n.forLocale(locale)`: one cached, immutable instance per locale                  |
| `locales.includes(value)` checks and `type Locale = ...`                                            | `i18n.isLocale(value)` and `type Locale = LocaleOf<typeof i18n>`                     |
| Hono locale middleware, Next `proxy.ts`, TanStack `start.ts` middleware                             | `i18nMiddleware(i18n)`, `createProxy(i18n, { routes })`, `localeMiddleware(i18n)`    |

Steps:

1. Rename `typedintl.config.json` to `typedintl.config.ts` and wrap it in `defineConfig` (every CLI option is accepted). The first entry of `locales` becomes the default locale unless `defaultLocale` is set. A `catalogs` pattern such as `"src/i18n/locales/{locale}/{namespace}.ts"` replaces the glob, and the CLI skips `index` barrels in that position. Node.js 22.18 or newer loads it; on older Node, keep the JSON file.
2. Replace `createIntl` with `defineI18n({ config, messages: en, load })`. Note the default syntax: `defineI18n` uses ICU, `createIntl` uses `simpleSyntax`. Pass `syntax: "simple"` (or set it in the config) to keep simple placeholders.
3. Delete the `Register` augmentation and `createReactIntl` call, and export the hooks from the `defineI18n` result instead. Keep `Register` only if you use the unbound helpers of `typedintl/forms`.
4. Replace the bootstrap code with `i18n.ready()`, and server-side instance factories with `i18n.forLocale(locale)` (or `await i18n.preload(locale)` when that locale is loaded lazily; the presets do this for you).

## From next-intl

next-intl uses ICU messages, so keep your catalogs and use `icuSyntax`. The API names are close.

| next-intl                                                            | typedintl                                                                                                                                                 |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ICU messages in `messages/en.json`                                   | The same messages, `syntax: icuSyntax`. Convert JSON to a `.ts` module with `as const` for typed params.                                                  |
| `i18n/request.ts` with `getRequestConfig`                            | `createNextIntl({ locales, load, ... })` in a shared `i18n.ts`.                                                                                           |
| `defineRouting({ locales, defaultLocale, localePrefix, pathnames })` | `prefixMode` and `pathnames` options of `createNextIntl`, or `defineLocalizedRoutes`. `localePrefix: "as-needed" \| "always" \| "never"` is `prefixMode`. |
| `createNavigation(routing)`                                          | `Link`, `usePathname`, `useRouter` and `getPathname` come from `createNextIntl`.                                                                          |
| `redirect`, `permanentRedirect` from navigation                      | Use Next's `redirect(getPathname({ href, locale }))`.                                                                                                     |
| `createMiddleware(routing)`                                          | `detectLocaleDetails` plus a few lines of middleware ([Next.js](integrations/nextjs.md)). The `NEXT_LOCALE` cookie is `cookieName: "NEXT_LOCALE"`.        |
| `<NextIntlClientProvider locale messages>`                           | A `"use client"` wrapper around the bound `IntlProvider` ([Next.js](integrations/nextjs.md)).                                                             |
| `useTranslations("ns")` (client)                                     | `useTranslations("ns")`: same name, scoped and typed.                                                                                                     |
| `await getTranslations("ns")` (server)                               | `await getTranslations("ns")`: same name; also `({ locale, namespace })`.                                                                                 |
| `useLocale()` returns a string                                       | `useLocale()` returns `[locale, setLocale]`. `await getLocale()` on the server.                                                                           |
| `setRequestLocale(locale)`                                           | `setRequestLocale(locale)`. It throws outside a request scope; use `runWithLocale` in route handlers.                                                     |
| `t.rich("key", { b: (chunks) => <b>{chunks}</b> })`                  | `t("key", { b: (children) => <b>{children}</b> })`: tag renderers are ordinary params.                                                                    |
| `t.markup`                                                           | Renderers that return strings; the result is a plain string.                                                                                              |
| `t.raw("key")`                                                       | `t.list("key")` and `t.map("key")` for arrays and objects.                                                                                                |
| `t.has("key")`                                                       | `intl.has("key")` on your `createIntl` instance.                                                                                                          |
| `useFormatter()`: `number`, `dateTime`, `relativeTime`, `list`       | `createIntlFormatters({ locale })` from `typedintl/intl`.                                                                                                 |
| `useNow()`, `useTimeZone()`                                          | `useNow()`; pass `timeZone` to `createIntlFormatters`.                                                                                                    |
| `onError`, `getMessageFallback`                                      | `onMissing` and `missing: "key" \| "empty" \| fn`.                                                                                                        |
| Types via `declare module "next-intl"` augmentation                  | None needed: types come from the catalog you pass in.                                                                                                     |

Differences to know:

- Missing keys return the key (the full dotted key, including a `t.scope` prefix) by default, and call `onMissing`. Nothing throws.
- A message that fails to format (bad ICU) is reported as a `format-error` and the next locale in the fallback chain is tried.
- Unsupported ICU argument types (`spellout`, `duration`, `ordinal`) are compile errors.
- typedintl ships the catalogs you give `locales` to the client bundle. Use `load` to split them.
- Locale matching never crosses scripts (`zh-TW` is not matched to `zh-Hans`).

Before:

```text
// i18n/request.ts
export default getRequestConfig(async ({ requestLocale }) => {
  const locale = hasLocale(routing.locales, await requestLocale) ? await requestLocale : routing.defaultLocale;
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});

// component
const t = useTranslations("Home");
return <p>{t.rich("terms", { link: (chunks) => <a href="/terms">{chunks}</a> })}</p>;
```

After:

```tsx title="i18n.ts"
import { createNextIntl } from "typedintl/providers/next";
import { icuSyntax } from "typedintl/syntax/icu";

const en = {
  Home: {
    terms: "I accept the <link>terms</link>",
    items: "{count, plural, one {# item} other {# items}}",
  },
} as const;

export const { useTranslations, getTranslations, Link } = createNextIntl({
  defaultLocale: "en",
  locales: { en, fr: undefined },
  syntax: icuSyntax,
  load: (locale) => import(`./messages/${locale}.json`, { with: { type: "json" } }),
});
```

```tsx title="terms.tsx"
"use client";

import { useTranslations } from "./i18n";

export function Terms() {
  const t = useTranslations("Home");
  return <p>{t("terms", { link: (children) => <a href="/terms">{children}</a> })}</p>;
}
```

## From i18next and react-i18next

Two options. **Keep your catalogs** and use `i18nextSyntax()`, or **convert to ICU** with `typedintl migrate --from i18next --to icu` and use `icuSyntax`. Start with the first, then migrate catalogs file by file.

| i18next / react-i18next                                                       | typedintl                                                                                                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `i18next.init({ lng, fallbackLng, resources })`                               | `createIntl({ defaultLocale, fallbackLocale, locales, syntax: i18nextSyntax() })`                                                           |
| `{{name}}` interpolation                                                      | Same with `i18nextSyntax()`; `{name}` after converting to ICU or with the simple syntax.                                                    |
| `t("item", { count })` with `item_one`, `item_other`                          | Same with `i18nextSyntax()`: the base key `item` is typed with `count: number`. In ICU: `{count, plural, one {...} other {...}}`.           |
| `useTranslation("ns")` returns `{ t, i18n }`                                  | `useTranslations("ns")` for `t`; `useLocale()` for the locale and its setter.                                                               |
| `ns:key` namespace separator                                                  | Not supported. Use `ns.key`, or `t.scope("ns")`.                                                                                            |
| Namespaces loaded by a backend (`i18next-http-backend`, `resourcesToBackend`) | `load(locale, namespace)` and `intl.loadNamespace(ns)`; Suspense via `useTranslations(ns, promise)`.                                        |
| `i18n.changeLanguage("fr")`                                                   | `await intl.setLocale("fr")`; rejects for locales that are not configured.                                                                  |
| `i18n.language`, `i18n.languages`                                             | `intl.getLocale()`; the fallback chain is documented in [Getting started](getting-started.md#defaults-at-a-glance).                         |
| `i18n.on("languageChanged", cb)`                                              | `useOnLocaleChange(cb)` in React, `intl.subscribe(cb)` elsewhere.                                                                           |
| `i18n.exists("key")`                                                          | `intl.has("key")`.                                                                                                                          |
| `<Trans i18nKey="k" components={{ b: <b /> }} />`                             | Rich text (ICU or simple syntax, not `i18nextSyntax()`): `t("k", { b: (children) => <b>{children}</b> })` with `<b>...</b>` in the message. |
| `t("k", { returnObjects: true })`                                             | `t.list("k")`, `t.map("k")`, `t.scope("k")`.                                                                                                |
| `t("k", { defaultValue })`                                                    | A catalog entry. Missing keys return the key, or `""` with `missing: "empty"`.                                                              |
| `missingKeyHandler`, `saveMissing`                                            | `onMissing(event)`.                                                                                                                         |
| Context suffixes (`friend_male`)                                              | ICU `select`: `{gender, select, male {...} female {...} other {...}}`.                                                                      |
| `{{value, number}}` and other formatters                                      | ICU `{value, number}`, `{when, date, short}`.                                                                                               |
| Nesting `$t(other.key)`                                                       | Not supported. Compose in code, or inline the text.                                                                                         |
| `keySeparator: false` (flat keys with dots)                                   | A key containing dots that exists as a flat property is found first, then the dotted path.                                                  |
| `i18next-parser` key extraction                                               | `typedintl check` (`undefined-key`, `unused-key`).                                                                                          |

Plural differences: i18next picks `_zero` only for `0` when present, then `Intl.PluralRules` categories, then `_other`. `i18nextSyntax()` does the same. ICU `plural` also supports exact matches (`=0`, `=1`) and `#`.

Before:

```text
const { t, i18n } = useTranslation("cart");
t("item", { count });                     // item_one / item_other
<Trans i18nKey="terms" components={{ link: <a href="/terms" /> }} />
i18n.changeLanguage("fr");
```

After:

```tsx
import { createIntl } from "typedintl";
import { createReactIntl } from "typedintl/providers/react";
import { i18nextSyntax } from "typedintl/syntax/i18next";

const en = {
  cart: {
    item_one: "{{count}} item",
    item_other: "{{count}} items",
  },
} as const;

const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: i18nextSyntax() });
const { IntlProvider, useTranslations, useLocale } = createReactIntl(intl);

function Cart({ count }: { count: number }) {
  const t = useTranslations("cart");
  const [, setLocale] = useLocale();
  return (
    <>
      <p>{t("item", { count })}</p>
      <button onClick={() => void setLocale("en")}>English</button>
    </>
  );
}

export const App = () => (
  <IntlProvider>
    <Cart count={2} />
  </IntlProvider>
);
```

`i18nextSyntax()` formats `{{name}}` placeholders and plural keys only. It has no rich text: tags in an i18next message are returned as written, and the types do not offer tag renderers. For messages that used `<Trans>`, convert the catalog to ICU (or use the simple syntax) so tags become typed renderers:

```bash
typedintl migrate --from i18next --to icu --in locales
```

## From react-intl (FormatJS)

react-intl uses ICU messages: keep the strings, use `icuSyntax`.

| react-intl                                                                                               | typedintl                                                                                                                  |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `<IntlProvider locale messages>`                                                                         | The `IntlProvider` from `createReactIntl(intl)`; `locale` prop is optional.                                                |
| `messages` (flat ids such as `app.title`)                                                                | The `locales` catalogs. Flat dotted keys keep working; nested objects are also fine.                                       |
| `defineMessages({ title: { id, defaultMessage } })`                                                      | Catalog entries in an `as const` object. The catalog is the source of truth, not a `defaultMessage` next to the call.      |
| `const intl = useIntl(); intl.formatMessage({ id }, values)`                                             | `const t = useTranslations(); t("id", values)`.                                                                            |
| `<FormattedMessage id values />`                                                                         | `<T id="id" params={values} />` (from `createReactIntl`).                                                                  |
| Rich text: `values={{ b: (chunks) => <b>{chunks}</b> }}`                                                 | `params`/values with `b: (children) => <b>{children}</b>`. Tag renderers receive a string, or a list when tags are nested. |
| `intl.formatNumber`, `formatDate`, `formatTime`, `formatRelativeTime`, `formatList`, `formatDisplayName` | `createIntlFormatters({ locale })`: `number`, `plainDate` / `datetime`, `relativeTime`, `formatList`, `displayName`.       |
| `<FormattedNumber>`, `<FormattedDate>`, ...                                                              | Call the formatters; there are no components.                                                                              |
| `intl.locale`                                                                                            | `useLocale()`.                                                                                                             |
| `onError`                                                                                                | `onMissing`.                                                                                                               |
| `@formatjs/cli extract`, `compile`                                                                       | Not needed. `typedintl check` validates usage against the catalogs.                                                        |
| `useIntl().messages` or dynamic ids                                                                      | Dynamic keys are not typed. Prefer `t.match` for a value-to-message map; the checker needs `dynamicPrefixes` for the rest. |

Before:

```text
const intl = useIntl();
intl.formatMessage({ id: "inbox", defaultMessage: "{count, plural, one {# message} other {# messages}}" }, { count });
intl.formatNumber(price, { style: "currency", currency: "EUR" });
```

After:

```tsx
import { useMemo } from "react";
import { createIntl } from "typedintl";
import { createIntlFormatters } from "typedintl/intl";
import { createReactIntl } from "typedintl/providers/react";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { inbox: "{count, plural, one {# message} other {# messages}}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });
const { IntlProvider, useTranslations, useLocale, T } = createReactIntl(intl);

function Inbox({ count, price }: { count: number; price: number }) {
  const t = useTranslations();
  const [locale] = useLocale();
  const format = useMemo(() => createIntlFormatters({ locale }), [locale]);
  return (
    <>
      <p>{t("inbox", { count })}</p>
      <T id="inbox" params={{ count }} />
      <p>{format.number(price, { style: "currency", currency: "EUR" })}</p>
    </>
  );
}

export const App = () => (
  <IntlProvider>
    <Inbox count={3} price={19.99} />
  </IntlProvider>
);
```

## Typing the migrated catalogs

Whatever you migrate from, finish by moving catalogs into `.ts` modules so that parameters are checked:

```bash
typedintl migrate --from json --to ts --in locales --out src/locales
```

This writes `export const en = {...} as const;` for the default locale, and `export const fr = {...} as const satisfies LocaleShape<typeof en>;` for every other locale. See [Getting started](getting-started.md#typing-rules-for-catalogs).
