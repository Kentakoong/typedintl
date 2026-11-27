import { DEFAULT_CACHE_SIZE, isObj, isSafeKey, mergeObj, own } from "@typedintl/shared";
import { keyOf } from "./helpers.js";
import { simpleSyntax } from "./syntax.js";
import type {
  CatalogLoader,
  CreateIntlOptions,
  IntlInstance,
  MessageDescriptor,
  MissingBehavior,
  MissingTranslationEvent,
  SyntaxAdapter,
  TranslationFn,
} from "./types.js";

type Catalog = Record<string, unknown>;
type Params = Record<string, unknown> | undefined;
/** Shape a lookup must find: `t()` wants a string, `t.list()` an array, `t.map()` an object. */
type Expect = "string" | "array" | "object";

/** Shared settled promise for no-op async paths, so they do not allocate. */
const RESOLVED = Promise.resolve();
/** Returned by `tryFormat` when the adapter threw (avoids a wrapper allocation per call). */
const FORMAT_FAILED = Symbol("failed");
/**
 * Internal hook (not part of the public `IntlInstance` type) that lets `typedintl/errors` report
 * through the instance's `onMissing`. `Symbol.for` keeps it identical across bundled entry points.
 */
const REPORT_MISSING = Symbol.for("typedintl.reportMissing");
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/u;

const MATCHES: Readonly<Record<Expect, (value: unknown) => boolean>> = {
  string: (value) => typeof value === "string",
  array: Array.isArray,
  object: isObj,
};

const getArrayAt = (arr: readonly unknown[], segment: string): unknown =>
  ARRAY_INDEX_RE.test(segment) ? arr[Number(segment)] : undefined;

/** Reads a flat key first (`"a.b"` as one property), then walks the dotted path. */
const getVal = (root: Catalog | undefined, key: string): unknown =>
  own(root, key) ??
  key.split(".").reduce<unknown>((node, segment) => {
    if (isObj(node)) return own(node, segment);
    if (Array.isArray(node)) return getArrayAt(node, segment);
    return undefined;
  }, root);

function unwrapModuleDefault(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  return Symbol.toStringTag in raw ? raw["default"] : raw;
}

function getDescriptorParams(arg: unknown): Params {
  if (!isObj(arg)) return undefined;
  const params = own(arg, "params");
  return isObj(params) ? params : undefined;
}

/**
 * Copy-on-write merge of `data` at `path`. Only the ancestors on the path are shallow-copied and
 * only `data` (plus any existing subtree at the path) is sanitized, so loading N namespaces costs
 * O(N) instead of re-cloning the whole accumulated catalog on every load.
 */
function mergeAtPath(
  base: Catalog | undefined,
  path: readonly string[],
  index: number,
  data: Catalog,
): Catalog {
  const segment = path[index];
  if (segment === undefined) return mergeObj(base ?? {}, data);
  if (!isSafeKey(segment)) return base ?? {};
  const child = own(base, segment);
  return {
    ...base,
    [segment]: mergeAtPath(isObj(child) ? child : undefined, path, index + 1, data),
  };
}

function resolveMissing(behavior: MissingBehavior, event: MissingTranslationEvent): string {
  if (typeof behavior === "function") return behavior(event);
  return behavior === "empty" ? "" : event.key;
}

/** Lookup and formatting primitives bound to one intl instance's state. */
interface Engine {
  readonly findIn: (locale: string, key: string, params: Params, expect: Expect) => unknown;
  readonly find: (
    key: string,
    params: Params,
    expect: Expect,
  ) => { readonly value: unknown; readonly locale: string } | undefined;
  readonly formatMessage: (key: string, params: Params) => unknown;
  readonly tryFormat: (key: string, template: string, params: Params, locale: string) => unknown;
  readonly missingValue: (key: string) => string;
  readonly reportMissing: (
    key: string,
    detail?: Partial<MissingTranslationEvent>,
  ) => MissingTranslationEvent;
}

interface EngineDeps {
  readonly catalogs: Readonly<Record<string, Catalog | undefined>>;
  readonly syntax: SyntaxAdapter;
  readonly getLocale: () => string;
  readonly chainFor: (locale: string) => readonly string[];
  readonly onMissing: ((event: MissingTranslationEvent) => void) | undefined;
  readonly missing: MissingBehavior;
}

