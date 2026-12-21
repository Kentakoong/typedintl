import { isFn, isObj } from "@typedintl/shared";
import type { MissingTranslationEvent, Namespace } from "../core/types.js";

/**
 * What kind of miss an event is, without reading `reason` and `fallbackLocale` by hand:
 * - `"missing"`: no locale had the key.
 * - `"fallback"`: another locale supplied the message.
 * - `"not-loaded"`: the key's namespace had not loaded; its words arrive on a later render.
 * - `"missing-params"`, `"invalid-param"` and `"format-error"`: the message exists but could not be filled or formatted.
 */
export type MissKind =
  | "missing"
  | "fallback"
  | "not-loaded"
  | "missing-params"
  | "format-error"
  | "invalid-param";

/** The kind of a miss event. */
export function missKind(event: MissingTranslationEvent): MissKind {
  if (event.reason !== undefined) return event.reason;
  return event.fallbackLocale === undefined ? "missing" : "fallback";
}

/** Which misses to pick out: every field given must match. */
export interface MissMatch {
  /** The full key that was requested. */
  readonly key?: string | undefined;
  /** Keys that start with this (a namespace id, or `"checkout."`). */
  readonly keyPrefix?: string | undefined;
  /** The kind of miss (one, or any of several). */
  readonly kind?: MissKind | readonly MissKind[] | undefined;
  /** The active locale when the lookup happened. */
  readonly locale?: string | undefined;
  /** The namespace that had not loaded (`not-loaded` misses). */
  readonly namespace?: string | undefined;
  /** The argument the call did not pass (`missing-params` misses). */
  readonly param?: string | undefined;
}

/** Whether `event` is one of the misses `match` picks out. */
export function matchesMiss(event: MissingTranslationEvent, match: MissMatch = {}): boolean {
  const { key, keyPrefix, kind, locale, namespace, param } = match;
  if (key !== undefined && event.key !== key) return false;
  if (keyPrefix !== undefined && !event.key.startsWith(keyPrefix)) return false;
  if (locale !== undefined && event.locale !== locale) return false;
  if (namespace !== undefined && event.namespace !== namespace) return false;
  if (param !== undefined && event.param !== param) return false;
  if (kind === undefined) return true;
  const kinds: readonly MissKind[] = typeof kind === "string" ? [kind] : kind;
  return kinds.includes(missKind(event));
}

/** The error {@link MissRecorder.verify} throws, with the first offending event. */
export class MissError extends Error {
  /** The first miss that was not allowed. */
  readonly event: MissingTranslationEvent;
  /** Its kind. */
  readonly kind: MissKind;
  /** How many misses of a strict kind were recorded. */
  readonly count: number;

  constructor(event: MissingTranslationEvent, count = 1) {
    const kind = missKind(event);
    super(`[typedintl] ${describeMiss(event)}${count > 1 ? ` (and ${count - 1} more)` : ""}`);
    this.name = "MissError";
    this.event = event;
    this.kind = kind;
    this.count = count;
  }
}

/** One miss as a sentence: `"checkout.title" (th) was read before namespace "checkout" loaded`. */
function describeMiss(event: MissingTranslationEvent): string {
  const where = `"${event.key}" (${event.locale})`;
  const kind = missKind(event);
  if (kind === "not-loaded") {
    return `${where} was read before its namespace "${event.namespace ?? ""}" loaded`;
  }
  if (kind === "fallback")
    return `${where} is missing: "${event.fallbackLocale ?? ""}" supplied it`;
  if (kind === "missing-params") {
    return event.param === undefined
      ? `${where} was called without the params its message uses`
      : `${where} was called without "${event.param}"`;
  }
  if (kind === "invalid-param") {
    return `${where} was called with a param of the wrong kind${event.param === undefined ? "" : ` ("${event.param}")`}`;
  }
  if (kind === "format-error") return `${where} could not be formatted`;
  return `${where} is missing in every locale`;
}

/**
 * Which misses `verify()` rejects: `true` is `"not-loaded"` (a read before its words loaded: a
 * test that passes only because the key rendered), a list is those kinds.
 */
