import type {
  LeafPaths,
  MessageDescriptor,
  SelectorLeaf,
  SelectorNode,
  VariableList,
} from "./types.js";

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && !!v && !Array.isArray(v);

export function mergeObj(
  t: Record<string, unknown>,
  s: Record<string, unknown>,
): Record<string, unknown> {
  for (const k in s) {
    t[k] = isObj(s[k]) && isObj(t[k]) ? mergeObj({ ...t[k] }, s[k]) : s[k];
  }
  return t;
}

export function keyOf(arg: unknown): string {
  if (typeof arg !== "function") return ((arg as { key?: string } | null)?.key ?? arg) as string;
  const path: string[] = [];
  const proxy: unknown = new Proxy(path, {
    get: (_, prop) => (typeof prop === "string" && path.push(prop), proxy),
  });
  (arg as (r: unknown) => unknown)(proxy);
  return path.join(".");
}

export function msg<TKey extends string>(key: TKey): MessageDescriptor<TKey, undefined>;
export function msg<TKey extends string, const TParams extends Record<string, unknown>>(
  key: TKey,
  params: TParams,
): MessageDescriptor<TKey, TParams>;
export function msg<TCatalog extends object>(
  selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<string, string>,
  params?: Record<string, unknown>,
): MessageDescriptor<LeafPaths<TCatalog>, never>;
export function msg(
  keyOrSelector: string | ((root: never) => unknown),
  params?: unknown,
): MessageDescriptor<string, unknown> {
  const key = keyOf(keyOrSelector);
  return params ? { $typedintl: 1, key, params } : { $typedintl: 1, key };
}

export const variableList = <const T extends readonly string[]>(items: T): VariableList =>
  items as unknown as VariableList;

type DeepMerge<A, B> = A extends readonly unknown[]
  ? B
  : B extends readonly unknown[]
    ? B
    : A extends object
      ? B extends object
        ? {
            readonly [K in keyof A | keyof B]: K extends keyof B
              ? K extends keyof A
                ? DeepMerge<A[K], B[K]>
                : B[K]
              : K extends keyof A
                ? A[K]
                : never;
          }
        : B
      : B;

type MergeAll<T extends readonly unknown[], Acc = unknown> = T extends readonly [
  infer Head,
  ...infer Tail,
]
  ? MergeAll<Tail, Acc extends object ? DeepMerge<Acc, Head> : Head>
  : Acc;

export const composeCatalogs = <const T extends readonly object[]>(...catalogs: T): MergeAll<T> =>
  catalogs.reduce(mergeObj as never, {}) as MergeAll<T>;
