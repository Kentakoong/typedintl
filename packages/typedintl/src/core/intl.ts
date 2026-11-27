import { isObj, mergeObj, own } from "@typedintl/shared";
import { keyOf } from "./helpers.js";
import { simpleSyntax } from "./syntax.js";
import type {
  CreateIntlOptions,
  IntlInstance,
  LocalizedString,
  MessageDescriptor,
  MissingTranslationEvent,
  SyntaxAdapter,
  TranslationFn,
} from "./types.js";

const getVal = (root: Record<string, unknown> | undefined, key: string): unknown =>
  own(root, key) ??
  key
    .split(".")
    .reduce<unknown>(
      (c, k) => (isObj(c) || Array.isArray(c) ? own(c as Record<string, unknown>, k) : undefined),
      root,
    );

const ok = Promise.resolve();

export function createIntl<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
>(
  options: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>,
): IntlInstance<NonNullable<TLocales[TDefaultLocale]>, keyof TLocales & string, TSyntax["id"]> {
  type TLocale = keyof TLocales & string;
  const { syntax = simpleSyntax, fallbackLocale: fb, load, onMissing, locales } = options;
  let loc: TLocale = options.defaultLocale;
  const cats: Record<string, Record<string, unknown> | undefined> = {
    ...(locales as Record<string, Record<string, unknown> | undefined>),
  };
  const loads: Record<string, Promise<void>> = {};
  const subs = new Set<(locale: TLocale) => void>();
  let seq = 0;

  const loadIt = (l: TLocale, ns?: string): Promise<void> => {
    const k = `${l}\0${ns ?? ""}`;
    if (!load || (!ns && locales[l])) return ok;
    return (loads[k] ??= new Promise((r) => r(load(l, ns))).then(
      (raw: unknown) => {
        let d = (raw as { [Symbol.toStringTag]?: unknown; default?: unknown } | null)?.[
          Symbol.toStringTag
        ]
          ? (raw as { default: unknown }).default
          : raw;
        if (isObj(d)) {
          if (ns) d = ns.split(".").reduceRight<Record<string, unknown>>((v, s) => ({ [s]: v }), d);
          cats[l] = mergeObj({ ...cats[l] }, d as Record<string, unknown>);
        }
      },
      (e: unknown) => {
        delete loads[k];
        throw e;
      },
    ));
  };

  const miss = (key: string, fallbackLocale?: string) => {
    onMissing?.({ locale: loc, key, ...(fallbackLocale && { fallbackLocale }) });
  };

  const find = (
    key: string,
    params?: Record<string, unknown>,
    mode?: number,
  ): [unknown, string] | undefined => {
    for (const l of fb && fb !== loc ? [loc, fb] : [loc]) {
      const c = cats[l];
      const v =
        c && getVal(c, syntax.resolveKey?.(key, l, params, (x) => getVal(c, x) != null) ?? key);
      if (mode === 1 ? Array.isArray(v) : mode === 2 ? isObj(v) : typeof v === "string") {
        if (l !== loc) miss(key, l);
        return [v, l];
      }
    }
    miss(key);
    return undefined;
  };

  const fmt = (key: string, params?: Record<string, unknown>): unknown => {
    const r = find(key, params);
    return r ? syntax.format(r[0] as string, params, r[1]) : "";
  };

  const makeT = (prefix: string): TranslationFn<unknown, TSyntax["id"]> => {
    const kOf = (arg: unknown) => prefix + keyOf(arg);
    const fn = Object.assign(
      (
        arg: string | ((r: never) => unknown) | MessageDescriptor,
        params?: Record<string, unknown>,
      ) => fmt(kOf(arg), params ?? (arg as MessageDescriptor | undefined)?.params),
      {
        list: (arg: unknown, params?: Record<string, unknown>) => {
          const r = find(kOf(arg), params, 1);
          return r ? (r[0] as string[]).map((x) => syntax.format(x, params, r[1])) : [];
        },
        map: (
          arg: unknown,
          paramsOrCb?: Record<string, unknown> | ((item: unknown, i: number) => unknown),
        ) => {
          const k = kOf(arg);
          if (typeof paramsOrCb === "function") {
            const r = find(k, undefined, 1);
            return r
              ? (r[0] as unknown[]).map((el, i) =>
                  paramsOrCb(
                    isObj(el)
                      ? Object.fromEntries(
                          Object.keys(el).map((f) => [
                            f,
                            (p?: Record<string, unknown>) => fmt(`${k}.${i}.${f}`, p),
                          ]),
                        )
                      : fmt(`${k}.${i}`),
                    i,
                  ),
                )
              : [];
          }
          const r = find(k, paramsOrCb, 2);
          const m: Record<string, unknown> = {};
          if (r)
            for (const s in r[0] as Record<string, unknown>) m[s] = fmt(`${k}.${s}`, paramsOrCb);
          return m;
        },
        match: (arg: unknown, value: string | number, params?: Record<string, unknown>) =>
          fmt(`${kOf(arg)}.${value}`, params) as LocalizedString,
        scope: (ns: string) => makeT(`${prefix}${ns}.`),
      },
    );
    return fn as unknown as TranslationFn<unknown, TSyntax["id"]>;
  };

  return {
    t: makeT("") as TranslationFn<NonNullable<TLocales[TDefaultLocale]>, TSyntax["id"]>,
    getLocale: () => loc as TLocale,
    setLocale(locale) {
      const id = ++seq;
      const done = () => {
        if (id === seq && loc !== locale) {
          loc = locale;
          for (const f of subs) f(locale);
        }
      };
      return !load || locales[locale] ? (done(), ok) : loadIt(locale).then(done);
    },
    preloadLocale: (locale) => loadIt(locale),
    loadNamespace: (namespace, locale = loc) => loadIt(locale, namespace),
    subscribe: (listener) => (subs.add(listener), () => void subs.delete(listener)),
  };
}

export interface TestIntlOptions<
  TLocales extends Record<string, object | undefined> = Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
> {
  readonly defaultLocale?: TDefaultLocale | undefined;
  readonly fallbackLocale?: (keyof TLocales & string) | undefined;
  readonly locales?: TLocales | undefined;
  readonly syntax?: TSyntax | undefined;
  readonly load?: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>["load"];
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
}

export function createTestIntl<
  TLocales extends Record<string, object | undefined> = { readonly en: Record<string, never> },
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
>(
  options: TestIntlOptions<TLocales, TDefaultLocale, TSyntax> = {},
): IntlInstance<NonNullable<TLocales[TDefaultLocale]>, keyof TLocales & string, TSyntax["id"]> & {
  readonly missing: MissingTranslationEvent[];
} {
  const missing: MissingTranslationEvent[] = [];
  const locales = (options.locales ?? { en: {} }) as TLocales;
  return Object.assign(
    createIntl({
      ...options,
      defaultLocale: (options.defaultLocale ?? Object.keys(locales)[0] ?? "en") as TDefaultLocale,
      locales,
      onMissing: (e) => (missing.push(e), options.onMissing?.(e)),
    }) as unknown as IntlInstance<
      NonNullable<TLocales[TDefaultLocale]>,
      keyof TLocales & string,
      TSyntax["id"]
    >,
    { missing },
  );
}
