import { isObj, isSafeKey, mergeObj, own } from "@typedintl/shared";
import { keyOf } from "./helpers.js";
import { simpleSyntax } from "./syntax.js";
import type {
  CreateIntlOptions,
  IntlInstance,
  MessageDescriptor,
  MissingTranslationEvent,
  SyntaxAdapter,
  TranslationFn,
} from "./types.js";

const ok = Promise.resolve();
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/u;

const getArrayAt = (arr: readonly unknown[], segment: string): unknown =>
  ARRAY_INDEX_RE.test(segment) ? arr[Number(segment)] : undefined;

const getVal = (root: Record<string, unknown> | undefined, key: string): unknown =>
  own(root, key) ??
  key.split(".").reduce<unknown>((c, k) => {
    if (isObj(c)) return own(c, k);
    if (Array.isArray(c)) return getArrayAt(c, k);
    return undefined;
  }, root);

function unwrapModuleDefault(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  return Symbol.toStringTag in raw ? raw["default"] : raw;
}

function getDescriptorParams(arg: unknown): Record<string, unknown> | undefined {
  if (!isObj(arg)) return undefined;
  const p = own(arg, "params");
  return isObj(p) ? p : undefined;
}

/** Create a lightweight, isolated translation instance with zero global mutable state. */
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
  const cats: Record<string, Record<string, unknown> | undefined> = {};
  for (const l of Object.keys(locales)) {
    const entry: unknown = locales[l];
    if (isObj(entry)) cats[l] = entry;
  }
  const loads: Record<string, Promise<void>> = {};
  const subs = new Set<(locale: TLocale) => void>();
  let seq = 0;

  const loadIt = (l: TLocale, ns?: string): Promise<void> => {
    const k = `${l}\0${ns ?? ""}`;
    if (!load || ((ns === undefined || ns.length === 0) && locales[l] !== undefined)) return ok;
    const inflight = loads[k];
    if (inflight !== undefined) return inflight;
    const req = (async () => {
      const raw: unknown = await load(l, ns);
      const unwrapped = unwrapModuleDefault(raw);
      if (isObj(unwrapped)) {
        const d =
          ns !== undefined && ns.length > 0
            ? ns.split(".").reduceRight<Record<string, unknown>>((v, s) => ({ [s]: v }), unwrapped)
            : unwrapped;
        cats[l] = mergeObj({ ...cats[l] }, d);
      }
    })().catch((e: unknown) => {
      delete loads[k];
      throw e;
    });
    loads[k] = req;
    return req;
  };

  const miss = (key: string, fallbackLocale?: string): void => {
    onMissing?.({ locale: loc, key, ...(fallbackLocale === undefined ? {} : { fallbackLocale }) });
  };

  const find = (
    key: string,
    params?: Record<string, unknown>,
    mode?: number,
  ): readonly [unknown, string] | undefined => {
    const targets: readonly string[] = fb !== undefined && fb !== loc ? [loc, fb] : [loc];
    for (const l of targets) {
      const c = cats[l];
      const resolvedKey =
        c && syntax.resolveKey
          ? syntax.resolveKey(key, l, params, (x) => getVal(c, x) != null)
          : undefined;
      const v = c ? getVal(c, resolvedKey ?? key) : undefined;
      const matched = mode === 1 ? Array.isArray(v) : mode === 2 ? isObj(v) : typeof v === "string";
      if (matched) {
        if (l !== loc) miss(key, l);
        return [v, l];
      }
    }
    miss(key);
    return undefined;
  };

  const fmt = (key: string, params?: Record<string, unknown>): unknown => {
    const r = find(key, params);
    return r && typeof r[0] === "string" ? syntax.format(r[0], params, r[1]) : "";
  };

  const makeT = (prefix: string): TranslationFn<unknown, TSyntax["id"]> => {
    const kOf = (arg: unknown): string => prefix + keyOf(arg);
    const fn = Object.assign(
      (
        arg: string | ((r: never) => unknown) | MessageDescriptor,
        params?: Record<string, unknown>,
      ) => fmt(kOf(arg), params ?? getDescriptorParams(arg)),
      {
        list: (arg: unknown, params?: Record<string, unknown>) => {
          const r = find(kOf(arg), params, 1);
          if (!r || !Array.isArray(r[0])) return [];
          const out: (string | readonly unknown[])[] = [];
          for (const x of r[0]) {
            if (typeof x === "string") out.push(syntax.format(x, params, r[1]));
          }
          return out;
        },
        map: (
          arg: unknown,
          paramsOrCb?: Record<string, unknown> | ((item: unknown, i: number) => unknown),
        ) => {
          const k = kOf(arg);
          if (typeof paramsOrCb === "function") {
            const r = find(k, undefined, 1);
            if (!r || !Array.isArray(r[0])) return [];
            return r[0].map((el: unknown, i: number) =>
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
            );
          }
          const r = find(k, paramsOrCb, 2);
          const m: Record<string, unknown> = {};
          if (r && isObj(r[0])) {
            for (const s of Object.keys(r[0])) {
              if (isSafeKey(s)) m[s] = fmt(`${k}.${s}`, paramsOrCb);
            }
          }
          return m;
        },
        match: (arg: unknown, value: string | number, params?: Record<string, unknown>) =>
          fmt(`${kOf(arg)}.${value}`, params),
        scope: (ns: string) => makeT(`${prefix}${ns}.`),
      },
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Conditional mapped overloads of TranslationFn cannot be proven at runtime object construction
    return fn as unknown as TranslationFn<unknown, TSyntax["id"]>;
  };

  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow root TranslationFn<unknown, ...> to default locale catalog type
    t: makeT("") as TranslationFn<NonNullable<TLocales[TDefaultLocale]>, TSyntax["id"]>,
    getLocale: () => loc,
    setLocale(locale) {
      const id = ++seq;
      const done = (): void => {
        if (id === seq && loc !== locale) {
          loc = locale;
          for (const f of subs) f(locale);
        }
      };
      if (!load || locales[locale] !== undefined) {
        done();
        return ok;
      }
      return (async () => {
        await loadIt(locale);
        done();
      })();
    },
    preloadLocale: (locale) => loadIt(locale),
    loadNamespace: (namespace, locale = loc) => loadIt(locale, namespace),
    subscribe: (listener) => {
      subs.add(listener);
      return () => {
        subs.delete(listener);
      };
    },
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
  const defaultLocales: Record<string, object | undefined> = options.locales ?? { en: {} };
  const firstLocale = options.defaultLocale ?? Object.keys(defaultLocales)[0] ?? "en";
  const instance = createIntl({
    ...options,
    defaultLocale: firstLocale,
    locales: defaultLocales,
    onMissing: (e) => {
      missing.push(e);
      options.onMissing?.(e);
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bind generic TLocales/TDefaultLocale test contract onto created instance
  const typedInstance = instance as unknown as IntlInstance<
    NonNullable<TLocales[TDefaultLocale]>,
    keyof TLocales & string,
    TSyntax["id"]
  >;
  return Object.assign(typedInstance, { missing });
}
