import {
  DEFAULT_CACHE_SIZE,
  isFn,
  isObj,
  isQuiet,
  isSafeKey,
  isSafeTree,
  mergeObj,
  own,
  parentLocales,
} from "@typedintl/shared";
import { keyOf } from "./helpers.js";
import { handleState } from "./namespace.js";
import { createCheckedFormat, type ReportMissing, type TryFormat } from "./params-check.js";
import { PLAIN } from "./plain.js";
import { simpleSyntax } from "./syntax.js";
import { trustedCatalogs } from "./trust.js";
import type {
  CatalogLoader,
  CreateIntlOptions,
  FormatContext,
  IntlInstance,
  MessageDescriptor,
  MissingBehavior,
  MissingTranslationEvent,
  StrictParams,
  SyntaxAdapter,
  TranslationFn,
} from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

type Catalog = Record<string, unknown>;
type Params = Record<string, unknown> | undefined;
type CheckOptions = Parameters<typeof createCheckedFormat>[0];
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

/**
 * Same well-known symbol in every bundle copy: `view[NAMESPACE_KEY](namespace)` is the string a
 * namespace value (or a dotted name) is stored under, for `useTranslations(namespace)`.
 */
const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");
/**
 * Internal hook: `instance[SCOPE_STORE]` lets `useTranslations(ns)` and `useErrorClient()`
 * subscribe to one namespace (plus locale/base changes) instead of every load on the instance.
 */
const SCOPE_STORE = Symbol.for("typedintl.scopeStore");

interface ScopeStore<TLocale extends string = string> {
  readonly getSnapshot: (namespace: string) => number;
  readonly subscribe: (namespace: string, listener: (locale: TLocale) => void) => () => void;
}

/** Whether namespace `first` and loaded namespace `second` are the same or nest inside each other. */
const relatedNamespace = (first: string, second: string): boolean =>
  first === second || first.startsWith(`${second}.`) || second.startsWith(`${first}.`);

const bumpCount = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

const bumpSubtrees = (map: Map<string, number>, locale: string, ns: string): void => {
  let dot = ns.lastIndexOf(".");
  while (dot !== -1) {
    bumpCount(map, `${locale}\0${ns.slice(0, dot)}`);
    dot = ns.lastIndexOf(".", dot - 1);
  }
};

function createNotifier<TLocale extends string>(
  getActiveLocale: () => TLocale,
  chainFor: (locale: string) => readonly string[],
) {
  let snapshot = 0;
  let baseSnapshot = 0;
  const nsVersions = new Map<string, number>();
  const subtreeVersions = new Map<string, number>();
  const listeners = new Set<(locale: TLocale) => void>();
  const nsListeners = new Map<string, Set<(locale: TLocale) => void>>();
  const notify = (
    changedScopes?: readonly (readonly [locale: string, namespace: string])[],
  ): void => {
    snapshot++;
    const active = getActiveLocale();
    if (changedScopes === undefined || changedScopes.some(([, ns]) => ns === "")) {
      baseSnapshot++;
      for (const listener of listeners) listener(active);
      for (const set of nsListeners.values()) for (const listener of set) listener(active);
      return;
    }
    const touched = new Set<string>();
    for (const [locale, ns] of changedScopes) {
      bumpCount(nsVersions, `${locale}\0${ns}`);
      bumpSubtrees(subtreeVersions, locale, ns);
      touched.add(ns);
    }
    for (const listener of listeners) listener(active);
    for (const [key, set] of nsListeners) {
      if ([...touched].some((ns) => relatedNamespace(key, ns))) {
        for (const listener of set) listener(active);
      }
    }
  };
  const getScopeSnapshot = (locale: string, namespace: string): number => {
    let version = baseSnapshot;
    for (const candidate of chainFor(locale)) {
      version += subtreeVersions.get(`${candidate}\0${namespace}`) ?? 0;
      for (let prefix = namespace; ;) {
        version += nsVersions.get(`${candidate}\0${prefix}`) ?? 0;
        const dot = prefix.lastIndexOf(".");
        if (dot === -1) break;
        prefix = prefix.slice(0, dot);
      }
    }
    return version;
  };
  return {
    getSnapshot: () => snapshot,
    notify,
    subscribe: (listener: (locale: TLocale) => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getScopeSnapshot,
    subscribeScope: (namespace: string, listener: (locale: TLocale) => void): (() => void) => {
      let set = nsListeners.get(namespace);
      if (set === undefined) nsListeners.set(namespace, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) nsListeners.delete(namespace);
      };
    },
  };
}

/** The key a namespace argument (a value from `defineMessages`, or a dotted name) reads under. */
type NamespaceKeyOf = (namespace: unknown) => string;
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
 * Dotted keys walked per catalog (`null` for a miss). A load that changes a stored catalog in place
 * forgets its walks (see {@link mergeAtPath}); an app that mutates a catalog after handing it over
 * gets stale walks, and stale flat keys too: `t()` keeps what it found per key (see `KeyEntry`).
 */
const walks = new WeakMap<object, Map<string, unknown>>();
/** The catalog {@link walk} reads: set right before each call, so no closure per lookup. */
let walkRoot: unknown;
const walk = (key: string): unknown => {
  let node = walkRoot;
  for (const segment of key.split(".")) node = step(node, segment);
  return node ?? null;
};

/**
 * Reads a flat key first (`"a.b"` as one property), then walks the dotted path once per catalog
 * (a 4-segment key took ~4x a flat one). `split` is kept on purpose: V8 caches its result for
 * repeated keys, which beats `indexOf` + `slice` walks (fresh substrings must be internalized
 * before every property lookup).
 */
