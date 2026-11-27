# `typedintl/intl`

Locale-bound formatters over a bounded cache of `Intl` objects. Framework independent; about 2 KB gzipped. Guide: [Formatting dates, numbers and lists](../guides/formatting.md).

```ts
import { createIntlFormatters, type IntlFormatters } from "typedintl/intl";
```

| Export                                                                                                                                                          | Purpose                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [`createIntlFormatters`](#createintlformattersconfig)                                                                                                           | Create formatters bound to one locale.                                    |
| [`IntlFormatters`](#intlformatters), [`IntlFormattersConfig`](#createintlformattersconfig), [`PlainDateInput`](#plaindateinput)                                 | Types.                                                                    |
| [`getNumberFormat`](#cached-intl-constructors), `getDateTimeFormat`, `getRelativeTimeFormat`, `getListFormat`, `getDisplayNames`, `getCollator`, `getSegmenter` | Cached `Intl.*` instances.                                                |
| `createBoundedCache`, `BoundedCache`                                                                                                                            | The LRU cache type behind them. Internal plumbing, not covered by semver. |

## `createIntlFormatters(config)`

```typescript
function createIntlFormatters(config: IntlFormattersConfig): IntlFormatters;
```

| Option            | Type                                     | Default                                         | Description                                                                                               |
| ----------------- | ---------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `locale`          | `string`                                 | required                                        | BCP 47 locale all formatters are bound to, e.g. `"en-US"`.                                                |
| `timeZone`        | `string`                                 | system zone for `datetime`, UTC for `plainDate` | IANA time zone for `datetime` and for `Date`/epoch inputs of `plainDate`.                                 |
| `now`             | `Date \| number \| () => Date \| number` | `Date.now()`                                    | Clock for `datetime()` and the `Date` form of `relativeTime()`. A fixed value makes output deterministic. |
| `calendar`        | `string`                                 | `"gregory"`                                     | Calendar system for date formatting.                                                                      |
| `numberingSystem` | `string`                                 | `"latn"`                                        | Numbering system for numbers, dates and relative times. The default keeps Western digits in every locale. |
| `cacheSize`       | `number`                                 | `256`                                           | Maximum cached `Intl` instances per formatter set; `0` disables caching.                                  |

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({ locale: "en-US", timeZone: "UTC" });
fmt.plainDate("2025-01-31"); // "Jan 31, 2025"
fmt.money(1999, "USD"); // "$19.99"
```

## `IntlFormatters`

| Member                                    | Signature                                                                                                | Description                                                                                                                                                                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locale`                                  | `string`                                                                                                 | The bound locale.                                                                                                                                                                                                                                                   |
| `cache`                                   | `BoundedCache<object>`                                                                                   | The isolated cache holding this instance's `Intl` objects.                                                                                                                                                                                                          |
| `plainDate(date, options?)`               | `(date: PlainDateInput, options?: Omit<Intl.DateTimeFormatOptions, "timeZone">) => string`               | Format a calendar date. `YYYY-MM-DD` strings are never shifted across time zones; `Date`/epoch inputs are read in `timeZone` (UTC when unset). Default `dateStyle: "medium"`. Throws `RangeError` for a string that is not a real calendar date.                    |
| `datetime(date?, options?)`               | `(date?: Date \| number \| string, options?: Intl.DateTimeFormatOptions) => string`                      | Format a date and time. `date` defaults to `now`. Default `dateStyle: "medium"`, `timeStyle: "short"`. A format field in `options` (`month`, ...) replaces the default style; `timeZone`, `hour12`, `hourCycle`, `calendar` and `numberingSystem` only override it. |
| `number(value, options?)`                 | `(value: number, options?: Intl.NumberFormatOptions) => string`                                          | Format a number. Never prints `-0`; `signDisplay` defaults to `"negative"`.                                                                                                                                                                                         |
| `money(minorUnits, currency, options?)`   | `(minorUnits: number, currency: string, options?: Intl.NumberFormatOptions) => string`                   | Format an amount in minor units (`1999` is 19.99 USD) as currency. The divisor comes from the currency's fraction digits (JPY has none).                                                                                                                            |
| `relativeTime(value, unit, options?)`     | `(value: number, unit: Intl.RelativeTimeFormatUnit, options?: Intl.RelativeTimeFormatOptions) => string` | Format a signed amount and unit, e.g. `(-3, "day")` is "3 days ago".                                                                                                                                                                                                |
| `relativeTime(date, options?)`            | `(date: Date \| number, options?: Intl.RelativeTimeFormatOptions) => string`                             | Format the distance between `now` and `date`, rounding first and then choosing the largest fitting unit (month = 30 days, year = 365 days).                                                                                                                         |
| `formatList(items, options?)`             | `(items: Iterable<string>, options?: Intl.ListFormatOptions) => string`                                  | Join items with locale list punctuation: "a, b, and c".                                                                                                                                                                                                             |
| `displayName(code, options)`              | `(code: string, options: Intl.DisplayNamesOptions) => string \| undefined`                               | Localized name of a region, language, currency, ... (`type` is required). `undefined` when unknown.                                                                                                                                                                 |
| `createCollator(options?)`                | `(options?: Intl.CollatorOptions) => Intl.Collator`                                                      | A cached collator. Defaults to `{ numeric: true, sensitivity: "base" }`; your options override those defaults.                                                                                                                                                      |
| `graphemeLength(text)`                    | `(text: string) => number`                                                                               | Count user-perceived characters (emoji and combining marks count once).                                                                                                                                                                                             |
| `truncateGraphemes(text, max, ellipsis?)` | `(text: string, maxGraphemes: number, ellipsis?: string) => string`                                      | Truncate without splitting a grapheme cluster. The ellipsis (default `""`) counts toward `max` and is dropped when it would leave no room for content.                                                                                                              |

### `PlainDateInput`

```typescript
type PlainDateInput =
  | Date
  | number
  | `${number}-${number}-${number}`
  | (string & NonNullable<unknown>);
```

A `Date`, an epoch in milliseconds, or a `YYYY-MM-DD` string.

### Cached `Intl` constructors

```typescript
function getNumberFormat(
  locale: Intl.LocalesArgument,
  options?: Intl.NumberFormatOptions,
  cache?: BoundedCache<object>,
): Intl.NumberFormat;
```

`getDateTimeFormat`, `getRelativeTimeFormat`, `getListFormat`, `getDisplayNames` (options required), `getCollator` and `getSegmenter` have the same shape. Constructing an `Intl` object is expensive; these return a shared instance per locale and options from a bounded LRU cache (module-level by default, or the `cache` you pass). Treat the options object as immutable once passed: an unchanged object is recognized by identity, a mutated one may return a formatter built from its old contents.

```ts
import { getNumberFormat } from "typedintl/intl";

getNumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(19.99); // "19,99 €"
```

## Related

- [Formatting guide](../guides/formatting.md): examples for every formatter
- [`typedintl/errors`](errors.md#param-formatters): `money`, `bytes`, `duration` and others as param formatters
