# React

This page covers the React bindings in isolation: the provider, hooks, `T`, rich text and Suspense. For a complete app, follow a framework guide: [React with Vite](react-vite.md), [Next.js App Router](nextjs.md) or [TanStack Start](tanstack-start.md). Where the catalog files live is covered in [Organizing translations](../guides/organizing-translations.md).

`typedintl/providers/react` binds a typedintl instance to React 18 or 19 with `useSyncExternalStore`, so components re-render exactly when the locale changes or a catalog finishes loading. The module is marked `"use client"`.

## Set up with `createReactIntl`

`createReactIntl(intl)` returns an `IntlProvider`, hooks and a `T` component that are already typed against your catalog, locales and syntax. You do not pass generics at call sites, which makes it the recommended entry point.

```tsx title="i18n.ts"
import { createIntl, type LocaleShape } from "typedintl";
import { createReactIntl } from "typedintl/providers/react";
import { icuSyntax } from "typedintl/syntax/icu";

const en = {
  greeting: "Hello {name}",
  inbox: "{count, plural, one {# message} other {# messages}}",
  terms: "I accept the <link>terms</link>",
  auth: { title: "Sign in", submit: "Continue" },
} as const;

const fr: LocaleShape<typeof en> = {
  greeting: "Bonjour {name}",
  inbox: "{count, plural, one {# message} other {# messages}}",
  terms: "J'accepte les <link>conditions</link>",
  auth: { title: "Connexion", submit: "Continuer" },
};

export const intl = createIntl({ defaultLocale: "en", locales: { en, fr }, syntax: icuSyntax });

export const { IntlProvider, useTranslations, useLocale, useOnLocaleChange, useNow, T } =
  createReactIntl(intl);
```

```tsx title="app.tsx"
import { IntlProvider, useLocale, useTranslations, T } from "./i18n";

function Header() {
  const t = useTranslations();
  const tAuth = useTranslations("auth"); // keys relative to "auth", and only those keys
  const [locale, setLocale] = useLocale();

  return (
    <header>
      <h1>{t("greeting", { name: "Ada" })}</h1>
      <p>{tAuth("title")}</p>
      <p>{t("inbox", { count: 3 })}</p>
      <T id="auth.submit" />
      <button onClick={() => void setLocale(locale === "en" ? "fr" : "en")}>{locale}</button>
    </header>
  );
}

export function App() {
  return (
    <IntlProvider>
      <Header />
    </IntlProvider>
  );
}
```

`useLocale()` returns `[locale, setLocale]`. The pair is referentially stable until the locale changes, and `setLocale` returns the promise from `intl.setLocale`, which rejects for unknown locales.

## Provider props

| Prop     | Purpose                                                                                                                                                                                                                                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intl`   | The instance (only on the unbound `IntlProvider`; `createReactIntl` binds it for you).                                                                                                                                                                                                        |
| `locale` | Controlled locale. The subtree renders in it from the first render, including server rendering and hydration. After mount the provider calls `intl.setLocale(locale)` so the instance catches up. Load failures are never thrown; they are logged with `console.error` in development builds. |
| `now`    | A fixed "current time" returned by `useNow()`, so server and client render the same relative dates.                                                                                                                                                                                           |

```tsx
import { IntlProvider } from "./i18n";

export function Page({
  params,
  requestTime,
  children,
}: {
  params: { locale: "en" | "fr" };
  requestTime: number;
  children: React.ReactNode;
}) {
  return (
    <IntlProvider locale={params.locale} now={requestTime}>
      {children}
    </IntlProvider>
  );
}
```

### Controlled locale and server rendering

When `locale` differs from the instance's active locale, the provider renders the subtree with a locale-pinned view of the same instance. The view shares catalogs, loads and subscriptions, and keeps the normal fallback chain, so a key missing in `fr` still renders the `defaultLocale` text. This means:

- `renderToString` and Next.js server rendering output the controlled locale, not the instance's initial `defaultLocale`.
- The client's first render matches the server HTML, so hydration has no mismatch.
- After mount the shared instance switches with `setLocale` and the provider stops pinning. Nothing re-renders in the old locale in between, so there is no flash.
- Rendering never mutates the instance. A module-level instance shared by concurrent server requests stays on its initial locale.

The pinned render can only show catalogs that are already in memory. With a lazy `load`, preload the locale before rendering on the server (for example `await intl.preloadLocale(locale)`). Until it loads, keys fall back along the chain.

Once the instance has reached the controlled locale, a later `setLocale()` from `useLocale()` takes effect and holds until the `locale` prop changes again.

The context value is `IntlContextValue = { intl, now }`. Read it only if you build your own hooks; prefer the hooks below.

## Hooks and components

| Export                       | Description                                                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useTranslations()`          | The typed `t` function. Its identity is stable across unrelated re-renders and changes only when output can change (locale switch, namespace loaded), so it is safe in dependency arrays and as a prop of memoized children. |
| `useTranslations(ns)`        | `t` scoped to the namespace `ns`; only the keys under `ns` type-check.                                                                                                                                                       |
| `useTranslations(promise)`   | Suspends until the promise settles (React 19 `use`), for example `intl.loadNamespace("checkout")`.                                                                                                                           |
| `useLocale()`                | `[locale, setLocale]`.                                                                                                                                                                                                       |
| `useOnLocaleChange(cb)`      | Runs `cb(locale)` after each change of the rendered locale is committed, including a new controlled `locale`. It does not run on mount or on namespace loads. The latest `cb` is always used, so it need not be memoized.    |
| `useNow({ updateInterval })` | The provider's `now` (hydration safe), or the mount time. With `updateInterval` in ms it re-renders with a fresh `Date` on that interval.                                                                                    |
| `<T id params />`            | Renders one message. With `id` it is typed against the catalog; `params` is required exactly when the message has required params. Alternatively pass `msg={msg(...)}` for a descriptor.                                     |