export type StrictMisses = boolean | readonly MissKind[];

/** Records misses; `verify()` fails the ones that must not happen. */
export interface MissRecorder {
  /** Every miss so far, in order. */
  readonly events: readonly MissingTranslationEvent[];
  /** Pass as `onMissing` of `createIntl` or `defineI18n`. */
  readonly onMissing: (event: MissingTranslationEvent) => void;
  /** The recorded misses `match` picks out. */
  readonly of: (match?: MissMatch) => MissingTranslationEvent[];
  /** Forget what was recorded. */
  readonly clear: () => void;
  /**
   * Throws a {@link MissError} when a miss of a `strict` kind was recorded. Call it where the test
   * ends (`afterEach(() => misses.verify())`): `onMissing` cannot throw into `t()`, which contains
   * what `onMissing` throws, so the check runs after the reads.
   */
  readonly verify: () => void;
}

/** Options for {@link createMissRecorder}. */
export interface MissRecorderOptions {
  /** The kinds of miss `verify()` rejects. @default false */
  readonly strict?: StrictMisses | undefined;
  /** Called with each miss after it is recorded. */
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
}

const defaultStrict: readonly MissKind[] = ["not-loaded"];

/**
 * A recorder of translation misses with typed events. Wire it as `onMissing`, then assert with
 * `expectNoMisses` instead of matching warning text: the events say which key, locale, namespace
 * and kind, so a reworded warning cannot break a test.
 *
 * @param options - `strict` kinds `verify()` rejects.
 * @returns The recorder.
 * @example
 * ```ts
 * const misses = createMissRecorder({ strict: true });
 * const i18n = defineI18n({ config, load: namespaces(), onMissing: misses.onMissing });
 * afterEach(() => misses.verify()); // a read before its namespace loaded fails the test
 * ```
 */
export function createMissRecorder(options: MissRecorderOptions = {}): MissRecorder {
  return recordMisses(options);
}

/** {@link createMissRecorder} with `events` writable: `createTestIntl`'s `missing` array. */
export function recordMisses(
  options: MissRecorderOptions,
): MissRecorder & { readonly events: MissingTranslationEvent[] } {
  const events: MissingTranslationEvent[] = [];
  const { strict } = options;
  let rejected: readonly MissKind[] = [];
  if (strict === true) rejected = defaultStrict;
  else if (strict !== undefined && strict !== false) rejected = strict;
  return {
    events,
    onMissing: (event) => {
      events.push(event);
      options.onMissing?.(event);
    },
    verify: () => {
      const bad = events.filter((event) => rejected.includes(missKind(event)));
      const [first] = bad;
      if (first !== undefined) throw new MissError(first, bad.length);
    },
    of: (match) => events.filter((event) => matchesMiss(event, match)),
    clear: () => {
      events.length = 0;
    },
  };
}

/** Same well-known symbol as `core/missing-reporter.ts`: the watcher `relayMisses` hands to. */
const MISS_WATCHER = Symbol.for("typedintl.missWatcher");

/** The watchers put in place and not yet taken away, oldest first: the newest one listens. */
const watchers: { readonly listener: (event: MissingTranslationEvent) => void }[] = [];
/** What was in place before the first of them (another copy of this module's watcher). */
let outside: unknown;

/**
 * Listen to the misses of the app's own instances from a test set-up: every instance built with
 * `onMissing: relayMisses` (`@typedintl/core`) hands its misses to `listener`, also one built
 * before this call. One watcher listens at a time, the newest still in place: a test that expects
 * a miss records it with its own recorder while the set-up's strict one hears nothing, and the
 * function this returns takes the watcher away again, in whatever order the watchers leave.
 *
 * @param listener - Called with each miss; a recorder's `onMissing`.
 * @returns Takes this watcher away: the newest one still in place listens again.
 * @example
 * ```ts
 * // The Vitest set-up file: a read before its namespace loaded fails the test.
 * const misses = createMissRecorder({ strict: true });
 * watchMisses(misses.onMissing);
 * afterEach(() => {
 *   try {
 *     misses.verify();
 *   } finally {
 *     misses.clear();
 *   }
 * });
 * ```
 */
