import { isFn, isObj, mergeObj, own, primitiveStr, str } from "@typedintl/shared";
import type {
  LeafPaths,
  MessageDescriptor,
  SelectorLeaf,
  SelectorNode,
  VariableList,
} from "./types.js";

export function keyOf(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (isFn(arg)) {
    const path: string[] = [];
    const proxy: unknown = new Proxy(path, {
      get: (_, prop) => {
        if (typeof prop === "string") path.push(prop);
        return proxy;
      },
    });
    arg(proxy);
    return path.join(".");
  }
  if (isObj(arg)) {
    const k = str(own(arg, "key"));
    if (k !== undefined) return k;
  }
  return primitiveStr(arg) ?? "";
}

export function msg<TKey extends string>(key: TKey): MessageDescriptor<TKey, undefined>;
export function msg<TKey extends string, const TParams extends Record<string, unknown>>(
  key: TKey,
  params: TParams,
): MessageDescriptor<TKey, TParams>;
export function msg<TCatalog extends object>(
  selector: (root: SelectorNode<TCatalog>) => SelectorLeaf,
  params?: Record<string, unknown>,
): MessageDescriptor<LeafPaths<TCatalog>, never>;
export function msg(
  keyOrSelector: string | ((root: never) => unknown),
  params?: unknown,
): MessageDescriptor<string, unknown> {
  const key = keyOf(keyOrSelector);
  return params === undefined ? { $typedintl: 1, key } : { $typedintl: 1, key, params };
}

export const variableList = (items: readonly string[]): VariableList =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nominal VariableList brand on readonly array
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

export function composeCatalogs<const T extends readonly object[]>(...catalogs: T): MergeAll<T> {
  let acc: Record<string, unknown> = {};
  for (const cat of catalogs) {
    if (isObj(cat)) acc = mergeObj(acc, cat);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Conditional mapped MergeAll type at variadic catalog boundary
  return acc as MergeAll<T>;
}