const getVal = (root: Catalog | undefined, key: string): unknown => {
  const flat = own(root, key);
  if (flat != null || !key.includes(".") || root === undefined) return flat;
  let memo = walks.get(root);
  if (memo === undefined) walks.set(root, (memo = new Map<string, unknown>()));
  walkRoot = root;
  return cached(memo, key, walk);
};

/**
 * Bumped by every change to a stored catalog ({@link mergeAtPath}, a bundled namespace joining):
 * `t()` finds its keys again.
 */
let revision = 0;
/**
 * What a translator's `t()` found for one key: a scoped translator joins its key once here
 * (`t.scope(namespace)`, `loadNamespace(namespace)`: a fresh `prefix + key` on every call would
 * defeat V8's `split` cache), and every translator keeps one per key `t()` reads. With it, a key
 * costs one `Map` lookup, on a namespace as on a whole catalog, and a message the syntax outputs
 * as it is (`PLAIN`) is not formatted again. The rest is found again when the active locale or
 * a stored catalog changes (see `createFormatEntry`), and what was found for the locale before
 * is kept too, so switching back and forth between two locales finds nothing again.
 */
interface KeyEntry {
  readonly key: string;
  cur: Found;
  old: Found;
}

/**
 * What a key resolved to: the {@link revision} and active locale it was found for, the first
 * locale along that locale's chain holding a string at the key (`undefined`: none; a fallback
 * when it is not the active locale, the chain's first), its template, and whether the syntax
 * outputs it as it is.
 */
interface Found {
  readonly rev: number;
  readonly loc: string;
  readonly at: string | undefined;
  readonly tpl: string;
  readonly plain: boolean;
}

/** Every `Found` from one literal, so V8 sees one shape where `t()` reads them. */
// oxlint-disable-next-line eslint/max-params -- one positional literal per field: no options object to allocate
const newFound = (rev: number, loc: string, at?: string, tpl = "", plain = false): Found => ({
  rev,
  loc,
  at,
  tpl,
  plain,
});

/** Found for no locale yet. */
const UNRESOLVED = /*#__PURE__*/ newFound(-1, "");

/** The catalog {@link hasCandidate} reads, set before each `resolveKey` call (no closure per call). */
let probeRoot: Catalog | undefined;
const hasCandidate = (candidate: string): boolean => getVal(probeRoot, candidate) != null;

function unwrapModuleDefault(raw: unknown): unknown {
  return isObj(raw) && Symbol.toStringTag in raw ? raw["default"] : raw;
}

function getDescriptorParams(arg: unknown): Params {
  if (!isObj(arg)) return undefined;
  const params = own(arg, "params");
  return isObj(params) ? params : undefined;
}

/** The objects {@link mergeAtPath} made: only the stored catalogs hold them. */
const madeHere = new WeakSet<object>();

/**
 * Merge of `data` at `path`. The ancestors on the path that this function made are updated in
 * place (their walks forgotten); any other ancestor (a catalog given to `createIntl`) is copied
 * once, and the copy is updated by later loads. So a load costs its path and `data`, and loading N
 * namespaces costs O(N): copying the locale's top level on every load made 4000 loads take ~1 s.
 * Only `data` (plus any existing subtree at the path) is sanitized. Into an empty slot, data with
 * only safe keys is stored as it is, like the catalogs given to `createIntl` (copying an 8k-key
 * locale took ~1 ms); a catalog the build verified (`trustedCatalog`) is stored without the key
 * scan in production (development still scans it, and throws when a trusted catalog was changed
 * to hold an unsafe key). A catalog or namespace an app handed over is never changed.
 */
function mergeAtPath(
  base: Catalog | undefined,
  path: readonly string[],
  index: number,
  data: Catalog,
): Catalog {
  revision++;
  const segment = path[index];
  if (segment === undefined) {
    if (base !== undefined) return mergeObj(base, data);
    if (!trustedCatalogs.has(data)) return isSafeTree(data) ? data : mergeObj({}, data);
    // Inline so production bundles fold the check and drop the message.
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production" &&
      !isSafeTree(data)
    ) {
      throw new Error(
        "[typedintl] A catalog marked with trustedCatalog() holds a key named __proto__, constructor or prototype, or nests deeper than 64 levels: it was changed after the build verified it. Do not mutate trusted catalogs.",
      );
    }
    return data;
  }
  if (!isSafeKey(segment)) return base ?? {};
  const child = own(base, segment);
  let node = base;
  if (node === undefined || !madeHere.has(node)) madeHere.add((node = { ...base }));
  walks.delete(node);
  node[segment] = mergeAtPath(isObj(child) ? child : undefined, path, index + 1, data);
  return node;
}

/**
 * `missing` for an app that sets none: `"key"` outside production (the key shows what is missing),
 * `"empty"` in production, so users never see a raw key (the chain already ended at the main
 * language). Bundlers replace `process.env.NODE_ENV`, Vite's dev server too without defining
 * `process`, so it is read as written, guarded by `try`, not `typeof process`: a browser in
 * development still gets the key. Where nothing replaced it and there is no `process`, the build
 * counts as production, as form errors do (`forms/format.ts`), so a browser bundle and the server
 * it hydrates from agree.
 *
 * @internal
 */
export function defaultMissing(): MissingBehavior {
  try {
    return process.env.NODE_ENV === "production" ? "empty" : "key";
  } catch {
    return "empty";
  }
}

/**
 * The handler errors already logged, as `name` and message: each distinct error is logged once,
 * and at most {@link MAX_LOGGED} of them in all (a handler that throws on every miss stays quiet).
 */
const loggedErrors = new Set<string>();
const MAX_LOGGED = 10;

/**
 * `handler`, never throwing: `t()` must not fail because `onMissing` or a `missing` function did.
 * Each distinct error is logged once, and a failed call answers what the default `missing` would
 * (`""` in production, the key elsewhere: see `defaultMissing`).
 */
