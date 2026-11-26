"use client";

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

const wrapOut = (v: unknown) => (Array.isArray(v) ? createElement(Fragment, null, ...v) : v);

type UntypedT = ((...args: unknown[]) => unknown) & {
  match: (...args: unknown[]) => unknown;
  scope: (s: string) => UntypedT;
};

const wrapT = (fn: TranslationFn<CatalogObject, string>): TranslationFn<CatalogObject, string> => {
  const raw = fn as unknown as UntypedT;
  return Object.assign((...args: unknown[]) => wrapOut(raw(...args)), raw, {
    match: (...args: unknown[]) => wrapOut(raw.match(...args)),
    scope: (s: string) => wrapT(raw.scope(s) as unknown as TranslationFn<CatalogObject, string>),
  }) as unknown as TranslationFn<CatalogObject, string>;
};

const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  typeof (v as PromiseLike<unknown> | null | undefined)?.then === "function";

const toDate = (v: Date | number | undefined): Date =>
  v instanceof Date ? v : new Date(v ?? Date.now());

export function IntlProvider<
  TCatalog = CatalogObject,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
>(props: IntlProviderProps<TCatalog, TLocale, TSyntaxId>): ReactNode {
  const { intl, locale, now, children } = props;
  useEffect(() => {
    if (locale && locale !== intl.getLocale()) void intl.setLocale(locale);
  }, [intl, locale]);
  return createElement(
    IntlContext.Provider,
    {
      value: {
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
  useSyncExternalStore(i.subscribe, i.getLocale, i.getLocale);
  const rUse = (React as { use?: <T>(p: PromiseLike<T>) => T }).use;
  if (isThenable(pending)) rUse?.(pending);
  let ns: string | undefined;
  if (isThenable(nsOrPromise)) {
    const resolved = rUse?.(nsOrPromise);
    if (typeof resolved === "string") ns = resolved;
  } else {
    ns = nsOrPromise;
  }
  return wrapT(ns ? (i.t.scope(ns) as TranslationFn<CatalogObject, string>) : i.t);
}

export function useLocale<TLocale extends string = string>(): readonly [
  TLocale,
  (locale: TLocale) => Promise<void>,
] {
  const { i } = useCtx();
  return [
    useSyncExternalStore(i.subscribe, i.getLocale, i.getLocale) as TLocale,
    i.setLocale as (locale: TLocale) => Promise<void>,
  ];
}

export function T<
  TCatalog = CatalogObject,
  TKey extends LeafPaths<TCatalog> = LeafPaths<TCatalog>,
  TSyntaxId extends string = "simple",
>(props: TProps<TCatalog, TKey, TSyntaxId>): ReactNode {
  const t = useTranslations() as unknown as (a: unknown, p?: unknown) => ReactNode;
  return t(props.msg ?? props.id, props.params);
}

export function useOnLocaleChange<TLocale extends string = string>(
  cb: (locale: TLocale) => void,
): void {
  const { i } = useCtx();
  const r = useRef(cb);
  r.current = cb;
  useEffect(() => i.subscribe((l) => r.current(l as TLocale)), [i]);
}

export function useNow(options?: UseNowOptions): Date {
  const c = useContext(IntlContext);
  const iv = options?.updateInterval;
  const [now, setNow] = useState(() => toDate(c?.n));
  useEffect(() => {
    if (!iv) return;
    const id = setInterval(() => setNow(new Date()), iv);
    return () => clearInterval(id);
  }, [iv]);
  return !iv && c?.n != null ? toDate(c.n) : now;
}
