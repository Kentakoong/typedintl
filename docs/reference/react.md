# `typedintl/providers/react`

React bindings: a provider, hooks and a component over a `createIntl` instance. Works with React 18 and 19 and in any React framework; it is about 1.2 KB gzipped. `react` is an optional peer dependency. Guides: [React](../integrations/react.md), [React with Vite](../integrations/react-vite.md).

```tsx
import {
  IntlProvider,
  useTranslations,
  useLocale,
  useOnLocaleChange,
  useNow,
  T,
  createReactIntl,
} from "typedintl/providers/react";
```

The unbound exports are typed through [`Register`](typedintl.md#types): register your instance once and every hook and `T` is typed with your catalog. `createReactIntl(intl)` is the alternative that binds the same exports to one instance without module augmentation.

## `<IntlProvider>`

```typescript
function IntlProvider(props: IntlProviderProps): ReactNode;
```

| Prop       | Type             | Default                               | Description                                                                                                                                                                                                                                                                                                               |
| ---------- | ---------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intl`     | `IntlInstance`   | required                              | The instance whose translations and locale descendants use.                                                                                                                                                                                                                                                               |
| `locale`   | `TLocale`        | `intl.getLocale()`                    | Controlled locale. When it differs from the instance's, the subtree renders in it from the first render (also on the server and during hydration) and the provider calls `intl.setLocale(locale)` after mount. Load failures are reported, never thrown. A lazily loaded catalog must be loaded before the server render. |
| `now`      | `Date \| number` | none (`useNow()` uses the mount time) | Fixed "current time" returned by `useNow()` (without `updateInterval`). Pass the server's request time to keep relative dates hydration-safe.                                                                                                                                                                             |
| `children` | `ReactNode`      | none                                  | The subtree that can use the hooks.                                                                                                                                                                                                                                                                                       |

A hook called outside a provider throws `[typedintl] Missing <IntlProvider>`.

## Hooks

### `useTranslations`

```typescript
function useTranslations(): ReactTranslationFn<Catalog>;
function useTranslations<const TScope>(namespace: TScope): ReactTranslationFn<Catalog[TScope]>;
function useTranslations(promise: Promise<unknown>): ReactTranslationFn<Catalog>;
function useTranslations<const TScope>(
  namespace: TScope,
  promise: Promise<unknown>,
): ReactTranslationFn<Catalog[TScope]>;
```

Returns the typed `t` for the nearest provider. Pass a `namespace` to scope keys to a catalog subtree. Pass a `promise` (typically `intl.loadNamespace(...)`) to suspend until it settles; this requires React 19's `use`. The function keeps its identity across unrelated re-renders and changes only when its output can change (a locale switch, a namespace loaded), so it is safe in dependency arrays and as a prop to memoized children.

`ReactTranslationFn` is `TranslationFn` with rich-text results rendered as `ReactNode`, so a tag renderer can return JSX.

```tsx
import { createIntl } from "typedintl";
import { createReactIntl } from "typedintl/providers/react";

const en = { cart: { title: "Your cart", terms: "I accept the <link>terms</link>" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });
const { IntlProvider, useTranslations } = createReactIntl(intl);

function Cart() {
  const t = useTranslations("cart");
  return (
    <section>
      <h2>{t("title")}</h2>
      <p>{t("terms", { link: (children) => <a href="/terms">{children}</a> })}</p>
    </section>
  );
}

export const App = () => (
  <IntlProvider>
    <Cart />
  </IntlProvider>
);
```

### `useLocale`

```typescript
function useLocale(): readonly [locale: TLocale, setLocale: (locale: TLocale) => Promise<void>];
```

The active locale and a setter that switches it (loading the catalog if needed). The tuple and the setter are referentially stable until the locale changes.

### `useOnLocaleChange`

```typescript
function useOnLocaleChange(callback: (locale: TLocale) => void): void;
```

Run an effect-like callback after the rendered locale changes (not on mount): update `document.documentElement.lang`, reset a form, report analytics. The latest `callback` is used without re-subscribing.

### `useNow`

```typescript
function useNow(options?: { updateInterval?: number }): Date;
```

The current time for relative-date formatting. Without `updateInterval` it returns the provider's `now` (hydration-safe) or the mount time; with it, the component re-renders every `updateInterval` milliseconds with a fresh `Date`. `0` or omitted disables the timer.

## `<T>`

```typescript
function T(
  props: { id: Key; params?: Params } | { msg: MessageDescriptor; params?: Params },
): ReactNode;
```

Render a message as a component. Use `id` for a catalog key or `msg` for a [descriptor](typedintl.md#msg) (which carries its own params; `params` overrides them). `params` is required exactly when the message has required params, and rich-text renderers go in `params`.

```tsx
import { createIntl } from "typedintl";
import { IntlProvider, T } from "typedintl/providers/react";

const en = { greeting: "Hello {name}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

export const Greeting = () => (
  <IntlProvider intl={intl}>
    <T id="greeting" params={{ name: "Ada" }} />
  </IntlProvider>
);
```

## `createReactIntl(intl)`

```typescript
function createReactIntl<TCatalog, TLocale, TSyntaxId>(
  intl: IntlInstance<TCatalog, TLocale, TSyntaxId>,
): ReactIntl<TCatalog, TLocale, TSyntaxId>;
```

Returns `{ IntlProvider, useTranslations, useLocale, T, useOnLocaleChange, useNow }` typed against `intl`, with `IntlProvider` already bound (no `intl` prop). Use it when you do not want to register the instance globally.

```tsx
import { createIntl } from "typedintl";
import { createReactIntl } from "typedintl/providers/react";

const en = { title: "Hello" } as const;
export const intl = createIntl({ defaultLocale: "en", locales: { en } });
export const { IntlProvider, useTranslations, useLocale, T } = createReactIntl(intl);
```

## Also exported

`IntlContext` (the React context, `IntlContextValue = { intl, now? }`; prefer the hooks), and the types `IntlProviderProps`, `ReactTranslationFn`, `ReactIntl`, `TProps` and `UseNowOptions`.

## Related

- [`typedintl/providers/next`](next.md): the same exports plus server APIs for the App Router
- [Testing components](../guides/testing.md#testing-react-components)
- [Formatting](../guides/formatting.md): `useNow` with relative times