function contain<TResult>(
  handler: (event: MissingTranslationEvent) => TResult,
  name: string,
): (event: MissingTranslationEvent) => TResult | string {
  return (event) => {
    try {
      return handler(event);
    } catch (error) {
      // `typeof`, not `String()`: a thrown object's own `toString` could throw again.
      const id = `${name}\0${error instanceof Error ? error.message : typeof error}`;
      if (!loggedErrors.has(id) && loggedErrors.size < MAX_LOGGED) {
        loggedErrors.add(id);
        console.error(`[typedintl] ${name} threw:`, error);
      }
      return defaultMissing() === "empty" ? "" : event.key;
    }
  };
}

/** An instance's `missing`: a function contained (see `contain`), else the option or the default. */
function missingBehavior(missing: MissingBehavior | undefined): MissingBehavior {
  return typeof missing === "function"
    ? contain(missing, "missing")
    : (missing ?? defaultMissing());
}

/**
 * What a miss renders under `behavior`.
 *
 * @internal
 */
export function resolveMissing(behavior: MissingBehavior, event: MissingTranslationEvent): string {
  if (typeof behavior === "function") return behavior(event);
  return behavior === "empty" ? "" : event.key;
}

/** Lookup and formatting primitives bound to one intl instance's state. */
interface Engine {
  /**
   * The value at `key` in `locale` that passes `expect`. A `resolveKey` that throws skips the
   * locale and reports a `format-error` miss.
   */
  readonly findIn: (locale: string, key: string, params: Params, expect: Expect) => unknown;
  /** Whether `locale` has a string at `key`, as `findIn` finds it, reporting nothing (`has()`). */
  readonly hasIn: (locale: string, key: string, params: Params) => boolean;
  readonly find: (
    key: string,
    params: Params,
    expect: Expect,
  ) => { readonly value: unknown; readonly locale: string } | undefined;
  readonly formatMessage: (key: string, params: Params) => unknown;
  /** `formatMessage` of `entry.key`, finding the template through the entry (`t()`). */
  readonly formatEntry: (entry: KeyEntry, params: Params) => unknown;
  /** Formats a call's first template (checked outside production). */
  readonly tryFormat: TryFormat;
  /**
   * `key` formatted from the first locale along the active chain (after `after`, if given) that
   * has it and formats (the main language last), reporting a fallback; `FORMAT_FAILED` when none
   * does.
   */
  readonly formatAfter: (key: string, params: Params, after?: string) => unknown;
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
  /** The param check, with the `strictParams` option; set only outside production. */
  readonly checked?: ((options: Omit<CheckOptions, "strict">) => TryFormat) | undefined;
}

/**
 * An engine's `tryFormat`: formats one template; a throwing adapter is reported and yields
 * `FORMAT_FAILED`. With `report` (the instance has `onMissing`), the adapter's context also
 * reports an absent argument, as `missing-params` of the key being formatted.
 */
function createTryFormat(
  syntax: SyntaxAdapter,
  context: FormatContext | undefined,
  report: ReportMissing | undefined,
): Engine["tryFormat"] {
  if (report === undefined) {
    // Nothing reports the key being formatted: no bookkeeping.
    return (_key, template, params, locale) => {
      try {
        return syntax.format(template, params ?? undefined, locale, context);
      } catch {
        return FORMAT_FAILED;
      }
    };
  }
  /** The key being formatted (formatting is synchronous). */
  let formatting = "";
  const formatContext: FormatContext = {
    ...context,
    reportMissingParam: (param) => {
      report(formatting, { reason: "missing-params", param });
    },
  };
  return (key, template, params, locale) => {
    // A tag renderer may call `t()` of this instance while it formats: restore the outer key.
    const outer = formatting;
    formatting = key;
    try {
      return syntax.format(template, params ?? undefined, locale, formatContext);
    } catch (error) {
      report(key, { reason: "format-error", error });
      return FORMAT_FAILED;
    } finally {
      formatting = outer;
    }
  };
}

/**
 * An engine's `tryFormat`, checking params outside production: `deps.checked` is the check, set
 * by {@link withParamCheck} (once per instance: reading `process.env` costs ~0.2 µs in Node, a
 * read per view made a third of `createIntl`). Its guard is inline, so production builds fold it
 * and drop the check with its module; every guard of the check has this form:
 * - `__TYPEDINTL_DEV__` is the Vite plugin's mark of a dev server, whose browser code reads
 *   `process.env.NODE_ENV` (replaced) with no `process`.
 * - Deno runs as production: its `process.env` throws without `--allow-env`. No `try`: Rollup
 *   (Vite 7 and older) keeps all code inside one, so the check would ship.
 */
function createFormats(deps: EngineDeps, reportMissing: ReportMissing): TryFormat {
  const { syntax, context, onMissing, checked } = deps;
  if (checked !== undefined) {
    return checked({
      syntax,
      report: reportMissing,
      reportsEvents: onMissing !== undefined,
      make: (report) => createTryFormat(syntax, context, report),
    });
  }
  return createTryFormat(syntax, context, onMissing === undefined ? undefined : reportMissing);
}

/**
 * An engine's `formatEntry`. The first locale along the active locale's chain with a string at the
 * entry's key is kept in the entry until the active locale or a stored catalog changes: what
 * `formatAfter` finds, without its lookups. A syntax with `resolveKey` finds keys from params, so
 * with one every call looks its key up.
 */
