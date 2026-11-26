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
