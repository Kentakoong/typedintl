export interface BoundedCache<V> {
  get(key: string): V | undefined;
  get(key: string, create: () => V): V;
  set(key: string, value: V): V;
  has(key: string): boolean;
  clear(): void;
  readonly size: number;
}

/** Create a bounded LRU Map cache (default 256 entries). */
export function createBoundedCache<V = unknown>(maxSize = 256): BoundedCache<V> {
  const m = new Map<string, V>();
  const set = (k: string, v: V): V => {
    if (maxSize > 0) {
      m.delete(k);
      if (m.size >= maxSize) m.delete(m.keys().next().value as string);
      m.set(k, v);
    }
    return v;
  };
  return {
    get: ((k: string, f?: () => V) =>
      m.has(k) ? set(k, m.get(k) as V) : f && set(k, f())) as BoundedCache<V>["get"],
    set,
    has: (k) => m.has(k),
    clear: () => m.clear(),
    get size() {
      return m.size;
    },
  };
}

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