function createFormatEntry(
  { catalogs, syntax, getLocale, chainFor, onMissing }: EngineDeps,
  engine: Omit<Engine, "formatEntry">,
): Engine["formatEntry"] {
  const { tryFormat, formatAfter, formatMessage, missingValue, reportMissing } = engine;
  if (syntax.resolveKey !== undefined) return (entry, params) => formatMessage(entry.key, params);
  const format: unknown = Reflect.get(syntax, "format");
  const plain: unknown = isFn(format) ? Reflect.get(format, PLAIN) : undefined;
  const resolve = (key: string, locale: string): Found => {
    const chain = chainFor(locale);
    for (const at of chain) {
      const catalog = catalogs.get(at);
      walkRoot = catalog;
      const tpl = own(catalog, key) ?? walk(key);
      if (typeof tpl === "string") {
        return newFound(revision, locale, at, tpl, isFn(plain) && plain(tpl) === true);
      }
    }
    return newFound(revision, locale);
  };
  return (entry, params) => {
    const locale = getLocale();
    let cur = entry.cur;
    if (cur.rev !== revision || cur.loc !== locale) {
      const { old } = entry;
      entry.old = cur;
      cur = old.rev === revision && old.loc === locale ? old : resolve(entry.key, locale);
      entry.cur = cur;
    }
    const { key } = entry;
    const { at } = cur;
    if (at === undefined) return missingValue(key);
    const result = cur.plain ? cur.tpl : tryFormat(key, cur.tpl, params, at, false);
    if (result === FORMAT_FAILED) {
      // The later locales, as `formatAfter` tries them after a failure.
      const rest = formatAfter(key, params, at);
      return rest === FORMAT_FAILED ? missingValue(key) : rest;
    }
    if (at !== locale && onMissing !== undefined) reportMissing(key, { fallbackLocale: at });
    return result;
  };
}

const createEngine = (deps: EngineDeps): Engine => {
  const engine = createLookups(deps);
  return { ...engine, formatEntry: createFormatEntry(deps, engine) };
};

const createLookups = (deps: EngineDeps): Omit<Engine, "formatEntry"> => {
  const { catalogs, syntax, getLocale, chainFor, onMissing, missing } = deps;

  const reportMissing = (key: string, detail?: Partial<MissingTranslationEvent>) => {
    const event: MissingTranslationEvent = { locale: getLocale(), key, ...detail };
    if (!isQuiet()) onMissing?.(event);
    return event;
  };

  /** Neither `onMissing` nor a `missing` function can see the event: skip building it. */
  const silent = onMissing === undefined && typeof missing !== "function";

  /** The value at `key` in `locale`; a throwing `resolveKey` skips the locale (reported if `report`). */
  const valueIn = (locale: string, key: string, params: Params, report: boolean): unknown => {
    const catalog = catalogs.get(locale);
    if (!catalog) return undefined;
    let resolvedKey = key;
    try {
      if (syntax.resolveKey !== undefined) {
        probeRoot = catalog;
        resolvedKey = syntax.resolveKey(key, locale, params, hasCandidate) ?? key;
      }
    } catch (error) {
      // e.g. `Intl.PluralRules` rejecting a non-BCP 47 locale key: skip this locale, never throw.
      if (report) reportMissing(key, { reason: "format-error", error });
      return undefined;
    }
    return getVal(catalog, resolvedKey);
  };

  const findIn: Engine["findIn"] = (locale, key, params, expect) => {
    const value = valueIn(locale, key, params, true);
    return expect(value) ? value : undefined;
  };

  // `has()` never calls `onMissing`, not even when the syntax's `resolveKey` throws.
  const hasIn: Engine["hasIn"] = (locale, key, params) =>
    isStr(valueIn(locale, key, params, false));

  const missingValue = (key: string): string => {
    if (silent) return missing === "empty" ? "" : key;
    return resolveMissing(missing, reportMissing(key));
  };

  /** First non-string-mode match along the chain (for `list` / `map`), reporting fallbacks. */
  const find: Engine["find"] = (key, params, expect) => {
    const active = getLocale();
    for (const locale of chainFor(active)) {
      const value = findIn(locale, key, params, expect);
      if (value === undefined) continue;
      if (locale !== active && onMissing !== undefined)
        reportMissing(key, { fallbackLocale: locale });
      return { value, locale };
    }
    reportMissing(key);
    return undefined;
  };

  const tryFormat = createFormats(deps, reportMissing);

  /** `key` from the chain's first locale, or the one after `after` (a call's later templates). */
  const formatAfter: Engine["formatAfter"] = (key, params, after) => {
    const chain = chainFor(getLocale());
    const start = after === undefined ? 0 : chain.indexOf(after) + 1;
    let again = start > 0;
    // An indexed loop: with `for…of` here, `t("simple")` was ~20% slower.
    for (let index = start; index < chain.length; index++) {
      const locale = chain[index] ?? "";
      const template = findIn(locale, key, params, isStr);
      if (typeof template !== "string") continue;
      const result = tryFormat(key, template, params, locale, again);
      if (result !== FORMAT_FAILED) {
        // The chain starts with the active locale; the event is built only for `onMissing`.
        if (index > 0 && onMissing !== undefined) reportMissing(key, { fallbackLocale: locale });
        return result;
      }
      again = true;
    }
    return FORMAT_FAILED;
  };

  const formatMessage: Engine["formatMessage"] = (key, params) => {
    const result = formatAfter(key, params);
    return result === FORMAT_FAILED ? missingValue(key) : result;
  };

  return {
    findIn,
    hasIn,
    find,
    formatMessage,
    tryFormat,
    formatAfter,
    missingValue,
    reportMissing,
  };
};

/** `t.list()`: every string entry of an array message, formatted. */
const translateList = (engine: Engine, key: string, params: Params): unknown[] => {
  const found = engine.find(key, params, Array.isArray);
  const out: unknown[] = [];
  if (found && Array.isArray(found.value)) {
    found.value.forEach((item: unknown, index: number) => {
      if (typeof item !== "string") return;
      const itemKey = `${key}.${index}`;
      let result = engine.tryFormat(itemKey, item, params, found.locale);
      // An item that fails to format tries the rest of the chain (the main language last).
      if (result === FORMAT_FAILED) result = engine.formatAfter(itemKey, params, found.locale);
      out.push(result === FORMAT_FAILED ? engine.missingValue(itemKey) : result);
    });
  }
  return out;
};

