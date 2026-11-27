import QuickLRU from "quick-lru";

export interface BoundedCache<V> {
  get(key: string): V | undefined;
  get(key: string, create: () => V): V;
  set(key: string, value: V): V;
  has(key: string): boolean;
  clear(): void;
  readonly size: number;
}

function createNoopCache<V>(): BoundedCache<V> {
  function getNoop(key: string): V | undefined;
  function getNoop(key: string, create: () => V): V;
  function getNoop(_key: string, create?: () => V): V | undefined {
    return create ? create() : undefined;
  }
  return {
    get: getNoop,
    set: (_k, v) => v,
    has: () => false,
    clear: () => {},
    size: 0,
  };
}

/** Create a bounded LRU cache backed by `quick-lru` (default 256 entries). */
export function createBoundedCache<V = unknown>(maxSize = 256): BoundedCache<V> {
  if (!(maxSize > 0)) return createNoopCache<V>();
  const lru = new QuickLRU<string, V>({ maxSize: Math.trunc(maxSize) });
  function get(key: string): V | undefined;
  function get(key: string, create: () => V): V;
  function get(key: string, create?: () => V): V | undefined {
    const hit = lru.get(key);
    if (hit !== undefined || lru.has(key)) return hit;
    if (!create) return undefined;
    const val = create();
    lru.set(key, val);
    return val;
  }
  return {
    get,
    set: (k, v) => {
      lru.set(k, v);
      return v;
    },
    has: (k) => lru.has(k),
    clear: () => {
      lru.clear();
    },
    get size() {
      return lru.size;
    },
  };
}
