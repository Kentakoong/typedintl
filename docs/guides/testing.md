# Testing

typedintl is designed so that most mistakes never reach a test: a wrong key or param fails `tsc`. What is left to test is behavior that depends on data: that a translation exists in every locale, that a plural renders the right text, that a component shows the right string for the active locale. This guide covers unit tests, component tests, missing-key assertions, snapshots and the CLI in CI. The examples use Vitest; they work the same under Jest or `node:test`.

## `createTestIntl`

`createTestIntl` takes the same options as `createIntl`, with defaults for everything, and records every missing-translation event in `intl.missing`.

```ts
import { createTestIntl } from "typedintl";
import { expect, it } from "vitest";

it("greets by name", () => {
  const intl = createTestIntl({ locales: { en: { hi: "Hi {name}" } as const } });

  expect(intl.t("hi", { name: "Ada" })).toBe("Hi Ada");
  expect(intl.missing).toEqual([]);
});
```

- With no options you get `{ en: {} }`, a quick way to test code that only needs an instance.
- The first key of `locales` is the default locale unless you pass `defaultLocale`.
- Your own `onMissing` still runs: the recorded events are in addition, not instead.
- Syntax, `fallbackLocale`, `load` and `missing` work as in `createIntl`, so test with the syntax you ship (`syntax: icuSyntax`).

Prefer testing against your real catalogs over inline fixtures, because that also tests the catalogs:

```ts
import { createTestIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";
import { expect, it } from "vitest";

const en = { cart: { items: "{count, plural, =0 {Empty} one {# item} other {# items}}" } } as const;
const pl = {
  cart: {
    items:
      "{count, plural, one {# produkt} few {# produkty} many {# produktów} other {# produktu}}",
  },
};

it.each([
  [0, "Empty"],
  [1, "1 item"],
  [3, "3 items"],
])("renders %i items in English", (count, text) => {
  const intl = createTestIntl({ locales: { en, pl }, syntax: icuSyntax });
  expect(intl.t("cart.items", { count })).toBe(text);
});

it("renders Polish plural categories", async () => {
  const intl = createTestIntl({ locales: { en, pl }, syntax: icuSyntax });
  await intl.setLocale("pl");
  expect(intl.t("cart.items", { count: 2 })).toBe("2 produkty");
  expect(intl.t("cart.items", { count: 5 })).toBe("5 produktów");
});
```

## Asserting that nothing is missing

A missing key does not throw: `t()` returns the key and reports the event ([why](../adr/0004-missing-key-returns-the-key.md)). In tests that is easy to miss, so make it loud. Two patterns:

**Assert on `intl.missing`** after the code under test ran:

```ts
import { createTestIntl } from "typedintl";
import { expect, it } from "vitest";

const en = { greeting: "Hello" } as const;

it("reports a lookup that no locale can serve", () => {
  const intl = createTestIntl({ locales: { en } });

  // @ts-expect-error the key does not exist; this is what a stale JS caller would do
  intl.t("greetting");

  expect(intl.missing).toEqual([{ locale: "en", key: "greetting" }]);
});
```

Events carry `locale`, `key`, and, when relevant, `fallbackLocale` (served from a fallback), `reason: "format-error"` (a malformed message) or `reason: "missing-params"`.

**Throw from `onMissing`** to turn every miss into a failing test. Put it in a shared helper and use it for the whole suite:

```ts
import { createIntl, type CreateIntlOptions } from "typedintl";

export function createStrictIntl<TLocales extends Record<string, object | undefined>>(
  options: CreateIntlOptions<TLocales>,
) {
  return createIntl({
    ...options,
    onMissing: (event) => {
      throw new Error(`[i18n] missing "${event.key}" in ${event.locale}`);
    },
  });
}
```

An `onMissing` that throws propagates out of `t()`. That is intended here and only here: keep it out of production code.

To make a missing key visible in rendered output instead, use `missing`: `missing: ({ key }) => \`⚠${key}⚠\`` shows exactly which string is untranslated in a screenshot or snapshot.

## Testing every locale

