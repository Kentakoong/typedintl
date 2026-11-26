import { createBoundedCache, type BoundedCache } from "@typedintl/shared";

export { createBoundedCache, type BoundedCache };

const pool = createBoundedCache<object>();

function getIntl<O, R extends object>(
  Ctor: new (locale: Intl.LocalesArgument, options: O) => R,
  locale: Intl.LocalesArgument,
  options: O,
  cache: BoundedCache<object> = pool,
): R {
  const k = `${Ctor.name}\0${locale as string}${options ? JSON.stringify(options, Object.keys(options).toSorted()) : ""}`;
  return cache.get(k, () => new Ctor(locale, options)) as R;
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
