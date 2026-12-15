import { DEFAULT_CACHE_SIZE, isObj, isSafeKey, isSafeTree, mergeObj, own } from "@typedintl/shared";
import { keyOf } from "./helpers.js";
import { simpleSyntax } from "./syntax.js";
import type {
  CatalogLoader,
  CreateIntlOptions,
  FormatContext,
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
type Expect = (value: unknown) => boolean;

/** Shared settled promise for no-op async paths, so they do not allocate. */
const RESOLVED = Promise.resolve();
/** Returned by `tryFormat` when the adapter threw (avoids a wrapper allocation per call). */
const FORMAT_FAILED = Symbol("failed");
/**
 * Internal hook (not part of the public `IntlInstance` type) that lets `@typedintl/core/errors` report
 * through the instance's `onMissing`. `Symbol.for` keeps it identical across bundled entry points.
 */
const REPORT_MISSING = Symbol.for("typedintl.reportMissing");
/**
 * Internal hook: `instance[PIN_LOCALE](locale)` returns a sibling instance whose locale is fixed to
 * `locale` (sharing catalogs, loads and subscriptions), or `undefined` for an unknown locale. Used by
 * `<IntlProvider locale>` to render the controlled locale from the first (server) render.
 */
const PIN_LOCALE = Symbol.for("typedintl.pinLocale");
/**
 * Internal hook: `instance[WITH_TIME_ZONE](timeZone)` returns a sibling instance (same locale
 * behavior, catalogs, loads and subscriptions) whose messages format dates in `timeZone` (the
 * instance itself for an empty zone). Used by `<IntlProvider timeZone>`.
 */
const WITH_TIME_ZONE = Symbol.for("typedintl.withTimeZone");
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/u;
/**
 * Params `has()` passes to `resolveKey` when the key itself is not a message, so the virtual keys
 * a syntax derives from a count exist too (an i18next plural base key, served by `item_one` /
 * `item_other`, or an ordinal one, served by `place_ordinal_other`).
 */
const COUNT_PROBES: readonly Readonly<Record<string, unknown>>[] = [
  { count: 1 },
  { count: 1, ordinal: true },
];

const isStr: Expect = (value) => typeof value === "string";

/** One path step: an own property of an object, or a canonical index of an array. */
const step = (node: unknown, segment: string): unknown => {
  if (isObj(node)) return own(node, segment);
  return Array.isArray(node) && ARRAY_INDEX_RE.test(segment) ? node[Number(segment)] : undefined;
};

/**
 * Reads a flat key first (`"a.b"` as one property), then walks the dotted path. `split` is kept on
 * purpose: V8 caches its result for repeated keys, which beats `indexOf` + `slice` walks (fresh
 * substrings must be internalized before every property lookup).
 */
const getVal = (root: Catalog | undefined, key: string): unknown => {
  const flat = own(root, key);
  if (flat != null || !key.includes(".")) return flat;
  let node: unknown = root;
  for (const segment of key.split(".")) node = step(node, segment);
  return node;
};

/** A `t.match` key: `key` is `base + "." + sub`, and `sub` has no dot. */
interface SubKey {
  readonly key: string;
  readonly base: string;
  readonly sub: string;
}

/**
 * `getVal(root, key)` for a {@link SubKey}: same lookups in the same order, without splitting the
 * joined key. V8 caches `split` only for repeated (literal) strings, so splitting a freshly joined
 * key allocated on every `t.match` call.
 */
const getSub = (root: Catalog, { key, base, sub }: SubKey): unknown => {
  const flat = own(root, key);
  if (flat != null) return flat;
  let node: unknown = root;
  // A single-segment base skips `split`: even a cached split allocates a fresh array.
  if (base.includes(".")) for (const segment of base.split(".")) node = step(node, segment);
  else node = own(root, base);
  return step(node, sub);
};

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
 * O(N) instead of re-cloning the whole accumulated catalog on every load. Into an empty slot, data
 * with only safe keys is stored as it is, like the catalogs given to `createIntl` (copying an
 * 8k-key locale took ~1 ms); nothing here mutates a stored catalog.
 */
function mergeAtPath(
  base: Catalog | undefined,
  path: readonly string[],
  index: number,
  data: Catalog,
): Catalog {
  const segment = path[index];
  if (segment === undefined) {
    return base === undefined && isSafeTree(data) ? data : mergeObj(base ?? {}, data);
  }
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
  /** `sub`, when given, is `key` in its two parts (`t.match`, see {@link getSub}). */
  // oxlint-disable-next-line eslint/max-params -- Hot path: an options object would allocate per call.
  readonly findIn: (
    locale: string,
    key: string,
    params: Params,
    expect: Expect,
    sub?: SubKey,
  ) => unknown;
  readonly find: (
    key: string,
    params: Params,
    expect: Expect,
  ) => { readonly value: unknown; readonly locale: string } | undefined;
  readonly formatMessage: (key: string, params: Params, sub?: SubKey) => unknown;
  readonly tryFormat: (key: string, template: string, params: Params, locale: string) => unknown;
  readonly missingValue: (key: string) => string;
  readonly reportMissing: (
    key: string,
    detail?: Partial<MissingTranslationEvent>,
  ) => MissingTranslationEvent;
}

interface EngineDeps {
  readonly catalogs: ReadonlyMap<string, Catalog>;
  readonly syntax: SyntaxAdapter;
  readonly getLocale: () => string;
  readonly chainFor: (locale: string) => readonly string[];
  readonly onMissing: ((event: MissingTranslationEvent) => void) | undefined;
  readonly missing: MissingBehavior;
  /** Passed to the adapter's `format`; one object per view, so formatting allocates nothing. */
  readonly context: FormatContext | undefined;
}

const createEngine = (deps: EngineDeps): Engine => {
  const { catalogs, syntax, getLocale, chainFor, onMissing, missing, context } = deps;

  const reportMissing = (
    key: string,
    detail?: Partial<MissingTranslationEvent>,
  ): MissingTranslationEvent => {
    const event: MissingTranslationEvent = { locale: getLocale(), key, ...detail };
    onMissing?.(event);
    return event;
  };

  // oxlint-disable-next-line eslint/max-params -- Hot path: an options object would allocate per call.
  const findIn: Engine["findIn"] = (locale, key, params, expect, sub) => {
    const catalog = catalogs.get(locale);
    if (!catalog) return undefined;
    let resolvedKey = key;
    try {
      resolvedKey =
        syntax.resolveKey?.(
          key,
          locale,
          params,
          (candidate) => getVal(catalog, candidate) != null,
        ) ?? key;
    } catch (error) {
      // e.g. `Intl.PluralRules` rejecting a non-BCP 47 locale key: skip this locale, never throw.
      reportMissing(key, { reason: "format-error", error });
      return undefined;
    }
    const value =
      sub !== undefined && resolvedKey === key
        ? getSub(catalog, sub)
        : getVal(catalog, resolvedKey);
    return expect(value) ? value : undefined;
  };

  const missingValue = (key: string): string => resolveMissing(missing, reportMissing(key));

  /** Formats one template; a throwing adapter is reported and yields `FORMAT_FAILED`. */
  const tryFormat = (key: string, template: string, params: Params, locale: string): unknown => {
    try {
      return syntax.format(template, params, locale, context);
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

  const formatMessage: Engine["formatMessage"] = (key, params, sub) => {
    const active = getLocale();
    for (const locale of chainFor(active)) {
      const template = findIn(locale, key, params, isStr, sub);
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
  const found = engine.find(key, params, Array.isArray);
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
  const found = engine.find(key, undefined, Array.isArray);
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
  const found = engine.find(key, params, isObj);
  const out: Record<string, unknown> = {};
  if (found && isObj(found.value)) {
    for (const field of Object.keys(found.value)) {
      if (isSafeKey(field)) out[field] = engine.formatMessage(`${key}.${field}`, params);
    }
  }
  return out;
};

/**
 * `cache.get(key)`, else `make()`, stored. A full cache starts over: keys can come from callers
 * (locales, time zones, dynamic keys), and rebuilding an entry is cheap.
 */
const cached = <TValue>(
  cache: Map<string, TValue>,
  key: string,
  make: (key: string) => TValue,
): TValue => {
  let value = cache.get(key);
  if (value === undefined) {
    if (cache.size >= DEFAULT_CACHE_SIZE) cache.clear();
    cache.set(key, (value = make(key)));
  }
  return value;
};

const createT = <TSyntaxId extends string>(
  engine: Engine,
  prefix: string,
  hasKey: (key: string) => boolean,
): TranslationFn<unknown, TSyntaxId> => {
  // A scoped key is joined once and reused: a fresh `prefix + key` on every call would defeat V8's
  // `split` cache and re-walk every segment of a deep namespace. Scoped translators hold only
  // `engine` and a prefix, so one per namespace is reused too (servers scope on every request).
  // Both maps are created on first use: most translators never scope, the root never joins.
  let joined: Map<string, string> | undefined;
  let scopes: Map<string, TranslationFn<unknown, TSyntaxId>> | undefined;
  const join = (key: string): string => prefix + key;
  const keyFor = prefix
    ? (arg: unknown): string => cached((joined ??= new Map<string, string>()), keyOf(arg), join)
    : keyOf;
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
      match: (arg: unknown, value: string | number, params?: Record<string, unknown>) => {
        const base = keyFor(arg);
        const sub = String(value);
        const key = `${base}.${sub}`;
        return engine.formatMessage(
          key,
          params,
          sub.includes(".") ? undefined : { key, base, sub },
        );
      },
      scope: (namespace: string) =>
        cached(
          (scopes ??= new Map<string, TranslationFn<unknown, TSyntaxId>>()),
          namespace,
          (name) => createT<TSyntaxId>(engine, `${prefix}${name}.`, hasKey),
        ),
      has: (key: string) => hasKey(prefix + key),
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
  return (locale) => cached(chains, locale, build);
};

/** Lazy loading of base catalogs and namespaces, for a locale and its whole fallback chain. */
interface Loader {
  /**
   * Loads `namespace` (the base catalog when empty) of `locale` and of every locale of its fallback
   * chain that does not hold it yet, in parallel. Requests are deduplicated.
   */
  readonly loadChain: (locale: string, namespace?: string) => Promise<void>;
  /** `true` when the base catalog of every locale in `locale`'s chain is in memory. */
  readonly chainReady: (locale: string) => boolean;
}

interface LoaderDeps {
  readonly load: CatalogLoader | undefined;
  readonly locales: Readonly<Record<string, unknown>>;
  readonly catalogs: Map<string, Catalog>;
  readonly chainFor: (locale: string) => readonly string[];
  readonly notify: () => void;
}

const settleAll = (requests: readonly Promise<void>[]): Promise<void> => {
  const [only] = requests;
  return requests.length === 1 && only !== undefined
    ? only
    : Promise.all(requests).then(() => undefined);
};

const createLoader = ({ load, locales, catalogs, chainFor, notify }: LoaderDeps): Loader => {
  const inflight = new Map<string, Promise<void>>();
  /** Locales given as `undefined` in `locales` whose base catalog has loaded. */
  const loadedBase = new Set<string>();
  const baseReady = (locale: string): boolean =>
    own(locales, locale) !== undefined || loadedBase.has(locale);

  const loadOne = (loader: CatalogLoader, locale: string, namespace: string): Promise<void> => {
    const requestKey = `${locale}\0${namespace}`;
    const pending = inflight.get(requestKey);
    if (pending !== undefined) return pending;
    const request = (async () => {
      const data = unwrapModuleDefault(await loader(locale, namespace || undefined));
      if (namespace.length === 0) loadedBase.add(locale);
      if (isObj(data)) {
        const path = namespace.length > 0 ? namespace.split(".") : [];
        catalogs.set(locale, mergeAtPath(catalogs.get(locale), path, 0, data));
        notify();
      }
    })().catch((error: unknown) => {
      inflight.delete(requestKey);
      throw error;
    });
    inflight.set(requestKey, request);
    return request;
  };

  return {
    loadChain: (locale, namespace = "") => {
      if (!load) return RESOLVED;
      const requests: Promise<void>[] = [];
      for (const candidate of chainFor(locale)) {
        // The requested locale's namespace always loads (once); a fallback's only when it lacks it.
        const wanted =
          namespace.length === 0
            ? !baseReady(candidate)
            : candidate === locale || !isObj(getVal(catalogs.get(candidate), namespace));
        if (wanted) requests.push(loadOne(load, candidate, namespace));
      }
      return requests.length === 0 ? RESOLVED : settleAll(requests);
    },
    chainReady: (locale) => !load || chainFor(locale).every((candidate) => baseReady(candidate)),
  };
};

type View<TLocale extends string> = IntlInstance<unknown, TLocale, string>;

/** State shared by an instance and its locale-pinned and time-zoned views. */
interface ViewDeps<TLocale extends string> {
  readonly engine: Omit<EngineDeps, "getLocale" | "context">;
  readonly getActive: () => TLocale;
  readonly setLocale: (locale: TLocale) => Promise<void>;
  readonly loadChain: (locale: string, namespace?: string) => Promise<void>;
  readonly getSnapshot: () => number;
  readonly subscribe: (listener: (locale: TLocale) => void) => () => void;
  /** The view pinned to `locale` (`undefined`: following the active locale) in `timeZone`. */
  readonly viewOf: (locale: TLocale | undefined, timeZone: string | undefined) => View<TLocale>;
  readonly isKnown: (locale: string) => locale is TLocale;
}

/** One instance view over the shared state: pinned to a locale, or following the active one. */
function createView<TLocale extends string>(
  deps: ViewDeps<TLocale>,
  pinned: TLocale | undefined,
  timeZone: string | undefined,
): View<TLocale> {
  const { chainFor } = deps.engine;
  const probeKeys = deps.engine.syntax.resolveKey !== undefined;
  const getLocale = pinned === undefined ? deps.getActive : () => pinned;
  const context = timeZone === undefined || timeZone === "" ? undefined : { timeZone };
  const engine = createEngine({ ...deps.engine, getLocale, context });
  const pin = (target: string): View<TLocale> | undefined =>
    deps.isKnown(target) ? deps.viewOf(target, timeZone) : undefined;
  const withTimeZone = (zone: unknown): View<TLocale> =>
    typeof zone === "string" && zone.length > 0 ? deps.viewOf(pinned, zone) : instance;
  const has = (key: string, target: string = getLocale()): boolean =>
    chainFor(target).some(
      (candidate) =>
        engine.findIn(candidate, key, undefined, isStr) !== undefined ||
        (probeKeys &&
          COUNT_PROBES.some((probe) => engine.findIn(candidate, key, probe, isStr) !== undefined)),
    );
  const instance: IntlInstance<unknown, TLocale, string> = {
    t: createT<string>(engine, "", (key) => has(key)),
    getLocale,
    setLocale: deps.setLocale,
    preloadLocale: (locale) => deps.loadChain(locale),
    loadNamespace: (namespace, locale = getLocale()) => deps.loadChain(locale, namespace),
    has,
    getSnapshot: deps.getSnapshot,
    subscribe: deps.subscribe,
  };
  // Non-enumerable internal hooks: the `onMissing` reporter for `@typedintl/core/errors`, `pin` and
  // `withTimeZone`.
  return Object.defineProperties(instance, {
    [REPORT_MISSING]: { value: engine.reportMissing },
    [PIN_LOCALE]: { value: pin },
    [WITH_TIME_ZONE]: { value: withTimeZone },
  });
}

/** `viewOf` over `deps`: one view per pinned locale and time zone, created on first use. */
function createViewCache<TLocale extends string>(
  deps: Omit<ViewDeps<TLocale>, "viewOf">,
): ViewDeps<TLocale>["viewOf"] {
  const views = new Map<string, View<TLocale>>();
  // Only keys of `locales` are pinned, but time zones come from callers: stay bounded.
  const viewOf: ViewDeps<TLocale>["viewOf"] = (pinned, zone) =>
    cached(views, `${pinned ?? ""}\0${zone ?? ""}`, () => createView(shared, pinned, zone));
  const shared: ViewDeps<TLocale> = { ...deps, viewOf };
  return viewOf;
}

/**
 * Create a lightweight, isolated translation instance with zero global mutable state.
 *
 * Lookups walk the chain: active locale → its BCP 47 parents present in `locales` (`fr-CA` → `fr`)
 * → `fallbackLocale` → `defaultLocale`. `t()` never throws (unless `onMissing` / `missing` do).
 * The active locale starts at `options.locale` (when it is a key of `locales`), else `defaultLocale`.
 *
 * @param options - Locales, syntax, loader and missing-message behaviour.
 * @returns An instance with a typed `t`, locale switching, lazy loading and change subscription.
 * @example
 * ```ts
 * const intl = createIntl({
 *   defaultLocale: "en",
 *   locales: { en: { hello: "Hello {name}" }, th: undefined },
 *   load: (locale) => import(`./locales/${locale}.json`, { with: { type: "json" } }),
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
  type Instance = IntlInstance<NonNullable<TLocales[TDefaultLocale]>, TLocale, TSyntax["id"]>;
  const {
    syntax = simpleSyntax,
    fallbackLocale,
    defaultLocale,
    load,
    onMissing,
    locales,
    missing = "key",
    timeZone,
  } = options;
  const isKnown = (locale: string): locale is TLocale => Object.hasOwn(locales, locale);

  let activeLocale: TLocale =
    options.locale !== undefined && isKnown(options.locale) ? options.locale : defaultLocale;
  // A Map, not a plain object: locale keys like `constructor` / `__proto__` must not hit the prototype.
  const catalogs = new Map<string, Catalog>();
  for (const locale of Object.keys(locales)) {
    const entry: unknown = locales[locale];
    if (isObj(entry)) catalogs.set(locale, entry);
  }
  let snapshot = 0;
  const listeners = new Set<(locale: TLocale) => void>();
  const notify = (): void => {
    snapshot++;
    for (const listener of listeners) listener(activeLocale);
  };

  let switchSeq = 0;
  const chainFor = createChainResolver(locales, fallbackLocale, defaultLocale);
  const { loadChain, chainReady } = createLoader({
    load,
    locales,
    catalogs,
    chainFor,
    notify,
  });

  const setLocale = (locale: TLocale): Promise<void> => {
    if (!isKnown(locale) || (!load && !catalogs.has(locale))) {
      return Promise.reject(new Error(`[typedintl] Unknown locale "${locale}"`));
    }
    const id = ++switchSeq;
    const activate = (): void => {
      if (id === switchSeq && activeLocale !== locale) {
        activeLocale = locale;
        notify();
      }
    };
    if (chainReady(locale)) {
      activate();
      return RESOLVED;
    }
    return loadChain(locale).then(activate);
  };

  const viewOf = createViewCache<TLocale>({
    engine: { catalogs, syntax, chainFor, onMissing, missing },
    getActive: () => activeLocale,
    setLocale,
    loadChain,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isKnown,
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow the erased view to the default locale catalog and syntax types
  return viewOf(undefined, timeZone) as Instance;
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
