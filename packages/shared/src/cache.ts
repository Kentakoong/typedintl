import QuickLRU from "quick-lru";

export interface BoundedCache<V> {
  get(key: string): V | undefined;
  get(key: string, create: () => V): V;
  set(key: string, value: V): V;
  has(key: string): boolean;
  clear(): void;
  readonly size: number;
}

/** Create a bounded LRU cache backed by `quick-lru` (default 256 entries). */
export function createBoundedCache<V = unknown>(maxSize = 256): BoundedCache<V> {
  if (!(maxSize > 0)) {
    return {
      get: ((_k: string, f?: () => V) => (f ? f() : undefined)) as BoundedCache<V>["get"],
      set: (_k: string, v: V) => v,
      has: () => false,
      clear: () => {},
      size: 0,
    };
  }
  const lru = new QuickLRU<string, V>({ maxSize: Math.trunc(maxSize) });
  return {
    get: ((k: string, f?: () => V) => {
      const hit = lru.get(k);
      if (hit !== undefined || lru.has(k)) return hit;
      if (!f) return undefined;
      const val = f();
      lru.set(k, val);
      return val;
    }) as BoundedCache<V>["get"],
    set: (k, v) => {
      lru.set(k, v);
      return v;
    },
    has: (k) => lru.has(k),
    clear: () => lru.clear(),
    get size() {
      return lru.size;
    },
  };
}
