"use client";

import { isFn, isObj } from "@typedintl/shared";
import * as React from "react";
import {
  createContext,
  createElement,
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  CatalogObject,
  InferSyntaxParams,
  IntlInstance,
  LeafPaths,
  LookupPath,
  MessageDescriptor,
  ScopePaths,
  TranslationFn,
} from "../../core/index.js";

export interface IntlContextValue {
  readonly i: IntlInstance<CatalogObject, string, string>;
  readonly n?: Date | number | undefined;
}

export const IntlContext = createContext<IntlContextValue | null>(null);

export interface IntlProviderProps<
  TCatalog = CatalogObject,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
> {
  readonly intl: IntlInstance<TCatalog, TLocale, TSyntaxId>;
  readonly locale?: TLocale | undefined;
  readonly now?: Date | number | undefined;
  readonly children?: ReactNode;
}

export type TProps<
  TCatalog = CatalogObject,
  TKey extends LeafPaths<TCatalog> = LeafPaths<TCatalog>,
  TSyntaxId extends string = "simple",
> =
  | {
      readonly msg: MessageDescriptor<string, unknown>;
      readonly id?: never;
      readonly params?: Record<string, unknown> | undefined;
    }
  | {
      readonly id: TKey;
      readonly msg?: never;
      readonly params?:
        | InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>
        | undefined;
    };

export interface UseNowOptions {
  readonly updateInterval?: number | undefined;
}

const useCtx = (): IntlContextValue => {
  const c = useContext(IntlContext);
  if (!c) throw new Error("Missing <IntlProvider>");
  return c;
};

function isReactNodeList(v: unknown): v is readonly ReactNode[] {
  return Array.isArray(v);
}

const wrapOut = (v: unknown): unknown =>
  isReactNodeList(v) ? createElement(Fragment, null, ...v) : v;

type UntypedT = ((...args: unknown[]) => unknown) & {
  match: (...args: unknown[]) => unknown;
  scope: (s: string) => unknown;
};

const wrapT = (fn: TranslationFn<CatalogObject, string>): TranslationFn<CatalogObject, string> => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Wrap overloaded TranslationFn to wrap rich-text arrays
  const raw = fn as unknown as UntypedT;
  const wrapped = Object.assign((...args: unknown[]) => wrapOut(raw(...args)), raw, {
    match: (...args: unknown[]) => wrapOut(raw.match(...args)),
    scope: (s: string) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preserve TranslationFn signature for nested scopes
      return wrapT(raw.scope(s) as TranslationFn<CatalogObject, string>);
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preserve overloaded TranslationFn signature after wrapping
  return wrapped as unknown as TranslationFn<CatalogObject, string>;
};

const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  (isObj(v) || isFn(v)) && isFn(Reflect.get(v, "then"));

function getReactUse(): ((promise: PromiseLike<unknown>) => unknown) | undefined {
  if (!("use" in React)) return undefined;
  const candidate: unknown = React.use;
  return isFn(candidate) ? candidate : undefined;
}

const toDate = (v: Date | number | undefined): Date =>
  v instanceof Date ? v : new Date(v ?? Date.now());

export function IntlProvider<
  TCatalog = CatalogObject,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
>(props: IntlProviderProps<TCatalog, TLocale, TSyntaxId>): ReactNode {
  const { intl, locale, now, children } = props;
  useEffect(() => {
    if (locale !== undefined && locale.length > 0 && locale !== intl.getLocale()) {
      void intl.setLocale(locale);
    }
  }, [intl, locale]);
  return createElement(
    IntlContext.Provider,
    {
      value: {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erase generic catalog/locale variance inside React Context boundary
        i: intl as unknown as IntlInstance<CatalogObject, string, string>,
        n: now,
      },
    },
    children,
  );
}

export function useTranslations<
  TCatalog = CatalogObject,
  TSyntaxId extends string = "simple",
>(): TranslationFn<TCatalog, TSyntaxId>;
export function useTranslations<
  TCatalog = CatalogObject,
  TSyntaxId extends string = "simple",
  TScope extends ScopePaths<TCatalog> = ScopePaths<TCatalog>,
>(namespace: TScope): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
export function useTranslations<TCatalog = CatalogObject, TSyntaxId extends string = "simple">(
  promise: Promise<unknown>,
): TranslationFn<TCatalog, TSyntaxId>;
export function useTranslations<
  TCatalog = CatalogObject,
  TSyntaxId extends string = "simple",
  TScope extends ScopePaths<TCatalog> = ScopePaths<TCatalog>,
>(
  namespace: TScope,
  promise: Promise<unknown>,
): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
export function useTranslations(
  nsOrPromise?: string | Promise<unknown>,
  pending?: Promise<unknown>,
): TranslationFn<CatalogObject, string> {
  const { i } = useCtx();
  useSyncExternalStore(
    (cb) => i.subscribe(cb),
    () => i.getLocale(),
    () => i.getLocale(),
  );
  const rUse = getReactUse();
  if (isThenable(pending) && rUse) rUse(pending);
  let ns: string | undefined;
  if (isThenable(nsOrPromise)) {
    const resolved = rUse?.(nsOrPromise);
    if (typeof resolved === "string") ns = resolved;
  } else {
    ns = nsOrPromise;
  }
  return wrapT(
    ns !== undefined && ns.length > 0
      ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erase generic scope return inside context consumer
        (i.t.scope(ns) as TranslationFn<CatalogObject, string>)
      : i.t,
  );
}

export function useLocale<TLocale extends string = string>(): readonly [
  TLocale,
  (locale: TLocale) => Promise<void>,
] {
  const { i } = useCtx();
  const locale = useSyncExternalStore(
    (cb) => i.subscribe(cb),
    () => i.getLocale(),
    () => i.getLocale(),
  );
  return [
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Context stores string locale, narrowed to caller TLocale
    locale as TLocale,
    (next: TLocale) => i.setLocale(next),
  ];
}

export function T<
  TCatalog = CatalogObject,
  TKey extends LeafPaths<TCatalog> = LeafPaths<TCatalog>,
  TSyntaxId extends string = "simple",
>(props: TProps<TCatalog, TKey, TSyntaxId>): ReactNode {
  const t: unknown = useTranslations();
  if (!isFn(t)) return null;
  const out = t(props.msg ?? props.id, props.params);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Output is string or ReactNode array from wrapT
  return out as ReactNode;
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- Generic lets callers narrow subscribed locale type
export function useOnLocaleChange<TLocale extends string = string>(
  cb: (locale: TLocale) => void,
): void {
  const { i } = useCtx();
  const r = useRef(cb);
  useEffect(() => {
    r.current = cb;
  }, [cb]);
  useEffect(() => {
    return i.subscribe((l) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow subscribed locale string to caller TLocale
      r.current(l as TLocale);
    });
  }, [i]);
}

export function useNow(options?: UseNowOptions): Date {
  const c = useContext(IntlContext);
  const iv = options?.updateInterval;
  const [now, setNow] = useState(() => toDate(c?.n));
  useEffect(() => {
    if (iv === undefined || iv === 0) return undefined;
    const id = setInterval(() => {
      setNow(new Date());
    }, iv);
    return () => {
      clearInterval(id);
    };
  }, [iv]);
  return (iv === undefined || iv === 0) && c?.n != null ? toDate(c.n) : now;
}
