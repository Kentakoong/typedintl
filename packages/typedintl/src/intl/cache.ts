import { createBoundedCache, DEFAULT_CACHE_SIZE, type BoundedCache } from "@typedintl/shared";

export { createBoundedCache, type BoundedCache };

/** Shared cache used when callers do not pass their own. */
const pool = /*#__PURE__*/ createBoundedCache<object>();

/** Separates the constructor name from the locale/options parts of a cache key; cannot occur in either. */
const KEY_SEPARATOR = "\0";

function formatLocaleKey(locale: Intl.LocalesArgument): string {
  if (typeof locale === "string") return locale;
  if (Array.isArray(locale)) return locale.map(String).join(",");
  return String(locale);
}

type IdentityTier = WeakMap<object, Map<string, object>>;

/**
 * Identity tier: `cache -> constructor -> options object -> locale key -> instance`,
 * checked before serializing options. Options objects are treated as immutable once
 * passed; mutating one after use may return a formatter built from its old contents.
 */
const byIdentity = new WeakMap<BoundedCache<object>, Map<object, IdentityTier>>();
/** Stands in for `undefined` options in the identity tier. */
const NO_OPTIONS = {};
/**
 * Most locales remembered per options object. A long-lived (hoisted) options object,
 * including `NO_OPTIONS`, would otherwise grow without bound under arbitrary locales.
 * Eviction is FIFO on insert so the hit path stays a plain `Map#get`; an evicted hot
 * entry is still served by the string tier and re-remembered.
 */
const IDENTITY_LOCALES_PER_OPTIONS = DEFAULT_CACHE_SIZE;
/**
 * Last options object served from the string tier. Identities are remembered on
 * creation or on a repeat string hit only, so one-off inline objects never pay
 * for a `WeakMap#set`.
 */
let lastStringHit: object | undefined;

/** Where an instance lives in the identity tier. */
interface IdentityKey {
  readonly cache: BoundedCache<object>;
  readonly ctor: object;
  readonly options: object;
  readonly locale: string;
}

const lookupIdentity = ({ cache, ctor, options, locale }: IdentityKey): unknown =>
  byIdentity.get(cache)?.get(ctor)?.get(options)?.get(locale);

const rememberIdentity = (key: IdentityKey, instance: object): void => {
  let ctorMap = byIdentity.get(key.cache);
  if (ctorMap === undefined) {
    ctorMap = new Map<object, IdentityTier>();
    byIdentity.set(key.cache, ctorMap);
  }
  let optsMap = ctorMap.get(key.ctor);
  if (optsMap === undefined) {
    optsMap = new WeakMap();
    ctorMap.set(key.ctor, optsMap);
  }
  let localeMap = optsMap.get(key.options);
  if (localeMap === undefined) {
    localeMap = new Map<string, object>();
    optsMap.set(key.options, localeMap);
  } else if (localeMap.size >= IDENTITY_LOCALES_PER_OPTIONS && !localeMap.has(key.locale)) {
    const oldest = localeMap.keys().next();
    if (oldest.done !== true) localeMap.delete(oldest.value);
  }
  localeMap.set(key.locale, instance);
};

/**
 * Number of locales the identity tier remembers for one cache, constructor and options object.
 * Exposed for tests; not part of the public API.
 *
 * @internal
 * @param cache - Cache passed to the getter.
 * @param ctor - `Intl.*` constructor.
 * @param options - Options object passed to the getter (`undefined` for none).
 * @returns Remembered locale count.
 */
export const identityTierSize = (
  cache: BoundedCache<object>,
  ctor: object,
  options?: object,
): number =>
  byIdentity
    .get(cache)
    ?.get(ctor)
    ?.get(options ?? NO_OPTIONS)?.size ?? 0;

/**
 * Returns a cached `Intl.*` instance for a constructor, locale and options.
 * Lookup tries object identity first (no serialization), then a stable string key.
 */
function getIntl<TOptions extends object | undefined, TInstance extends object>(
  Ctor: new (locale: Intl.LocalesArgument, options: TOptions) => TInstance,
  locale: Intl.LocalesArgument,
  options: TOptions,
  cache: BoundedCache<object> = pool,
): TInstance {
  const localeKey = formatLocaleKey(locale);
  const identity: IdentityKey = {
    cache,
    ctor: Ctor,
    options: options ?? NO_OPTIONS,
    locale: localeKey,
  };
  const fast = lookupIdentity(identity);
  if (fast instanceof Ctor) return fast;

  const optsKey =
    options === undefined ? "" : JSON.stringify(options, Object.keys(options).toSorted());
  const cacheKey = `${Ctor.name}${KEY_SEPARATOR}${localeKey}${optsKey}`;
  const hit = cache.get(cacheKey);
  let inst: TInstance;
  let remember = true;
  if (hit instanceof Ctor) {
    inst = hit;
    remember = options === undefined || lastStringHit === options;
    lastStringHit = options;
  } else {
    inst = new Ctor(locale, options);
    cache.set(cacheKey, inst);
  }
  // Only remember identities while the bounded cache actually retains entries (cacheSize > 0).
  if (remember && cache.has(cacheKey)) rememberIdentity(identity, inst);
  return inst;
}

/**
 * Get a cached Intl.DateTimeFormat instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getDateTimeFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions,
  cache?: BoundedCache<object>,
): Intl.DateTimeFormat => getIntl(Intl.DateTimeFormat, locale, options, cache);

/**
 * Get a cached Intl.NumberFormat instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getNumberFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.NumberFormatOptions,
  cache?: BoundedCache<object>,
): Intl.NumberFormat => getIntl(Intl.NumberFormat, locale, options, cache);

/**
 * Get a cached Intl.RelativeTimeFormat instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getRelativeTimeFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.RelativeTimeFormatOptions,
  cache?: BoundedCache<object>,
): Intl.RelativeTimeFormat => getIntl(Intl.RelativeTimeFormat, locale, options, cache);

/**
 * Get a cached Intl.ListFormat instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getListFormat = (
  locale: Intl.LocalesArgument,
  options?: Intl.ListFormatOptions,
  cache?: BoundedCache<object>,
): Intl.ListFormat => getIntl(Intl.ListFormat, locale, options, cache);

/**
 * Get a cached Intl.DisplayNames instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getDisplayNames = (
  locale: Intl.LocalesArgument,
  options: Intl.DisplayNamesOptions,
  cache?: BoundedCache<object>,
): Intl.DisplayNames => getIntl(Intl.DisplayNames, locale, options, cache);

/**
 * Get a cached Intl.Collator instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getCollator = (
  locale: Intl.LocalesArgument,
  options?: Intl.CollatorOptions,
  cache?: BoundedCache<object>,
): Intl.Collator => getIntl(Intl.Collator, locale, options, cache);

/**
 * Get a cached Intl.Segmenter instance.
 *
 * @param locale - Locale or locale list passed to the constructor.
 * @param options - Constructor options; treat as immutable once passed.
 * @param cache - Cache to use.
 * @returns A shared instance for this locale and options.
 * @default cache A module-level shared cache
 */
export const getSegmenter = (
  locale: Intl.LocalesArgument,
  options?: Intl.SegmenterOptions,
  cache?: BoundedCache<object>,
): Intl.Segmenter => getIntl(Intl.Segmenter, locale, options, cache);
