import { createBoundedCache, type BoundedCache } from "@typedintl/shared";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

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

/** One key per options object. Only the LRU owns formatter instances. */
interface LastKey {
  readonly ctor: object;
  readonly locale: string;
  readonly id: string;
  readonly snapshot?: readonly (readonly [string, unknown])[];
}

interface CacheTier {
  readonly clears: number | undefined;
  readonly keys: WeakMap<object, LastKey>;
}

const byIdentity = new WeakMap<BoundedCache<object>, CacheTier>();
const NO_OPTIONS = {};
let warnedMutation = false;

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

/** Match the LRU's lifetime, including explicit clears. */
function keysFor(cache: BoundedCache<object>): CacheTier["keys"] {
  let tier = byIdentity.get(cache);
  if (tier === undefined || tier.clears !== cache.clears) {
    tier = { clears: cache.clears, keys: new WeakMap() };
    byIdentity.set(cache, tier);
  }
  return tier.keys;
}

/**
 * Cache only plain options that JSON can describe. Intl also reads inherited and hidden fields,
 * and converts an object or function value with its `toString`, which JSON writes as `{}` or drops.
 */
function serializeOptions(options: object): string | undefined {
  const proto: unknown = Object.getPrototypeOf(options);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const keys = Object.keys(options);
  if (
    keys.length !== Object.getOwnPropertyNames(options).length ||
    "toJSON" in options ||
    Object.values(options).some((value: unknown) => Object(value) === value)
  )
    return undefined;
  return JSON.stringify(options, keys.toSorted());
}

/** Reuse the last serialized key without retaining a formatter past its eviction. */
function lookupIdentity(
  keys: CacheTier["keys"],
  object: object,
  ctor: object,
  localeKey: string,
): string | undefined {
  const last = keys.get(object);
  if (last?.ctor === ctor && last.locale === localeKey) {
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production" &&
      !unchanged(last.snapshot, object)
    ) {
      if (!warnedMutation) {
        warnedMutation = true;
        console.warn(
          "[typedintl] A formatter options object was changed after it was passed to a get*Format getter. Pass a new object instead: production builds do not check, and may return a formatter built from its old contents.",
        );
      }
      keys.delete(object);
    } else {
      return last.id;
    }
  }
  return undefined;
}

/** Whether Intl reads `tag` as a locale tag. */
const readable = (tag: unknown): boolean => {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a malformed tag throws, which is the question
    return Intl.getCanonicalLocales(tag as string) !== undefined;
  } catch {
    return false;
  }
};

let warnedTags: Set<unknown> | undefined;

/** Warns once about each tag Intl cannot read, with the fix when it is `_` for `-`. */
function warnTags(tags: readonly unknown[]): void {
  warnedTags ??= new Set();
  for (const tag of tags) {
    if (readable(tag) || warnedTags.has(tag)) continue;
    warnedTags.add(tag);
    const fixed = String(tag).replaceAll("_", "-");
    console.warn(
      `[typedintl] ${JSON.stringify(tag)} is no locale tag Intl reads${readable(fixed) ? ` (write "${fixed}")` : ""}: it is left out, and English stands in when no tag is left.`,
    );
  }
}

/**
 * `new Ctor(locale, options)`. A tag Intl cannot read (`en_US`, a header's garbage) is left out of
 * the list, and English stands in when none is left, so a page still renders; outside production
 * it is warned about once. An options error still throws.
 *
 * @internal
 */
export function construct<TOptions, TInstance>(
  Ctor: new (locale: Intl.LocalesArgument, options: TOptions) => TInstance,
  locale: Intl.LocalesArgument,
  options: TOptions,
): TInstance {
  try {
    return new Ctor(locale, options);
  } catch (error) {
    const tags: unknown[] = [locale].flat();
    // oxlint-disable-next-line unicorn/no-array-callback-reference -- readable takes the tag alone
    const kept = tags.filter(readable);
    if (kept.length === tags.length) throw error;
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production"
    )
      warnTags(tags);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the tags Intl read
    return new Ctor(kept.length > 0 ? (kept as string[]) : "en", options);
  }
}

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
  const keys = keysFor(cache);
  const object = options ?? NO_OPTIONS;
  const known = lookupIdentity(keys, object, Ctor, localeKey);
  if (known !== undefined) {
    const fast = cache.get(known);
    if (fast instanceof Ctor) return fast;
    const fresh = construct(Ctor, locale, options);
    cache.set(known, fresh);
    return fresh;
  }
  const serialized = options === undefined ? "" : serializeOptions(options);
  if (serialized === undefined) return construct(Ctor, locale, options);
  const id = `${Ctor.name}${KEY_SEPARATOR}${localeKey}${serialized}`;
  const hit = cache.get(id);
  const instance = hit instanceof Ctor ? hit : construct(Ctor, locale, options);
  if (hit !== instance) cache.set(id, instance);
  if (cache.has(id)) {
    const key: LastKey = { ctor: Ctor, locale: localeKey, id };
    keys.set(
      object,
      typeof process === "object" &&
        typeof Deno !== "object" &&
        process.env.NODE_ENV !== "production" &&
        options !== undefined
        ? { ...key, snapshot: Object.entries(options) }
        : key,
    );
  }
  return instance;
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