Parity between locales is already a compile-time check (`LocaleShape`) and a CLI check (`missing-key`), so a test for it is rarely needed. A useful runtime test is that every locale **renders** a representative message without errors, because ICU syntax errors in a translation are only discovered when formatted:

```ts
import { createTestIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";
import { expect, it } from "vitest";

const locales = {
  en: { inbox: "{count, plural, one {# message} other {# messages}}" },
  fr: { inbox: "{count, plural, one {# message} many {# messages} other {# messages}}" },
} as const;

it.each(Object.keys(locales) as (keyof typeof locales)[])(
  "%s formats without errors",
  async (locale) => {
    const intl = createTestIntl({ locales, syntax: icuSyntax });
    await intl.setLocale(locale);
    intl.t("inbox", { count: 1 });
    intl.t("inbox", { count: 2 });
    expect(intl.missing).toEqual([]); // a "format-error" event would show up here
  },
);
```

`typedintl check` catches the same malformed messages statically (`icu-syntax`), so use whichever fits your pipeline.

## Testing React components

Render the component inside an `IntlProvider` that holds a test instance. `renderToStaticMarkup` needs no extra dependency:

```tsx
import { renderToStaticMarkup } from "react-dom/server";
import { createIntl, createTestIntl } from "typedintl";
import { IntlProvider, createReactIntl } from "typedintl/providers/react";
import { expect, it } from "vitest";

const en = { cart: { title: "Your cart", count: "{n} items" } } as const;

// In your app these come from one shared module (or from `Register`); here the bound hooks
// only supply the types. At runtime they read whichever instance the provider holds.
const { useTranslations } = createReactIntl(createIntl({ defaultLocale: "en", locales: { en } }));

function Cart({ count }: { count: number }) {
  const t = useTranslations("cart");
  return (
    <section>
      <h2>{t("title")}</h2>
      <p>{t("count", { n: count })}</p>
    </section>
  );
}

it("renders the cart", () => {
  const intl = createTestIntl({ locales: { en } });
  const html = renderToStaticMarkup(
    <IntlProvider intl={intl}>
      <Cart count={3} />
    </IntlProvider>,
  );
  expect(html).toBe("<section><h2>Your cart</h2><p>3 items</p></section>");
  expect(intl.missing).toEqual([]);
});
```

With React Testing Library the idea is the same; wrap with a custom `render`:

```jsx
import { render } from "@testing-library/react";
import { createTestIntl } from "typedintl";
import { IntlProvider } from "typedintl/providers/react";
import { en } from "../src/i18n/catalogs";

export function renderWithIntl(ui, { locale = "en" } = {}) {
  const intl = createTestIntl({ locales: { en }, defaultLocale: locale });
  return { intl, ...render(<IntlProvider intl={intl}>{ui}</IntlProvider>) };
}
```

Then `const { intl } = renderWithIntl(<Cart />)`, query by the translated text (`screen.getByText("Your cart")`) and finish with `expect(intl.missing).toEqual([])`. Querying by the visible text keeps the test honest about what users see; reading `en.cart.title` in the assertion keeps it from breaking when copy changes.

Switching the locale in a test is `await act(() => intl.setLocale("fr"))`: the provider subscribes to the instance, so the tree re-renders.

### Components that use `useNow`

Pass a fixed `now` so relative times do not depend on the clock:

```tsx
import { renderToStaticMarkup } from "react-dom/server";
import { createTestIntl } from "typedintl";
import { createIntlFormatters } from "typedintl/intl";
import { IntlProvider, useNow } from "typedintl/providers/react";
import { expect, it } from "vitest";

function Age({ since }: { since: Date }) {
  const now = useNow();
  return <span>{createIntlFormatters({ locale: "en-US", now }).relativeTime(since)}</span>;
}

it("is deterministic", () => {
  const intl = createTestIntl();
  const html = renderToStaticMarkup(
    <IntlProvider intl={intl} now={new Date("2026-06-01T12:00:00Z")}>
      <Age since={new Date("2026-05-29T12:00:00Z")} />
    </IntlProvider>,
  );
  expect(html).toBe("<span>3 days ago</span>");
});
```

