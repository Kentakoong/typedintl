import { createBoundedCache, type BoundedCache } from "@typedintl/shared";

export { createBoundedCache, type BoundedCache };

const pool = createBoundedCache<object>();

function formatLocaleKey(locale: Intl.LocalesArgument): string {
  if (typeof locale === "string") return locale;
  if (Array.isArray(locale)) return locale.map(String).join(",");
  return String(locale);
}

function getIntl<O extends object | undefined, R extends object>(
  Ctor: new (locale: Intl.LocalesArgument, options: O) => R,
  locale: Intl.LocalesArgument,
  options: O,
  cache: BoundedCache<object> = pool,
): R {
  const optsKey =
    options === undefined ? "" : JSON.stringify(options, Object.keys(options).toSorted());
  const k = `${Ctor.name}\0${formatLocaleKey(locale)}${optsKey}`;
  const hit = cache.get(k);
  if (hit instanceof Ctor) return hit;
  const created = new Ctor(locale, options);
  cache.set(k, created);
  return created;
}

export const getDateTimeFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions,
  cache?: BoundedCache<object>,
): Intl.DateTimeFormat => getIntl(Intl.DateTimeFormat, locale, options, cache);

export const getNumberFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.NumberFormatOptions,
  cache?: BoundedCache<object>,
): Intl.NumberFormat => getIntl(Intl.NumberFormat, locale, options, cache);

export const getRelativeTimeFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.RelativeTimeFormatOptions,
  cache?: BoundedCache<object>,
): Intl.RelativeTimeFormat => getIntl(Intl.RelativeTimeFormat, locale, options, cache);

export const getListFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.ListFormatOptions,
  cache?: BoundedCache<object>,
): Intl.ListFormat => getIntl(Intl.ListFormat, locale, options, cache);

export const getDisplayNames = (
  locale: Intl.LocalesArgument,
  options: Intl.DisplayNamesOptions,
  cache?: BoundedCache<object>,
): Intl.DisplayNames => getIntl(Intl.DisplayNames, locale, options, cache);

export const getCollator = (
  locale: Intl.LocalesArgument,
  options?: Intl.CollatorOptions,
  cache?: BoundedCache<object>,
): Intl.Collator => getIntl(Intl.Collator, locale, options, cache);

export const getSegmenter = (
  locale: Intl.LocalesArgument,
  options?: Intl.SegmenterOptions,
  cache?: BoundedCache<object>,
): Intl.Segmenter => getIntl(Intl.Segmenter, locale, options, cache);
