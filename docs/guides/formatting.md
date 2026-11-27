# Formatting dates, numbers and lists

typedintl formats values in two places. **Inside a message**, ICU arguments (`{amount, number}`, `{when, date}`, `{count, plural, ...}`) are formatted for the active locale and checked at compile time. **Outside a message**, `typedintl/intl` gives you locale-bound formatters for the values that do not belong in a translation: table cells, chart labels, "3 days ago" next to a comment.

Both are thin layers over the platform's `Intl` objects, so the output depends on your runtime's CLDR data. The examples below show Node 22 output; another engine can differ in small details (spacing, abbreviations).

## Inside messages (ICU)

Use [`icuSyntax`](message-syntax.md#icu-messageformat) and put the formatting in the message. The translator then controls the format per locale.

```ts
import { createIntl, type LocaleShape } from "typedintl";
import { createICUSyntax } from "typedintl/syntax/icu";

const en = {
  cart: "{count, plural, =0 {Your cart is empty} one {# item} other {# items}}",
  total: "Total {amount, number, ::currency/USD}",
  progress: "{done, number, percent} complete",
  published: "Published {when, date, long}",
  followers: "{n, number, compact} followers",
  rank: "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
  price: "{amount, number, usd}",
} as const;

const de: LocaleShape<typeof en> = {
  cart: "{count, plural, =0 {Dein Warenkorb ist leer} one {# Artikel} other {# Artikel}}",
  total: "Summe {amount, number, ::currency/EUR}",
  progress: "{done, number, percent} abgeschlossen",
  published: "Veröffentlicht am {when, date, long}",
  followers: "{n, number, compact} Follower",
  rank: "{place}.",
  price: "{amount, number, usd}",
};

const intl = createIntl({
  defaultLocale: "en",
  locales: { en, de },
  syntax: createICUSyntax({
    // Named styles you can reference from any message: {amount, number, usd}.
    styles: { number: { usd: { style: "currency", currency: "USD" } } },
  }),
});

intl.t("cart", { count: 0 }); // "Your cart is empty"
intl.t("total", { amount: 19.99 }); // "Total $19.99"
intl.t("progress", { done: 0.4 }); // "40% complete"
intl.t("published", { when: new Date("2026-01-31T12:00:00Z") }); // "Published January 31, 2026"
intl.t("followers", { n: 12_345 }); // "12K followers"
intl.t("rank", { place: 22 }); // "22nd"
intl.t("price", { amount: 5 }); // "$5.00"

await intl.setLocale("de");
intl.t("total", { amount: 19.99 }); // "Summe 19,99 €"
```

What to know:

- **Argument types are checked.** `{amount, number}` requires a `number`, `{when, date}` a `Date` or a timestamp, `{count, plural, ...}` a `number`. Passing `"19.99"` is a type error.
- **Styles.** `number`: `integer`, `percent`, `decimal`, `scientific`, `compact`, or an ICU number skeleton such as `::currency/USD` or `::percent scale/100`. `date` and `time`: `short`, `medium`, `long`, `full`. Add your own with `styles.number`, `styles.date` and `styles.time`.
- **Time zones.** ICU `date` and `time` arguments use the runtime's time zone. When the time zone matters (a server that renders for users elsewhere), format the value yourself with `typedintl/intl` and pass the string in, as shown [below](#combining-both).
- **Currency amounts** in a message are major units (`19.99`). `money()` from `typedintl/intl` takes minor units (`1999`), which is how most APIs and databases store prices.

## Plurals per locale

Every locale has its own plural categories, and each message must supply the ones its locale needs. Polish distinguishes `one`, `few`, `many` and `other`; English only `one` and `other`; Japanese only `other`.

```ts
import { createIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { cart: "{count, plural, one {# item} other {# items}}" } as const;
const pl = {
  cart: "{count, plural, one {# produkt} few {# produkty} many {# produktów} other {# produktu}}",
};

const intl = createIntl({ defaultLocale: "en", locales: { en, pl }, syntax: icuSyntax });

await intl.setLocale("pl");
intl.t("cart", { count: 1 }); // "1 produkt"
intl.t("cart", { count: 2 }); // "2 produkty"
intl.t("cart", { count: 5 }); // "5 produktów"
intl.t("cart", { count: 22 }); // "22 produkty"
```

`typedintl check` reports a missing category per locale (rule `plural-completeness`), so a Polish translator who forgets `few` fails CI rather than showing "2 produktów" to users. The categories per language are listed in [Message syntax](message-syntax.md#plurals-per-locale). `=0 {...}` matches exactly zero in every language, which is the clean way to write "empty" states.

## Outside messages: `typedintl/intl`

`createIntlFormatters` returns formatters bound to one locale. Each instance has its own bounded cache of `Intl` objects (`cacheSize`, default 256), so creating them per request is cheap and never leaks memory.

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({
  locale: "en-US",
  timeZone: "UTC",
  now: new Date("2026-06-01T12:00:00Z"),
});
```

Passing a fixed `now` makes relative times deterministic, which matters for tests and for server rendering (see [SSR](#server-rendering-and-hydration)). Without it the formatters read `Date.now()`.

### Numbers and currency

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({ locale: "en-US" });
const de = createIntlFormatters({ locale: "de-DE" });

fmt.number(1_234_567.891); // "1,234,567.891"
de.number(1_234_567.891); // "1.234.567,891"
fmt.number(0.256, { style: "percent" }); // "26%"
fmt.number(1_234_567, { notation: "compact" }); // "1.2M"
fmt.number(12, { style: "unit", unit: "kilometer-per-hour" }); // "12 km/h"

// Amounts in minor units (cents). The currency decides the number of decimals.
fmt.money(1999, "USD"); // "$19.99"
fmt.money(1999, "JPY"); // "¥1,999"
de.money(1999, "EUR"); // "19,99 €"
fmt.money(1999, "EUR", { currencyDisplay: "name" }); // "19.99 euros"
```

`number()` never prints `-0`, and `money()` divides by the currency's own fraction digits (two for USD, none for JPY), so you never hard-code `/ 100`. The numbering system defaults to `"latn"` (Western digits) even for locales such as `ar-EG`; pass `numberingSystem: "arab"` to opt into native digits.

### Dates and times

`plainDate` is for calendar dates with no time (a birthday, a due date, a booking day). A `YYYY-MM-DD` string is **never shifted across time zones**, which is the classic off-by-one-day bug of `new Date("2026-01-31").toLocaleDateString()` in a western time zone. `datetime` is for instants and respects the configured time zone.

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({ locale: "en-US", timeZone: "UTC" });

fmt.plainDate("2026-01-31"); // "Jan 31, 2026"
fmt.plainDate("2026-01-31", { dateStyle: "full" }); // "Saturday, January 31, 2026"
fmt.plainDate("2026-01-31", { month: "long", day: "numeric" }); // "January 31"

const instant = new Date("2026-06-01T15:30:00Z");
fmt.datetime(instant); // "Jun 1, 2026, 3:30 PM"
// A per-call time zone overrides the configured one.
fmt.datetime(instant, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bangkok" }); // "6/1/26, 10:30 PM"

fmt.plainDate("2026-02-31"); // throws RangeError: not a real calendar date
```

Options that name a field (`month`, `day`, ...) replace the default `dateStyle`; options such as `timeZone`, `hour12` and `hourCycle` only override it.

### Relative time

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({
  locale: "en-US",
  now: new Date("2026-06-01T12:00:00Z"),
});

// From a date: the best unit is chosen after rounding.
fmt.relativeTime(new Date("2026-06-01T14:00:00Z")); // "in 2 hours"
fmt.relativeTime(new Date("2026-05-29T12:00:00Z")); // "3 days ago"

// From an explicit amount and unit.
fmt.relativeTime(-3, "day"); // "3 days ago"
fmt.relativeTime(-1, "day", { numeric: "auto" }); // "yesterday"
```

### Lists, names and sorting

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({ locale: "en-US" });
const de = createIntlFormatters({ locale: "de-DE" });

fmt.formatList(["a", "b", "c"]); // "a, b, and c"
fmt.formatList(["a", "b", "c"], { type: "disjunction" }); // "a, b, or c"
de.formatList(["a", "b", "c"]); // "a, b und c"

fmt.displayName("TH", { type: "region" }); // "Thailand"
fmt.displayName("fr", { type: "language" }); // "French"
fmt.displayName("THB", { type: "currency" }); // "Thai Baht"

// Natural sort order for the locale; numbers compare as numbers by default.
["item10", "item2"].sort(fmt.createCollator().compare); // ["item2", "item10"]

fmt.graphemeLength("Hi 👩‍👩‍👧"); // 4, not 8
fmt.truncateGraphemes("Hello 👩‍👩‍👧 world", 9, "…"); // never splits the emoji
```

## Rich text

Tags in a message become typed renderers, so a link or a bold run stays inside the translation instead of being glued together from fragments. ICU and the default syntax both support them:

```ts
import { createIntl } from "typedintl";

const en = { terms: "I accept the <link>terms</link> and <b>privacy policy</b>." } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

intl.t("terms", {
  link: (children) => `<a href="/terms">${children}</a>`,
  b: (children) => `<strong>${children}</strong>`,
});
// "I accept the <a href="/terms">terms</a> and <strong>privacy policy</strong>."
```

Return strings and you get a string; return objects and you get a list of parts (see [Rich text](message-syntax.md#rich-text)). In React, `t()` returns a `ReactNode`, so renderers can return JSX directly (see [React](../integrations/react.md)). Escape user-provided values yourself when you build HTML strings.

## Combining both

When a message needs a value that only `Intl` options can produce (a specific time zone, a relative time), format it first and pass the string as a parameter:

```ts
import { createIntl } from "typedintl";
import { createIntlFormatters } from "typedintl/intl";

const en = { updated: "Updated {when}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

const fmt = createIntlFormatters({ locale: intl.getLocale(), timeZone: "Asia/Bangkok" });
intl.t("updated", {
  when: fmt.datetime(new Date("2026-06-01T15:30:00Z")),
}); // "Updated Jun 1, 2026, 10:30 PM"
```

In React, create the formatters once per locale:

```tsx
import { useMemo } from "react";
import { createIntlFormatters } from "typedintl/intl";
import { useLocale, useNow } from "typedintl/providers/react";

export function RelativeTime({ date }: { date: Date }) {
  const [locale] = useLocale();
  const now = useNow({ updateInterval: 60_000 });
  const fmt = useMemo(() => createIntlFormatters({ locale, now }), [locale, now]);
  return <time dateTime={date.toISOString()}>{fmt.relativeTime(date)}</time>;
}
```

## Server rendering and hydration

A relative time such as "in 2 hours" differs between the server render and the browser's first render unless both use the same clock. Pass one fixed `now` to both: on the server `<IntlProvider now={Date.now()}>`, and read it with `useNow()` (without `updateInterval`) in components. The same applies to a time zone: use an explicit `timeZone` option instead of the system zone when the server and the user might disagree. See [SSR and hydration](../integrations/nextjs.md#ssr-and-hydration).

## Related

- [Message syntax](message-syntax.md): ICU, i18next and simple syntax, plurals, rich text
- [`typedintl/intl` reference](../reference/intl.md): every formatter and option
- [Error messages](../integrations/api-errors.md#formatting-params): `money`, `bytes`, `duration` and friends as param formatters for translated API errors
