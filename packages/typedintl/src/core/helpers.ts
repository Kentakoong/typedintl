import { isArr, isFn, isObj, isSafeKey, mergeObj, own, primitiveStr, str } from "@typedintl/shared";
import type {
  InferSyntaxParams,
  LeafPaths,
  LookupPath,
  MessageDescriptor,
  ParamsArgs,
  SelectorLeaf,
  SelectorNode,
  VariableList,
} from "./types.js";

/** Selector + params pairs, one per leaf, so params are checked against the selected message. */
type MsgSelectorArgs<TCatalog, TSyntaxId extends string> = {
  [TKey in LeafPaths<TCatalog>]: [
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TKey, LookupPath<TCatalog, TKey>>,
    ...ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>,
  ];
}[LeafPaths<TCatalog>];

/** Segments recorded by the shared selector proxy during the current (synchronous) selector call. */
let selectorPath: string[] = [];

/**
 * One proxy for every selector call: selectors run synchronously and only read properties, so a
 * module-level recorder avoids allocating a Proxy per `t()` call.
 */
const SELECTOR_PROXY: unknown = new Proxy(
  {},
  {
    get: (_, prop) => {
      if (typeof prop === "string") selectorPath.push(prop);
      return SELECTOR_PROXY;
    },
  },
);

/**
 * One-entry memo of the last selector function and its key; selectors must be pure. Not a
 * WeakMap: inline selectors create a fresh closure per call and WeakMap churn made them ~4x slower,
 * while a single slot still serves hoisted selectors and loops.
 */
let lastSelector: unknown;
let lastSelectorKey = "";

/**
 * Resolve a translation argument (string key, selector function or `msg()` descriptor) to its key.
 *
 * @param arg - String key, selector, or descriptor.
 * @returns The dotted key, or `""` when `arg` is not a usable key.
 */
export function keyOf(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (isFn(arg)) {
    if (arg !== lastSelector) {
      selectorPath = [];
      arg(SELECTOR_PROXY);
      lastSelectorKey = selectorPath.join(".");
      lastSelector = arg;
    }
    return lastSelectorKey;
  }
  if (isObj(arg)) {
    const k = str(own(arg, "key"));
    if (k !== undefined) return k;
  }
  return primitiveStr(arg) ?? "";
}

/**
 * Create a JSON-serializable message descriptor to translate later with `t(descriptor)`.
 *
 * @param key - Message key, or a selector when the catalog type is passed explicitly.
 * @param params - Params stored on the descriptor.
 * @returns `{ $typedintl: 1, key, params? }`.
 * @example
 * ```ts
 * const d = msg("greeting", { name: "Ada" });
 * const d2 = msg<typeof en>(($) => $.home.title);
 * intl.t(d);
 * ```
 */
export function msg<TKey extends string>(key: TKey): MessageDescriptor<TKey, undefined>;
/**
 * Create a message descriptor with params; they are checked when the descriptor is passed to `t()`.
 * Params passed along with the descriptor (`t(descriptor, params)` at runtime, `<T msg params>`)
 * replace these as a whole; they are not merged.
 *
 * @param key - Message key.
 * @param params - Params stored on the descriptor (kept as literal types).
 * @returns `{ $typedintl: 1, key, params }`.
 * @example
 * ```ts
 * const d = msg("greeting", { name: "Ada" });
 * ```
 */
export function msg<TKey extends string, const TParams extends Record<string, unknown>>(
  key: TKey,
  params: TParams,
): MessageDescriptor<TKey, TParams>;
/**
 * Create a message descriptor from a selector over an explicit catalog type; params are
 * type-checked here against the selected message.
 *
 * @param args - Selector, plus params when the message requires them.
 * @returns `{ $typedintl: 1, key, params? }`.
 * @example
 * ```ts
 * const d = msg<typeof en>(($) => $.home.title);
 * const d2 = msg<typeof en, "icu">(($) => $.cart.items, { count: 2 });
 * ```
 */
export function msg<TCatalog extends object, TSyntaxId extends string = "simple">(
  ...args: MsgSelectorArgs<TCatalog, TSyntaxId>
): MessageDescriptor<LeafPaths<TCatalog>, never>;
export function msg(
  keyOrSelector: string | ((root: never) => unknown),
  params?: unknown,
): MessageDescriptor<string, unknown> {
  const key = keyOf(keyOrSelector);
  return params === undefined ? { $typedintl: 1, key } : { $typedintl: 1, key, params };
}

/**
 * Mark an array as variable-length so `LocaleShape` lets translations have a different number of
 * entries than the default locale.
 *
 * @param items - Message strings.
 * @returns The same array, branded as `VariableList`.
 */
export const variableList = (items: readonly string[]): VariableList =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nominal VariableList brand on readonly array
  items as unknown as VariableList;

type DeepMerge<TBase, TOverride> = TBase extends readonly unknown[]
  ? TOverride
  : TOverride extends readonly unknown[]
    ? TOverride
    : TBase extends object
      ? TOverride extends object
        ? {
            readonly [TKey in keyof TBase | keyof TOverride]: TKey extends keyof TOverride
              ? TKey extends keyof TBase
                ? DeepMerge<TBase[TKey], TOverride[TKey]>
                : TOverride[TKey]
              : TKey extends keyof TBase
                ? TBase[TKey]
                : never;
          }
        : TOverride
      : TOverride;

type MergeAll<TCatalogs extends readonly unknown[], Acc = unknown> = TCatalogs extends readonly [
  infer Head,
  ...infer Tail,
]
  ? MergeAll<Tail, Acc extends object ? DeepMerge<Acc, Head> : Head>
  : Acc;

const cloneValue = (value: unknown): unknown => {
  if (isObj(value)) return mergeObj({}, value);
  return isArr(value) ? [...value] : value;
};

/**
 * Merge `source` into `target` in place. `target` only ever holds objects created here (sanitized
 * copies), so mutating it is safe and avoids re-cloning the accumulated result per catalog.
 */
function mergeInto(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const key of Object.keys(source)) {
    if (!isSafeKey(key)) continue;
    const value = source[key];
    const previous = own(target, key);
    if (isObj(value) && isObj(previous)) mergeInto(previous, value);
    else target[key] = cloneValue(value);
  }
}

/**
 * Deep-merge catalogs left to right (later wins; arrays are replaced). Inputs are not mutated and
 * unsafe keys (`__proto__`, `constructor`, `prototype`) are dropped.
 *
 * @param catalogs - Catalog fragments, e.g. per-feature modules.
 * @returns A new merged catalog with a precise merged type.
 * @example
 * ```ts
 * const en = composeCatalogs(commonEn, authEn, checkoutEn);
 * ```
 */
export function composeCatalogs<const TCatalogs extends readonly object[]>(
  ...catalogs: TCatalogs
): MergeAll<TCatalogs> {
  const acc: Record<string, unknown> = {};
  for (const cat of catalogs) {
    if (isObj(cat)) mergeInto(acc, cat);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Conditional mapped MergeAll type at variadic catalog boundary
  return acc as MergeAll<TCatalogs>;
}
