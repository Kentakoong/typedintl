/**
 * Default maximum number of entries for caches created by typedintl: past what an app uses (so
 * real workloads never evict), kept only so untrusted input (locales, options) cannot grow memory
 * without limit.
 */
export const DEFAULT_CACHE_SIZE = 4096;

/**
 * Small LRU cache with an optional get-or-create overload.
 *
 * Internal plumbing: re-exported from `@typedintl/core/intl` only so callers can pass their own cache to
 * the `get*Format` helpers. Not covered by semver; prefer the defaults.
 */
export interface BoundedCache<TValue> {
  /**
   * Reads a value and marks it most recently used.
   *
   * @param key - Cache key.
   * @returns The cached value, or `undefined` on a miss.
   */
  get(key: string): TValue | undefined;
  /**
   * Reads a value, creating and storing it on a miss.
   *
   * @param key - Cache key.
   * @param create - Factory invoked only on a miss.
   * @returns The cached or newly created value.
   */
  get(key: string, create: () => TValue): TValue;
  /**
   * Stores a value as most recently used, evicting the least recently used entry when full.
   *
   * @param key - Cache key.
   * @param value - Value to store.
   * @returns The stored value.
   */
  set(key: string, value: TValue): TValue;
  /**
   * Checks for a key without changing its recency.
   *
   * @param key - Cache key.
   * @returns `true` when the key is cached.
   */
  has(key: string): boolean;
  /** Removes every entry. */
  clear(): void;
  /** Current number of entries. */
  readonly size: number;
  /**
   * How many times `clear()` has run. Layers built over the cache (the formatter getters' identity
   * tier) compare it to drop what they derived from its entries. A cache without it keeps them.
   */
  readonly clears?: number;
}

/** Cache that stores nothing; used when `maxSize` is 0 or negative to disable caching. */
function createNoopCache<TValue>(): BoundedCache<TValue> {
  function getNoop(key: string): TValue | undefined;
  function getNoop(key: string, create: () => TValue): TValue;
  function getNoop(_key: string, create?: () => TValue): TValue | undefined {
    return create ? create() : undefined;
  }
  return {
    get: getNoop,
    set: (_key, value) => value,
    has: () => false,
    clear: () => {},
    size: 0,
    clears: 0,
  };
}

/**
 * Create a bounded Map-based LRU cache.
 *
 * Internal plumbing: re-exported from `@typedintl/core/intl` only so callers can pass their own cache to
 * the `get*Format` helpers. Not covered by semver; prefer the defaults.
 *
 * @param maxSize - Maximum entries; `0`, negative or `NaN` disables caching (every `get` misses).
 * @returns A new cache.
 * @default maxSize DEFAULT_CACHE_SIZE (4096)
 * @example
 * ```ts
 * const cache = createBoundedCache<Intl.NumberFormat>(64);
 * const formatter = cache.get("en", () => new Intl.NumberFormat("en"));
 * ```
 */
export function createBoundedCache<TValue = unknown>(
  maxSize = DEFAULT_CACHE_SIZE,
): BoundedCache<TValue> {
  if (!(maxSize > 0)) return createNoopCache<TValue>();
  const max = Math.max(1, Math.trunc(maxSize));
  // Map iteration order is insertion order: the first key is the least recently used.
  const map = new Map<string, TValue>();
  // Re-inserting the most recent key again is wasted work (and slow in V8), so skip it.
  let newest: string | undefined;
  let clears = 0;
  const set = (key: string, value: TValue): TValue => {
    map.delete(key);
    map.set(key, value);
    newest = key;
    if (map.size > max) {
      const oldest = map.keys().next();
      if (oldest.done !== true) map.delete(oldest.value);
    }
    return value;
  };
  function get(key: string): TValue | undefined;
  function get(key: string, create: () => TValue): TValue;
  function get(key: string, create?: () => TValue): TValue | undefined {
    const hit = map.get(key);
    if (hit !== undefined) {
      if (key !== newest) {
        map.delete(key);
        map.set(key, hit);
        newest = key;
      }
      return hit;
    }
    if (map.has(key)) return hit;
    return create ? set(key, create()) : undefined;
  }
  return {
    get,
    set,
    has: (key) => map.has(key),
    clear: () => {
      map.clear();
      newest = undefined;
      clears++;
    },
    get size() {
      return map.size;
    },
    get clears() {
      return clears;
    },
  };
}