export function watchMisses(listener: (event: MissingTranslationEvent) => void): () => void {
  if (watchers.length === 0) outside = Reflect.get(globalThis, MISS_WATCHER);
  // Its own entry: the same listener may be put in place twice.
  const entry = { listener };
  watchers.push(entry);
  Reflect.set(globalThis, MISS_WATCHER, listener);
  return () => {
    const at = watchers.indexOf(entry);
    if (at === -1) return;
    watchers.splice(at, 1);
    Reflect.set(globalThis, MISS_WATCHER, watchers.at(-1)?.listener ?? outside);
  };
}

/** Options for {@link failOnMisses}. */
export interface FailOnMissesOptions {
  /** The kinds of miss that fail a test. @default true (a read before its namespace loaded) */
  readonly strict?: StrictMisses | undefined;
}

/** What {@link failOnMisses} returns: the recorder, and the way to take the set-up away. */
export interface FailOnMisses extends MissRecorder {
  /**
   * Stops listening and stops failing tests, so a second set-up does not stack on this one. The
   * runner's hooks stay registered (a runner cannot drop one) but do nothing.
   */
  readonly stop: () => void;
}

/** One recorder and watcher, shared by every call that passes the same `afterEach` and `strict`. */
interface MissGate {
  readonly misses: MissRecorder;
  readonly strict: StrictMisses;
  readonly unwatch: () => void;
  active: boolean;
}

const gates = new WeakMap<object, MissGate>();

/**
 * The whole set-up of "a test fails when it reads a message before its words loaded", in one call
 * from a test set-up file: a strict recorder hears the misses of every instance built with
 * `onMissing: relayMisses` (see {@link watchMisses}), and after each test it is verified, then
 * cleared. Takes the runner's `afterEach`, so `/testing` imports no test framework.
 *
 * Calls that pass the same `afterEach` and the same `strict` share one recorder and one watcher,
 * and each registers its own hook: a runner that does not isolate test files (Vitest
 * `isolate: false`) runs the set-up file once per test file and still keeps one recorder. A miss
 * is charged to the test whose `afterEach` runs first, so with `it.concurrent` or a read outside
 * a test (module scope, `beforeAll`) it may fail another test than the one that caused it. Call
 * `stop()` to take the set-up away before putting a different one in place.
 *
 * @param afterEach - The runner's `afterEach` (Vitest, Jest, `node:test`'s `afterEach`, ...).
 * @param options - `strict` kinds that fail a test.
 * @returns The recorder, for a test that wants to read what was recorded, with `stop()`.
 * @example
 * ```ts
 * // src/test-setup.ts
 * import { failOnMisses } from "@typedintl/core/testing";
 * import { afterEach } from "vitest";
 *
 * failOnMisses(afterEach);
 * ```
 */
export function failOnMisses(
  afterEach: (hook: () => void) => unknown,
  options: FailOnMissesOptions = {},
): FailOnMisses {
  const strict = options.strict ?? true;
  let gate = gates.get(afterEach);
  if (gate?.active !== true || gate.strict !== strict) {
    const misses = createMissRecorder({ strict });
    gate = { misses, strict, unwatch: watchMisses(misses.onMissing), active: true };
    gates.set(afterEach, gate);
  }
  const shared = gate;
  afterEach(() => {
    if (!shared.active) return;
    try {
      shared.misses.verify();
    } finally {
      shared.misses.clear();
    }
  });
  return {
    ...shared.misses,
    stop: () => {
      shared.active = false;
      shared.unwatch();
    },
  };
}

/** Where the assertions read misses from: a recorder, a test instance, or a list of events. */
export type MissSource =
  | MissRecorder
  | { readonly missing: readonly MissingTranslationEvent[] }
  | readonly MissingTranslationEvent[];

function eventsOf(source: MissSource): readonly MissingTranslationEvent[] {
  if ("events" in source) return source.events;
  if ("missing" in source) return source.missing;
  return source;
}