const createEngine = (deps: EngineDeps): Engine => {
  const { catalogs, syntax, getLocale, chainFor, onMissing, missing } = deps;

  const findIn = (locale: string, key: string, params: Params, expect: Expect): unknown => {
    const catalog = catalogs[locale];
    if (!catalog) return undefined;
    const resolvedKey =
      syntax.resolveKey?.(key, locale, params, (candidate) => getVal(catalog, candidate) != null) ??
      key;
    const value = getVal(catalog, resolvedKey);
    return MATCHES[expect](value) ? value : undefined;
  };

  const reportMissing = (
    key: string,
    detail?: Partial<MissingTranslationEvent>,
  ): MissingTranslationEvent => {
    const event: MissingTranslationEvent = { locale: getLocale(), key, ...detail };
    onMissing?.(event);
    return event;
  };

  const missingValue = (key: string): string => resolveMissing(missing, reportMissing(key));

  /** Formats one template; a throwing adapter is reported and yields `FORMAT_FAILED`. */
  const tryFormat = (key: string, template: string, params: Params, locale: string): unknown => {
    try {
      return syntax.format(template, params, locale);
    } catch (error) {
      reportMissing(key, { reason: "format-error", error });
      return FORMAT_FAILED;
    }
  };

  /** First non-string-mode match along the chain (for `list` / `map`), reporting fallbacks. */
  const find: Engine["find"] = (key, params, expect) => {
    const active = getLocale();
    for (const locale of chainFor(active)) {
      const value = findIn(locale, key, params, expect);
      if (value !== undefined) {
        if (locale !== active) reportMissing(key, { fallbackLocale: locale });
        return { value, locale };
      }
    }
    reportMissing(key);
    return undefined;
  };

  const formatMessage = (key: string, params: Params): unknown => {
    const active = getLocale();
    for (const locale of chainFor(active)) {
      const template = findIn(locale, key, params, "string");
      if (typeof template !== "string") continue;
      const result = tryFormat(key, template, params, locale);
      if (result !== FORMAT_FAILED) {
        if (locale !== active) reportMissing(key, { fallbackLocale: locale });
        return result;
      }
    }
    return missingValue(key);
  };

  return { findIn, find, formatMessage, tryFormat, missingValue, reportMissing };
};

/** `t.list()`: every string entry of an array message, formatted. */
const translateList = (engine: Engine, key: string, params: Params): unknown[] => {
  const found = engine.find(key, params, "array");
  const out: unknown[] = [];
  if (found && Array.isArray(found.value)) {
    found.value.forEach((item: unknown, index: number) => {
      if (typeof item !== "string") return;
      const itemKey = `${key}.${index}`;
      const result = engine.tryFormat(itemKey, item, params, found.locale);
      out.push(result === FORMAT_FAILED ? engine.missingValue(itemKey) : result);
    });
  }
  return out;
};

/** `t.map(arg, cb)`: maps array entries to callbacks, with per-field formatters for objects. */
const translateMapItems = (
  engine: Engine,
  key: string,
  callback: (item: unknown, index: number) => unknown,
): unknown[] => {
  const found = engine.find(key, undefined, "array");
  if (!found || !Array.isArray(found.value)) return [];
  return found.value.map((element: unknown, index: number) =>
    callback(
      isObj(element)
        ? Object.fromEntries(
            Object.keys(element).map((field) => [
              field,
              (fieldParams?: Record<string, unknown>) =>
                engine.formatMessage(`${key}.${index}.${field}`, fieldParams),
            ]),
          )
        : engine.formatMessage(`${key}.${index}`, undefined),
      index,
    ),
  );
};

/** `t.map(arg, params)`: formats every field of an object message. */
const translateMapObject = (
  engine: Engine,
  key: string,
  params: Params,
): Record<string, unknown> => {
  const found = engine.find(key, params, "object");
  const out: Record<string, unknown> = {};
  if (found && isObj(found.value)) {
    for (const field of Object.keys(found.value)) {
      if (isSafeKey(field)) out[field] = engine.formatMessage(`${key}.${field}`, params);
    }
  }
  return out;
};

