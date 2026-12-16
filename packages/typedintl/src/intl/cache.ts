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

/** One cache's identity tier, and the cache's `clears` count it was built at. */
interface CacheTier {
  readonly clears: number | undefined;
  readonly ctors: Map<object, IdentityTier>;
}

/**
 * Identity tier: `cache -> constructor -> options object -> locale key -> instance`,
 * checked before serializing options. Options objects are treated as immutable once
 * passed. In development a mutated one is detected (warned about once) and served a
 * formatter built from its new contents; production skips the check, so it may get a
 * formatter built from its old contents. `cache.clear()` drops a cache's identity tier.
 */
const byIdentity = new WeakMap<BoundedCache<object>, CacheTier>();
/**
 * Development only: the own entries of the options object a locale map was made for. Shallow, as
 * `Intl` options are.
 */
const snapshots = /*#__PURE__*/ new WeakMap<
  Map<string, object>,
  readonly (readonly [string, unknown])[]
>();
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
/** Whether the mutated-options warning was printed (development only, once per process). */
let warnedMutation = false;

/** Where an instance lives in the identity tier. */
interface IdentityKey {
  readonly cache: BoundedCache<object>;
  readonly ctor: object;
  readonly options: object;
  readonly locale: string;
}

/** A cache's identity tier for a constructor; none once the cache was cleared since it was built. */
const tierOf = (cache: BoundedCache<object>, ctor: object): IdentityTier | undefined => {
  const tier = byIdentity.get(cache);
  return tier !== undefined && tier.clears === cache.clears ? tier.ctors.get(ctor) : undefined;
};

/** Whether `options` still holds exactly the own entries of `snapshot` (no allocation). */
const unchanged = (
  snapshot: readonly (readonly [string, unknown])[] | undefined,
  options: object,
): boolean => {
  if (snapshot === undefined) return true;
  let count = 0;
  for (const key in options) if (Object.hasOwn(options, key)) count++;
  if (count !== snapshot.length) return false;
  for (const [key, value] of snapshot) {
    if (!Object.hasOwn(options, key) || !Object.is(Reflect.get(options, key), value)) return false;
  }
  return true;
};

const lookupIdentity = (key: IdentityKey, options: object | undefined): unknown => {
  const tier = tierOf(key.cache, key.ctor);
  const locales = tier?.get(key.options);
  if (locales === undefined) return undefined;
  // Inline so production bundles fold the check away.
  if (
    typeof process !== "undefined" &&
    process.env.NODE_ENV !== "production" &&
    options !== undefined &&
    !unchanged(snapshots.get(locales), options)
  ) {
    tier?.delete(key.options);
    if (!warnedMutation) {
      warnedMutation = true;
      console.warn(
        "[typedintl] A formatter options object was changed after it was passed to a get*Format getter. Pass a new object instead: production builds do not check, and may return a formatter built from its old contents.",
      );
    }
    return undefined;
  }
  return locales.get(key.locale);
};

const rememberIdentity = (
  key: IdentityKey,
  instance: object,
  options: object | undefined,
): void => {
  let tier = byIdentity.get(key.cache);
  if (tier === undefined || tier.clears !== key.cache.clears) {
    tier = { clears: key.cache.clears, ctors: new Map<object, IdentityTier>() };
    byIdentity.set(key.cache, tier);
  }
  let optsMap = tier.ctors.get(key.ctor);
  if (optsMap === undefined) {
    optsMap = new WeakMap();
    tier.ctors.set(key.ctor, optsMap);
  }
  let localeMap = optsMap.get(key.options);
  if (localeMap === undefined) {
    localeMap = new Map<string, object>();
    optsMap.set(key.options, localeMap);
    if (
      typeof process !== "undefined" &&
      process.env.NODE_ENV !== "production" &&
      options !== undefined
    ) {
      snapshots.set(localeMap, Object.entries(options));
    }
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
): number => tierOf(cache, ctor)?.get(options ?? NO_OPTIONS)?.size ?? 0;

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
  const fast = lookupIdentity(identity, options);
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
  if (remember && cache.has(cacheKey)) rememberIdentity(identity, inst, options);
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