```tsx
import { msg } from "typedintl";
import { T, useNow, useOnLocaleChange } from "./i18n";

export function Footer() {
  const now = useNow({ updateInterval: 60_000 });
  useOnLocaleChange((locale) => {
    document.documentElement.lang = locale;
  });
  return (
    <footer>
      <T id="greeting" params={{ name: "Ada" }} />
      <T msg={msg("auth.title")} />
      <time dateTime={now.toISOString()}>{now.getFullYear()}</time>
    </footer>
  );
}
```

`useOnLocaleChange` fires only when the locale actually changes. `subscribe` also fires for namespace loads, and the hook filters those out.

## Rich text returns `ReactNode`

In React, tag renderers may return any `ReactNode`, and the result of `t()` is typed as `ReactNode`:

```tsx
import { useTranslations } from "./i18n";

export function Terms() {
  const t = useTranslations();
  return (
    <label>
      {t("terms", {
        link: (children) => (
          <a href="/terms" target="_blank" rel="noreferrer">
            {children}
          </a>
        ),
      })}
    </label>
  );
}
```

## Lazy namespaces and Suspense

Pass a promise to suspend until a namespace is loaded. This needs React 19's `use`. On React 18 the promise is ignored, so load the namespace before rendering.

```tsx
import { createIntl } from "typedintl";
import { createReactIntl } from "typedintl/providers/react";

const en = { home: { title: "Home" }, checkout: { title: "Checkout", pay: "Pay now" } } as const;

const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr: undefined },
  // Node ESM needs the JSON import attribute; bundlers accept it too.
  load: (locale, namespace) =>
    import(`./locales/${locale}/${namespace ?? "index"}.json`, { with: { type: "json" } }),
});
const { IntlProvider, useTranslations, useLocale } = createReactIntl(intl);

function Checkout() {
  // Load for the rendered locale. Under a controlled `locale` it can differ from intl.getLocale().
  const [locale] = useLocale();
  // Suspends until <locale>/checkout is merged into that locale's catalog.
  const t = useTranslations("checkout", intl.loadNamespace("checkout", locale));
  return <button>{t("pay")}</button>;
}

export const App = () => (
  <IntlProvider locale="en">
    <Checkout />
  </IntlProvider>
);
```

Create the promise outside render or cache it. A new promise on every render never settles from React's point of view. `intl.loadNamespace(namespace, locale)` already returns the same promise for the same pair, so calling it during render is safe.

## Without `createReactIntl`

The unbound exports take the catalog type as a generic:

```tsx
import { createIntl } from "typedintl";
import { IntlProvider, useTranslations, T } from "typedintl/providers/react";

const en = { greeting: "Hello {name}", auth: { title: "Sign in" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

function Title() {
  const t = useTranslations<typeof en>();
  const tAuth = useTranslations<typeof en, "simple", "auth">("auth");
  return (
    <>
      <h1>{t("greeting", { name: "Ada" })}</h1>
      <h2>{tAuth("title")}</h2>
      <T<typeof en, "greeting"> id="greeting" params={{ name: "Ada" }} />
    </>
  );
}

export const App = () => (
  <IntlProvider intl={intl}>
    <Title />
  </IntlProvider>
);
```

Using any hook without a provider throws `[typedintl] Missing <IntlProvider>`.

### Register the instance once

If the app has a single instance, augment the `Register` interface instead of passing generics. The unbound hooks and `T` then take their catalog, locales and syntax from it. See [Type safety](../guides/type-safety.md#registering-one-instance).

## Testing components

Build a throwaway instance with `createTestIntl` and wrap the component with `createReactIntl(testIntl).IntlProvider`. Assert on `testIntl.missing` to catch keys your component asked for that do not exist.