const createT = <TSyntaxId extends string>(
  engine: Engine,
  prefix: string,
): TranslationFn<unknown, TSyntaxId> => {
  const keyFor = (arg: unknown): string => prefix + keyOf(arg);
  const fn = Object.assign(
    (
      arg: string | ((root: never) => unknown) | MessageDescriptor,
      params?: Record<string, unknown>,
    ) => engine.formatMessage(keyFor(arg), params ?? getDescriptorParams(arg)),
    {
      list: (arg: unknown, params?: Record<string, unknown>) =>
        translateList(engine, keyFor(arg), params),
      map: (
        arg: unknown,
        paramsOrCb?: Record<string, unknown> | ((item: unknown, index: number) => unknown),
      ) =>
        typeof paramsOrCb === "function"
          ? translateMapItems(engine, keyFor(arg), paramsOrCb)
          : translateMapObject(engine, keyFor(arg), paramsOrCb),
      match: (arg: unknown, value: string | number, params?: Record<string, unknown>) =>
        engine.formatMessage(`${keyFor(arg)}.${value}`, params),
      scope: (namespace: string) => createT<TSyntaxId>(engine, `${prefix}${namespace}.`),
    },
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Conditional mapped overloads of TranslationFn cannot be proven at runtime object construction
  return fn as unknown as TranslationFn<unknown, TSyntaxId>;
};

/**
 * Memoized fallback chain: `fr-CA` -> `fr` -> `fallbackLocale` -> `defaultLocale`.
 * The memo is bounded because `has(key, locale)` accepts arbitrary locale strings: it is
 * cleared when full (chains are cheap to rebuild, and this keeps LRU code out of `createIntl`).
 */
const createChainResolver = (
  locales: object,
  fallbackLocale: string | undefined,
  defaultLocale: string,
): ((locale: string) => readonly string[]) => {
  const chains = new Map<string, readonly string[]>();
  const build = (locale: string): readonly string[] => {
    const list = [locale];
    for (let at = locale.lastIndexOf("-"); at > 0; at = locale.lastIndexOf("-", at - 1)) {
      const parent = locale.slice(0, at);
      if (Object.hasOwn(locales, parent)) list.push(parent);
    }
    if (fallbackLocale !== undefined) list.push(fallbackLocale);
    list.push(defaultLocale);
    return [...new Set(list)];
  };
  return (locale) => {
    let chain = chains.get(locale);
    if (chain === undefined) {
      if (chains.size >= DEFAULT_CACHE_SIZE) chains.clear();
      chain = build(locale);
      chains.set(locale, chain);
    }
    return chain;
  };
};

const createNamespaceLoader = <TLocale extends string>(
  load: CatalogLoader<TLocale> | undefined,
  locales: Readonly<Record<string, unknown>>,
  catalogs: Record<string, Catalog | undefined>,
  notify: () => void,
): ((locale: TLocale, namespace?: string) => Promise<void>) => {
  const inflight: Record<string, Promise<void>> = {};
  return (locale, namespace = "") => {
    if (!load || (namespace.length === 0 && locales[locale] !== undefined)) return RESOLVED;
    const requestKey = `${locale}\0${namespace}`;
    const pending = inflight[requestKey];
    if (pending !== undefined) return pending;
    const request = (async () => {
      const data = unwrapModuleDefault(await load(locale, namespace || undefined));
      if (isObj(data)) {
        const path = namespace.length > 0 ? namespace.split(".") : [];
        catalogs[locale] = mergeAtPath(catalogs[locale], path, 0, data);
        notify();
      }
    })().catch((error: unknown) => {
      delete inflight[requestKey];
      throw error;
    });
    inflight[requestKey] = request;
    return request;
  };
};

/** Attaches the non-enumerable internal `onMissing` reporter used by `typedintl/errors`. */
const attachReporter = <TInstance extends object>(engine: Engine, instance: TInstance): TInstance =>
  Object.defineProperty(instance, REPORT_MISSING, { value: engine.reportMissing });

/**
 * Create a lightweight, isolated translation instance with zero global mutable state.
 *
 * Lookups walk the chain: active locale → its BCP 47 parents present in `locales` (`fr-CA` → `fr`)
 * → `fallbackLocale` → `defaultLocale`. `t()` never throws (unless `onMissing` / `missing` do).
 *
 * @param options - Locales, syntax, loader and missing-message behaviour.
 * @returns An instance with a typed `t`, locale switching, lazy loading and change subscription.
 * @example
 * ```ts
 * const intl = createIntl({
 *   defaultLocale: "en",
 *   locales: { en: { hello: "Hello {name}" }, th: undefined },
 *   load: (locale) => import(`./locales/${locale}.json`),
 * });
 * intl.t("hello", { name: "Ada" }); // "Hello Ada"
 * await intl.setLocale("th");
 * ```
 */
export function createIntl<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
>(
  options: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>,
): IntlInstance<NonNullable<TLocales[TDefaultLocale]>, keyof TLocales & string, TSyntax["id"]> {
  type TLocale = keyof TLocales & string;
  const {
    syntax = simpleSyntax,
    fallbackLocale,
    defaultLocale,
    load,
    onMissing,
    locales,
    missing = "key",
  } = options;

  let activeLocale: TLocale = defaultLocale;
  const catalogs: Record<string, Catalog | undefined> = {};
  for (const locale of Object.keys(locales)) {
    const entry: unknown = locales[locale];
    if (isObj(entry)) catalogs[locale] = entry;
  }
  let snapshot = 0;
  const listeners = new Set<(locale: TLocale) => void>();
  const notify = (): void => {
    snapshot++;
    for (const listener of listeners) listener(activeLocale);
  };

  let switchSeq = 0;
  const loadNamespaceInto = createNamespaceLoader<TLocale>(load, locales, catalogs, notify);
  const chainFor = createChainResolver(locales, fallbackLocale, defaultLocale);
  const engine = createEngine({
    catalogs,
    syntax,
    getLocale: () => activeLocale,
    chainFor,
    onMissing,
    missing,
  });

  return attachReporter(engine, {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow root TranslationFn<unknown, ...> to default locale catalog type
    t: createT<TSyntax["id"]>(engine, "") as TranslationFn<
      NonNullable<TLocales[TDefaultLocale]>,
      TSyntax["id"]
    >,
    getLocale: () => activeLocale,
    setLocale(locale) {
      if (!Object.hasOwn(locales, locale) || (!load && catalogs[locale] === undefined)) {
        return Promise.reject(new Error(`[typedintl] Unknown locale "${locale}"`));
      }
      const id = ++switchSeq;
      const activate = (): void => {
        if (id === switchSeq && activeLocale !== locale) {
          activeLocale = locale;
          notify();
        }
      };
      if (!load || locales[locale] !== undefined) {
        activate();
        return RESOLVED;
      }
      return loadNamespaceInto(locale).then(activate);
    },
    preloadLocale: (locale) => loadNamespaceInto(locale),
    loadNamespace: (namespace, locale = activeLocale) => loadNamespaceInto(locale, namespace),
    has: (key, locale = activeLocale) =>
      chainFor(locale).some(
        (candidate) => engine.findIn(candidate, key, undefined, "string") !== undefined,
      ),
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
}

/** Options for `createTestIntl`; every field is optional. */
export interface TestIntlOptions<
  TLocales extends Record<string, object | undefined> = Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
> {
  /**
   * Initial locale.
   *
   * @default The first key of `locales`, else `"en"`
   */
  readonly defaultLocale?: TDefaultLocale | undefined;
  /** See `CreateIntlOptions.fallbackLocale`. */
  readonly fallbackLocale?: (keyof TLocales & string) | undefined;
  /**
   * Catalogs.
   *
   * @default { en: {} }
   */
  readonly locales?: TLocales | undefined;
  /** See `CreateIntlOptions.syntax`. */
  readonly syntax?: TSyntax | undefined;
  /** See `CreateIntlOptions.load`. */
  readonly load?: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>["load"];
  /** Called in addition to recording the event in `missing`. */
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
  /** See `CreateIntlOptions.missing`. */
  readonly missing?: MissingBehavior | undefined;
}

/**
 * Create an instance for tests that records every missing-translation event.
 *
 * @param options - Same as `createIntl`, all optional.
 * @returns An `IntlInstance` plus a `missing` array of recorded events.
 * @example
 * ```ts
 * const intl = createTestIntl({ locales: { en: { hi: "Hi {name}" } } });
 * intl.t("hi", { name: "Ada" });
 * expect(intl.missing).toEqual([]);
 * ```
 */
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