## Testing server code

Locale detection takes a standard `Request`, so no HTTP server is needed:

```ts
import { detectLocaleDetails } from "typedintl/server";
import { expect, it } from "vitest";

const config = { locales: ["en", "fr"], defaultLocale: "en" } as const;

it("prefers the cookie over Accept-Language", () => {
  const request = new Request("https://example.com/", {
    headers: { cookie: "locale=fr", "accept-language": "en" },
  });
  expect(detectLocaleDetails(request, config)).toEqual({ locale: "fr", source: "cookie" });
});

it("falls back to the default", () => {
  const request = new Request("https://example.com/", { headers: { "accept-language": "de" } });
  expect(detectLocaleDetails(request, config)).toEqual({ locale: "en", source: "default" });
});
```

For code that reads the request locale with `getRequestLocale()`, run it inside `runWithLocale("fr", () => ...)`. For a Hono or Express app, call the app with a `Request` and assert on the response body and headers (`Content-Language`, `Vary`); [Node servers](../integrations/node-servers.md#checks-and-tests) shows the full example. Translated API errors are tested with `createErrorResolver` the same way: feed it the raw wire payload, assert on `resolve(...).message`.

## Snapshots

- **Snapshot output, not catalogs.** A snapshot of a whole catalog changes whenever a translator edits copy and tells you nothing. Snapshot a rendered component or one formatted message in a fixed locale.
- **Keep snapshots inline and small.** `expect(html).toMatchInlineSnapshot()` of one component beats a file with fifty.
- **Pin the clock and the time zone.** Snapshots with relative times or dates break overnight. Pass `now` and `timeZone` to `createIntlFormatters` and `IntlProvider`, as above.
- **Expect Intl differences.** Node versions ship different CLDR data, so abbreviations and spacing in compact numbers, long dates and lists can change between versions. Do not snapshot those across engines; assert on `toContain` or on the pieces you control.
- **Snapshot the locale you are testing, not all of them.** One snapshot per locale per component is a maintenance cost; reserve it for components with locale-dependent layout (RTL, long German words).

## Type-level tests

Because the guarantees are in the types, test them with `expectTypeOf` or `@ts-expect-error`. Vitest runs `*.test-d.ts` files with `vitest --typecheck`:

```ts
import { createIntl } from "typedintl";
import { describe, expectTypeOf, it } from "vitest";

const en = { greeting: "Hello {name}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

describe("catalog types", () => {
  it("requires params", () => {
    // @ts-expect-error name is required
    intl.t("greeting");
    expectTypeOf(intl.t("greeting", { name: "Ada" })).toBeString();
  });
});
```

## The CLI in CI

`typedintl check` is the cheapest test of all: it fails on a key used in code but missing from the default catalog, a missing translation, a placeholder mismatch between locales, a missing plural category and invalid ICU, with no test code.

```bash
pnpm exec typedintl check --format github   # annotations on the pull request
pnpm exec typedintl compile --check         # if you precompile ICU messages
```

Run both next to `tsc` and your unit tests; the exit code is `0` on success, `1` for findings and `2` for a usage error (see [CLI reference](../reference/cli.md#exit-codes)). For a ready-made workflow, SARIF upload and a GitHub Action, see [CI](../tooling/ci.md).

## A suggested split

| What                                                         | Where it is caught                           |
| ------------------------------------------------------------ | -------------------------------------------- |
| Wrong key, missing or extra param, wrong param type          | `tsc`                                        |
| Locale missing a key (`LocaleShape`)                         | `tsc`                                        |
| Missing key in JSON catalogs, placeholder mismatch, plurals  | `typedintl check`                            |
| Malformed ICU in a translation                               | `typedintl check`, or a render test          |
| Right text for a count, a locale or a component              | unit and component tests                     |
| Stale precompiled ICU file                                   | `typedintl compile --check`                  |
| Missing key reached at runtime (dynamic key, loaded catalog) | `onMissing` in logs, `intl.missing` in tests |