const listed = (events: readonly MissingTranslationEvent[]): string =>
  events.map((event) => `\n  - ${describeMiss(event)}`).join("");

/**
 * Throw when any miss (of the kind `match` picks out) was recorded.
 *
 * @param source - A recorder, a `createTestIntl` instance or events.
 * @param match - Limit the check to some misses.
 * @throws {Error} Listing each miss.
 * @example
 * ```ts
 * expectNoMisses(intl);
 * expectNoMisses(intl, { kind: ["missing", "not-loaded"] });
 * ```
 */
export function expectNoMisses(source: MissSource, match?: MissMatch): void {
  const found = eventsOf(source).filter((event) => matchesMiss(event, match));
  if (found.length > 0) {
    throw new Error(`[typedintl] expected no misses, got ${found.length}:${listed(found)}`);
  }
}

/**
 * Throw unless a miss `match` picks out was recorded; returns those misses.
 *
 * @param source - A recorder, a `createTestIntl` instance or events.
 * @param match - Which misses must be there.
 * @returns The matching events.
 * @throws {Error} Listing what was recorded.
 */
export function expectMiss(source: MissSource, match: MissMatch): MissingTranslationEvent[] {
  const events = eventsOf(source);
  const found = events.filter((event) => matchesMiss(event, match));
  if (found.length === 0) {
    throw new Error(
      `[typedintl] expected a miss matching ${JSON.stringify(match)}, recorded ${events.length}:${listed(events)}`,
    );
  }
  return found;
}

/** What {@link preloadAll} loads namespaces through: an `i18n` object. */
export interface PreloadTarget {
  /** Its locales. */
  readonly locales: readonly string[];
  /** `i18n.preload`. */
  preload(locale: string, options: { readonly namespaces: readonly Namespace[] }): Promise<unknown>;
}

/** Options for {@link preloadAll}. */
export interface PreloadAllOptions {
  /** Locales to load. @default every locale of the target */
  readonly locales?: readonly string[] | undefined;
}

const isNamespace = (value: unknown): value is Namespace =>
  isObj(value) && value["kind"] === "typedintl/namespace";

/**
 * Load every namespace of a set of catalog modules in every locale, so a component test reads
 * words, not keys. Takes what `import.meta.glob` returns, lazy or `{ eager: true }`, whole
 * modules or (with `{ import: "default" }`) the namespaces themselves; modules with no namespace
 * as their default export are skipped.
 *
 * @param target - The `i18n` object.
 * @param modules - `import.meta.glob("./locales/en/*.ts")`.
 * @param options - `locales` to load.
 * @returns How many namespaces were loaded (per locale).
 * @throws {Error} When no module holds a namespace (a glob that matched nothing).
 * @example
 * ```ts
 * await preloadAll(i18n, import.meta.glob("../i18n/locales/en/*.ts"));
 * ```
 */
export async function preloadAll(
  target: PreloadTarget,
  modules: Readonly<Record<string, unknown>>,
  options: PreloadAllOptions = {},
): Promise<number> {
  const resolved = await Promise.all(
    Object.values(modules).map(async (entry): Promise<unknown> => {
      const loaded: unknown = isFn(entry) ? await entry() : entry;
      // A namespace itself (`import: "default"`), or a module whose default export is one.
      if (isNamespace(loaded)) return loaded;
      return isObj(loaded) ? loaded["default"] : undefined;
    }),
  );
  const namespaces = [...new Set(resolved.filter((value) => isNamespace(value)))];
  if (namespaces.length === 0) {
    throw new Error(
      `[typedintl] preloadAll found no namespace in ${Object.keys(modules).length} module(s): pass \`import.meta.glob("./locales/en/*.ts")\` (modules that default-export a namespace, or the namespaces with \`{ import: "default" }\`)`,
    );
  }
  const locales = options.locales ?? target.locales;
  await Promise.all(locales.map((locale) => target.preload(locale, { namespaces })));
  return namespaces.length;
}