/**
 * `t.map(arg, cb)`: maps array entries to callbacks, with per-field formatters for objects. A field
 * named `then` is left out (read it with `t("key.0.then")`): its formatter would make the item a
 * thenable, which an `async` callback returning it never settles.
 */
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
            Object.keys(element)
              .filter((field) => field !== "then")
              .map((field) => [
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
 * Longest key the memos below store: keys can come from callers (a `t.match` value, a dynamic
 * key, a locale), and a long one is rarely repeated, so storing it would only retain memory.
 */
const MAX_MEMO_KEY = 256;
/** Values kept per `t.match` base: an enum has a few; more are ids or free text. */
const MAX_MATCH_VALUES = 64;

/**
 * `cache.get(key)`, else `make()`, stored unless `key` is longer than {@link MAX_MEMO_KEY}. A full
 * cache starts over: keys can come from callers (locales, time zones, dynamic keys), and
 * rebuilding an entry is cheap.
 */
const cached = <TValue>(
  cache: Map<string, TValue>,
  key: string,
  make: (key: string) => TValue,
): TValue => {
  let value = cache.get(key);
  if (value === undefined) {
    value = make(key);
    if (key.length <= MAX_MEMO_KEY) {
      if (cache.size >= DEFAULT_CACHE_SIZE) cache.clear();
      cache.set(key, value);
    }
  }
  return value;
};

/** Every field set here, so entries share one shape and hold their fields in the object. */
const newEntry = (key: string): KeyEntry => ({ key, cur: UNRESOLVED, old: UNRESOLVED });

/**
 * The entries of the translators of one scope (a prefix) in the views of one locale (pinned, or
 * the active one), shared by those views: a time zone changes no key's template, so 300 time-zoned
 * views keep one entry per key, not 300.
 */
interface ScopeEntries {
  /** By key relative to the scope (see `KeyEntry`): the newest generation. */
  joined: Map<string, KeyEntry>;
  /**
   * The generation `joined` replaced when it filled up, read after it: a working set of up to twice
   * {@link DEFAULT_CACHE_SIZE} keys stays cached, and memory stays bounded by the two maps.
   */
  previous: Map<string, KeyEntry> | undefined;
  /** `t.match`'s, by base, then value. */
  matched: Map<string, Map<string, KeyEntry>> | undefined;
  matchCount: number;
}

const newEntries = (): ScopeEntries => ({
  joined: new Map(),
  previous: undefined,
  matched: undefined,
  matchCount: 0,
});

/**
 * A miss in `joined`: the entry of the previous generation, else a new one. A full map becomes the
 * previous generation rather than being cleared, so one more key than fits does not drop every
 * entry. An entry found in the previous generation stays there (moving it back would make a loop
 * over more keys than `joined` holds evict what it is about to read).
 */
const remember = (shared: ScopeEntries, prefix: string, key: string): KeyEntry => {
  const kept = shared.previous?.get(key);
  if (kept !== undefined) return kept;
  const entry = newEntry(prefix + key);
  if (key.length <= MAX_MEMO_KEY) {
    if (shared.joined.size >= DEFAULT_CACHE_SIZE) {
      shared.previous = shared.joined;
      shared.joined = new Map();
    }
    shared.joined.set(key, entry);
  }
  return entry;
};

/** What every translator of a view shares. */
interface TranslatorLookups {
  readonly hasKey: (key: string) => boolean;
  readonly keyOfNamespace: NamespaceKeyOf;
  /** The {@link ScopeEntries} of `prefix` for this view's locale. */
  readonly entriesOf: (prefix: string) => ScopeEntries;
}

const createT = <TSyntaxId extends string>(
  engine: Engine,
  prefix: string,
  lookups: TranslatorLookups,
  /** The root translator's `scope`: a namespace scopes from the root, whoever asks. */
  rootScope?: (namespace: unknown, subtree?: string) => TranslationFn<unknown, TSyntaxId>,
): TranslationFn<unknown, TSyntaxId> => {
  const { hasKey, keyOfNamespace, entriesOf } = lookups;
  // A scoped key is joined once and reused (see `KeyEntry`): a fresh `prefix + key` on every call
  // would defeat V8's `split` cache and re-walk every segment of a deep namespace. Scoped
  // translators hold only `engine` and a prefix, so one per namespace is reused too (servers scope
  // on every request). The memos are created on first use: most translators never scope or match.
  let entries: ScopeEntries | undefined;
  let scopes: Map<string, TranslationFn<unknown, TSyntaxId>> | undefined;
  // `t()` reads every key through its entry, the root too; the other methods join only scoped keys.
  const entryOf = (arg: unknown): KeyEntry => {
    const key = keyOf(arg);
    const shared = (entries ??= entriesOf(prefix));
    return shared.joined.get(key) ?? remember(shared, prefix, key);
  };
  const keyFor = prefix ? (arg: unknown): string => entryOf(arg).key : keyOf;
  const scope = (namespace: unknown, subtree?: string): TranslationFn<unknown, TSyntaxId> => {
    // A name is relative to this translator's scope; a namespace is not: its words are at its id,
    // so it scopes from the root (the same translator whichever translator asks).
    if (rootScope !== undefined && typeof namespace !== "string") {
      return rootScope(namespace, subtree);
    }
    const base = keyOfNamespace(namespace);
    return cached(
      (scopes ??= new Map<string, TranslationFn<unknown, TSyntaxId>>()),
      subtree === undefined ? base : `${base}.${subtree}`,
      makeScope,
    );
  };
  const makeScope = (name: string): TranslationFn<unknown, TSyntaxId> =>
    createT<TSyntaxId>(engine, `${prefix}${name}.`, lookups, rootScope ?? scope);
  // `t.match` keeps an entry per base, then value, as `t()` per key (a fresh key would be found
  // again on every call). Bounded in total: past DEFAULT_CACHE_SIZE values it starts over, a base
  // keeps MAX_MATCH_VALUES values, and a long value (or base) is joined per call, never stored.
  /** The entry of `base.value`; past the cache, only the joined key (no entry to allocate). */
  const matchEntry = (base: string, value: string): KeyEntry | string => {
    const shared = (entries ??= entriesOf(prefix));
    const matched = (shared.matched ??= new Map<string, Map<string, KeyEntry>>());
    let values = matched.get(base);
    const hit = values?.get(value);
    if (hit !== undefined) return hit;
    const key = `${base}.${value}`;
    if (key.length > MAX_MEMO_KEY || (values !== undefined && values.size >= MAX_MATCH_VALUES)) {
      return key;
    }
    const entry = newEntry(key);
    if (shared.matchCount >= DEFAULT_CACHE_SIZE) {
      matched.clear();
      shared.matchCount = 0;
      values = undefined;
    }
    if (values === undefined) matched.set(base, (values = new Map<string, KeyEntry>()));
    values.set(value, entry);
    shared.matchCount++;
    return entry;
  };
  const fn = Object.assign(
    // Params passed with a `msg()` descriptor replace its own params as a whole (no merge).
    (
      arg: string | ((root: never) => unknown) | MessageDescriptor,
      params?: Record<string, unknown>,
    ) => engine.formatEntry(entryOf(arg), params ?? getDescriptorParams(arg)),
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
        const entry = matchEntry(keyFor(arg), String(value));
        return typeof entry === "string"
          ? engine.formatMessage(entry, params)
          : engine.formatEntry(entry, params);
      },
      scope,
      has: (key: string) => hasKey(keyFor(key)),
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
export const createChainResolver = (
  locales: object,
  fallbackLocale: string | undefined,
  defaultLocale: string,
): ((locale: string) => readonly string[]) => {
  const chains = new Map<string, readonly string[]>();
  const build = (locale: string): readonly string[] => {
    const list = new Set([
      locale,
      ...parentLocales(locale, (parent) => Object.hasOwn(locales, parent)),
    ]);
    if (fallbackLocale !== undefined) list.add(fallbackLocale);
    return [...list.add(defaultLocale)];
  };
  return (locale) => cached(chains, locale, build);
};

/** Lazy loading of base catalogs and namespaces, for a locale and its whole fallback chain. */
interface Loader {
  /** Loads that are done, by locale for the base or `locale\0namespace`. */
  readonly done: Set<string>;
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
  readonly catalogs: Map<string, Catalog>;
  readonly chainFor: (locale: string) => readonly string[];
  readonly notify: (
    changedScopes?: readonly (readonly [locale: string, namespace: string])[],
  ) => void;
  readonly internals: IntlInternals | undefined;
}

/**
 * What the namespace runtime (`@typedintl/core/namespace`) adds to {@link createIntlWith}.
 *
 * @internal
 */
export interface IntlInternals {
  /**
   * `false` when loads of `namespace` in `locale` leave `fallback` of its chain out (it loads on
   * demand). Without it, every locale of the chain loads with the locale.
   */
  readonly loadsFallback?:
    | ((locale: string, fallback: string, namespace: string) => boolean)
    | undefined;
  /** Receives a reader of the stored catalogs: `locale`'s value at dotted `path`. */
  readonly reader?:
    | ((
        read: (locale: string, path: string) => unknown,
        baseReady: (locale: string) => boolean,
      ) => void)
    | undefined;
  /**
   * Receives `forget(locale, namespace)`: the next load of the namespace in that locale runs again
   * (a hot-updated catalog module) and merges over what was loaded.
   */
  readonly forgetter?: ((forget: (locale: string, namespace: string) => void) => void) | undefined;
  /** Told the locale of each switch as it is asked for, before any load (`ready()` stores a pick). */
  readonly switching?: ((locale: string) => void) | undefined;
}

const createLoader = ({ load, catalogs, chainFor, notify, internals }: LoaderDeps): Loader => {
  /** Requests in flight, by locale for the base or `locale\0namespace`; each leaves once it settles. */
  const inflight = new Map<string, Promise<void>>();
  // Capture eager bases before any namespace can add a partial catalog.
  const done = new Set(load ? catalogs.keys() : undefined);
  /** A load merged data that no subscriber has been told about yet, as `[locale, namespace]`. */
  let changedScopes: (readonly [locale: string, namespace: string])[] = [];

  internals?.reader?.(
    (locale, path) => getVal(catalogs.get(locale), path),
    (locale) => done.has(locale),
  );
  internals?.forgetter?.((locale, namespace) => {
    done.delete(`${locale}\0${namespace}`);
  });
  const loadOne = (
    loader: CatalogLoader,
    locale: string,
    namespace: string,
    requestKey: string,
  ): Promise<void> => {
    const pending = inflight.get(requestKey);
    if (pending !== undefined) return pending;
    const request = (async () => {
      const data = unwrapModuleDefault(await loader(locale, namespace || undefined));
      // A namespace load that gave no object (unknown names, e.g. from requests) is not kept.
      if (isObj(data)) {
        const path = namespace.length > 0 ? namespace.split(".") : [];
        catalogs.set(locale, mergeAtPath(catalogs.get(locale), path, 0, data));
        changedScopes.push([locale, namespace]);
      } else if (namespace) return;
      done.add(requestKey);
    })().finally(() => {
      inflight.delete(requestKey);
    });
    inflight.set(requestKey, request);
    return request;
  };

  return {
    done,
    loadChain: (locale, namespace = "") => {
      if (!load) return RESOLVED;
      const requests: Promise<void>[] = [];
      for (const candidate of chainFor(locale)) {
        // The requested locale's namespace always loads (once); a fallback's only when it lacks it.
        const key = namespace ? `${candidate}\0${namespace}` : candidate;
        if (done.has(key)) continue;
        if (
          candidate !== locale &&
          (internals?.loadsFallback?.(locale, candidate, namespace) === false ||
            (namespace && isObj(getVal(catalogs.get(candidate), namespace))))
        )
          continue;
        requests.push(loadOne(load, candidate, namespace, key));
      }
      // Loaded already: the same settled promise each time (`use(intl.loadNamespace(ns))` renders
      // with it instead of suspending again).
      if (requests.length === 0) return RESOLVED;
      // Subscribers hear once per chain, after every request settled (a failure included), not
      // once per locale: `fr-CA -> fr -> en` re-rendered a React tree three times.
      return Promise.allSettled(requests).then((results) => {
        if (changedScopes.length > 0) {
          const scopes = changedScopes;
          changedScopes = [];
          notify(scopes);
        }
        for (const result of results) if (result.status === "rejected") throw result.reason;
        return undefined;
      });
    },
    // A fallback that loads on demand keeps this `false` until it loaded: `setLocale` then goes
    // through `loadChain`, which skips it.
    chainReady: (locale) => !load || chainFor(locale).every((candidate) => done.has(candidate)),
  };
};

type View<TLocale extends string> = IntlInstance<unknown, TLocale, string>;

const unknownLocale = (locale: string): Promise<never> =>
  Promise.reject(new Error(`[typedintl] Unknown locale "${locale}"`));

/** State shared by an instance and its locale-pinned and time-zoned views. */
interface ViewDeps<TLocale extends string> {
  readonly engine: Omit<EngineDeps, "getLocale" | "context">;
  readonly getActive: () => TLocale;
  readonly setLocale: (locale: TLocale) => Promise<void>;
  readonly loadChain: (locale: string, namespace?: string) => Promise<void>;
  readonly getSnapshot: () => number;
  readonly subscribe: (listener: (locale: TLocale) => void) => () => void;
  readonly getScopeSnapshot: (locale: string, namespace: string) => number;
  readonly subscribeScope: (namespace: string, listener: (locale: TLocale) => void) => () => void;
  /** The view pinned to `locale` (`undefined`: following the active locale) in `timeZone`. */
  readonly viewOf: (locale: TLocale | undefined, timeZone: string | undefined) => View<TLocale>;
  readonly isKnown: (locale: string) => locale is TLocale;
  readonly keyOfNamespace: NamespaceKeyOf;
  /** The {@link ScopeEntries} of `prefix` in the views of `locale` (`undefined`: the active one). */
  readonly entriesOf: (locale: TLocale | undefined, prefix: string) => ScopeEntries;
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
  const has = (key: string, target: string = getLocale()): boolean => {
    for (const candidate of chainFor(target)) {
      if (engine.hasIn(candidate, key, undefined)) return true;
      if (probeKeys) {
        for (const probe of COUNT_PROBES) {
          if (engine.hasIn(candidate, key, probe)) return true;
        }
      }
    }
    return false;
  };
  const instance: IntlInstance<unknown, TLocale, string> = {
    t: createT<string>(engine, "", {
      hasKey: has,
      keyOfNamespace: deps.keyOfNamespace,
      entriesOf: (prefix) => deps.entriesOf(pinned, prefix),
    }),
    getLocale,
    setLocale: deps.setLocale,
    preloadLocale: (locale) => deps.loadChain(locale),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Both overloads: a name resolves to nothing, a namespace value to its translator
    loadNamespace: ((namespace: unknown, locale: TLocale = getLocale()) => {
      const key = deps.keyOfNamespace(namespace);
      const loading = deps.loadChain(locale, key);
      if (typeof namespace === "string") return loading;
      const { t } = pin(locale) ?? instance;
      // An erased view scopes by key (its id).
      const scope: unknown = Reflect.get(t, "scope");
      return loading.then((): unknown =>
        isFn(scope) ? Reflect.apply(scope, t, [key]) : undefined,
      );
    }) as View<TLocale>["loadNamespace"],
    has,
    getSnapshot: deps.getSnapshot,
    subscribe: deps.subscribe,
  };
  // Non-enumerable internal hooks: the `onMissing` reporter for `@typedintl/core/errors`, `pin` and
  // `withTimeZone`. One `defineProperty` each: `defineProperties` takes V8 about twice as long,
  // a third of `createIntl`.
  hide(instance, REPORT_MISSING, engine.reportMissing);
  hide(instance, PIN_LOCALE, pin);
  hide(instance, WITH_TIME_ZONE, withTimeZone);
  hide(instance, SCOPE_STORE, {
    getSnapshot: (namespace: string) => deps.getScopeSnapshot(getLocale(), namespace),
    subscribe: deps.subscribeScope,
  } satisfies ScopeStore<TLocale>);
  return hide(instance, NAMESPACE_KEY, deps.keyOfNamespace);
}

/** `target` with a non-enumerable, read-only `key`. */
const hide = <TTarget extends object>(target: TTarget, key: symbol, value: unknown): TTarget =>
  Object.defineProperty(target, key, { value });

/** `viewOf` over `deps`: one view per pinned locale and time zone, created on first use. */
function createViewCache<TLocale extends string>(
  deps: Omit<ViewDeps<TLocale>, "viewOf" | "entriesOf">,
): ViewDeps<TLocale>["viewOf"] {
  const views = new Map<string, View<TLocale>>();
  const entries = new Map<string, ScopeEntries>();
  // Only keys of `locales` are pinned, but time zones come from callers: stay bounded.
  const viewOf: ViewDeps<TLocale>["viewOf"] = (pinned, zone) =>
    cached(views, `${pinned ?? ""}\0${zone ?? ""}`, () => createView(shared, pinned, zone));
  const shared: ViewDeps<TLocale> = {
    ...deps,
    viewOf,
    entriesOf: (pinned, prefix) => cached(entries, `${pinned ?? ""}\0${prefix}`, newEntries),
  };
  return viewOf;
}

/** The loaded catalogs by locale. A Map, not a plain object: keys like `__proto__` must not hit the prototype. */
function catalogMap(locales: Record<string, object | undefined>): Map<string, Catalog> {
  const catalogs = new Map<string, Catalog>();
  for (const locale of Object.keys(locales)) {
    const entry: unknown = locales[locale];
    if (isObj(entry)) catalogs.set(locale, entry);
  }
  return catalogs;
}

/**
 * A namespace imported without the bundler plugin carries its default-locale words: they join the
 * default locale's catalog the first time it is read (no load, no notification: nothing rendered
 * read it before). A bundled one joins every locale's.
 */
function createNamespaceKeyOf(
  catalogs: Map<string, Catalog>,
  done: Set<string>,
  locales: object,
  defaultLocale: string,
): NamespaceKeyOf {
  return (namespace) => {
    if (typeof namespace === "string") return namespace;
    const state = handleState(namespace);
    if (state === undefined) {
      throw new TypeError(
        "[typedintl] Expected a namespace (an import of a catalog module) or a name",
      );
    }
    const { id, words, join } = state;
    // Catalogs the join replaced: what `t()` found in them is found again.
    if (join?.(catalogs, done, locales) === true) revision++;
    const base = catalogs.get(defaultLocale);
    if (words !== undefined && !isObj(base?.[id])) {
      catalogs.set(defaultLocale, mergeAtPath(base, [id], 0, words));
    }
    return id;
  };
}

/**
 * Create a lightweight, isolated translation instance with zero global mutable state.
 *
 * Lookups walk the chain: active locale → its BCP 47 parents present in `locales` (`fr-CA` → `fr`)
 * → `fallbackLocale` → `defaultLocale`. `t()` never throws, not even when `onMissing` or a
 * `missing` function does (each distinct error is logged once, up to 10). The one exception is
 * opt-in: outside production, a param check set to throw (`CreateIntlOptions`; the
 * `createTestIntl` default) throws a `TypeError` for a bad param, so a test fails.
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
  return createIntlWith(options, simpleSyntax);
}

/**
 * `deps` with the param check and its option, only outside production: production builds carry
 * no trace of them (see `createFormats`).
 */
function withParamCheck<TDeps extends object>(
  deps: TDeps,
  options: { readonly strictParams?: StrictParams | undefined },
): TDeps {
  if (
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production"
  ) {
    Object.assign(deps, {
      checked: (check: Omit<CheckOptions, "strict">) =>
        createCheckedFormat({ ...check, strict: options.strictParams ?? "warn" }),
    });
  }
  return deps;
}

/**
 * `createIntl` with `defaultSyntax` for an omitted `options.syntax`. The ICU entries pass their own
 * adapter, so an app that never uses the simple syntax does not bundle it.
 *
 * @internal
 */
export function createIntlWith<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string,
  TSyntax extends SyntaxAdapter,
>(
  options: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>,
  defaultSyntax: SyntaxAdapter,
  internals?: IntlInternals,
): IntlInstance<NonNullable<TLocales[TDefaultLocale]>, keyof TLocales & string, TSyntax["id"]> {
  type TLocale = keyof TLocales & string;
  type Instance = IntlInstance<NonNullable<TLocales[TDefaultLocale]>, TLocale, TSyntax["id"]>;
  const {
    syntax = defaultSyntax,
    fallbackLocale,
    defaultLocale,
    load,
    locales,
    timeZone,
  } = options;
  const onMissing = options.onMissing && contain(options.onMissing, "onMissing");
  const missing = missingBehavior(options.missing);
  const isKnown = (locale: string): locale is TLocale => Object.hasOwn(locales, locale);

  let activeLocale: TLocale =
    options.locale !== undefined && isKnown(options.locale) ? options.locale : defaultLocale;
  const catalogs = catalogMap(locales);
  let switchSeq = 0;
  const chainFor = createChainResolver(locales, fallbackLocale, defaultLocale);
  const { getSnapshot, notify, subscribe, getScopeSnapshot, subscribeScope } = createNotifier(
    () => activeLocale,
    chainFor,
  );
  const { loadChain, chainReady, done } = createLoader({
    load,
    catalogs,
    chainFor,
    notify,
    internals,
  });

  // A locale outside `locales` never reaches the loader: it could be a path (`../../x`), and each
  // one would keep a catalog and request entry.
  const loadKnown = (locale: string, namespace?: string): Promise<void> =>
    isKnown(locale) ? loadChain(locale, namespace) : unknownLocale(locale);

  const setLocale = (locale: TLocale): Promise<void> => {
    if (!isKnown(locale) || (!load && !catalogs.has(locale))) return unknownLocale(locale);
    internals?.switching?.(locale);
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

  const keyOfNamespace = createNamespaceKeyOf(catalogs, done, locales, defaultLocale);

  const engine: ViewDeps<TLocale>["engine"] = withParamCheck(
    { catalogs, syntax, chainFor, onMissing, missing },
    options,
  );
  const viewOf = createViewCache<TLocale>({
    keyOfNamespace,
    engine,
    getActive: () => activeLocale,
    setLocale,
    loadChain: loadKnown,
    getSnapshot,
    subscribe,
    getScopeSnapshot,
    subscribeScope,
    isKnown,
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow the erased view to the default locale catalog and syntax types
  return viewOf(undefined, timeZone) as Instance;
}
