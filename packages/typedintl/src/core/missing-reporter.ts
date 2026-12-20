import type { MissingTranslationEvent } from "./types.js";

/** One miss a {@link createMissingReporter} sends: flat strings, safe to log or trace. */
export interface MissingReport {
  /**
   * Why: `"missing"` (no locale of the chain had the message), `"fallback"` (a later locale of the
   * chain answered), or the event's `reason` (`"format-error"`, `"missing-params"`,
   * `"not-loaded"`, and any reason later versions add).
   */
  readonly reason: NonNullable<MissingTranslationEvent["reason"]> | "missing" | "fallback";
  /**
   * The requested key, as `t()` got it (cut to 200 characters). A key built from data (an API's
   * error code) is sent as it is: don't build keys from personal data.
   */
  readonly key: string;
  /** The locale `t()` rendered in. */
  readonly locale: string;
  /** The locale that answered instead (with `reason: "fallback"`). */
  readonly fallbackLocale?: string | undefined;
  /** The namespace that had not loaded (with `reason: "not-loaded"`). */
  readonly namespace?: string | undefined;
  /** The argument's name (never its value), with `reason: "missing-params"`. */
  readonly param?: string | undefined;
  /**
   * The name of the error a syntax threw (`"ICUSyntaxError"`, `"TypeError"`), with
   * `reason: "format-error"`. Never its message, which can quote argument values.
   */
  readonly error?: string | undefined;
}

/**
 * Sent once for a window in which `max` was reached: how many misses were not sent. It comes with
 * the first miss of a later window (a reporter has no timer).
 */
export interface DroppedMissingReports {
  readonly reason: "dropped";
  /**
   * Calls not sent in that window, past `max` (a dropped miss is not remembered, so each repeat
   * counts; repeats of a sent miss do not).
   */
  readonly count: number;
}

/** Options of {@link createMissingReporter}. */
export interface MissingReporterOptions {
  /**
   * Where reports go: a logger, a tracing span, a metrics counter. An error it throws is
   * swallowed: reporting never breaks rendering.
   *
   * @default console.warn
   */
  readonly sink?: ((report: MissingReport | DroppedMissingReports) => void) | undefined;
  /**
   * Length of a reporting window, in milliseconds, at least one second: within one, a miss (same
   * reason, key, locale, argument and namespace) is sent once, and at most `max` misses are.
   *
   * @default 3_600_000 (one hour)
   */
  readonly dedupeMs?: number | undefined;
  /**
   * Most misses sent per window; the rest are counted and sent as one `"dropped"` report. Bounds
   * both what the sink receives and what the reporter remembers.
   *
   * @default 50
   */
  readonly max?: number | undefined;
}

/** Longest string a report carries (keys can come from API data). */
const MAX_TEXT = 200;
/** Shortest window: `dedupeMs: 0` must not reset the cap on every miss. */
const MIN_WINDOW = 1000;
const HOUR = 3_600_000;

const bounded = (value: unknown): string | undefined =>
  typeof value === "string" ? value.slice(0, MAX_TEXT) : undefined;

const errorName = (error: unknown): string | undefined => {
  if (error === undefined) return undefined;
  const name = error instanceof Error ? error.name : typeof error;
  return name.length > 0 ? name.slice(0, MAX_TEXT) : "Error";
};

/**
 * An `onMissing` handler that sends each distinct miss once per window, at most `max` per window,
 * as a flat {@link MissingReport}: names, never argument values or error messages. When `max`
 * drops misses, one {@link DroppedMissingReports} says how many. It never throws, and remembers
 * at most `max` misses. Windows run on a monotonic clock (`performance.now()`), so a change of the
 * system time does not end or stretch one.
 *
 * @param options - The sink, the window and the most reports per window.
 * @returns A handler for `onMissing`.
 * @example
 * ```ts
 * import { createMissingReporter, defineI18n } from "@typedintl/core";
 *
 * export const i18n = defineI18n({
 *   // ...
 *   onMissing: createMissingReporter({ sink: (report) => logger.warn("missing translation", report) }),
 * });
 * ```
 */
export function createMissingReporter(
  options: MissingReporterOptions = {},
): (event: MissingTranslationEvent) => void {
  const { sink = console.warn, dedupeMs = HOUR, max = 50 } = options;
  const windowMs = Number.isFinite(dedupeMs) ? Math.max(dedupeMs, MIN_WINDOW) : HOUR;
  const sent = new Set<string>();
  let windowStart = -Infinity;
  let dropped = 0;
  return (event) => {
    try {
      const now = performance.now();
      if (now - windowStart >= windowMs) {
        windowStart = now;
        sent.clear();
        if (dropped > 0) {
          const count = dropped;
          dropped = 0;
          sink({ reason: "dropped", count });
        }
      }
      const reason = event.reason ?? (event.fallbackLocale === undefined ? "missing" : "fallback");
      const key = bounded(event.key) ?? "";
      const locale = bounded(event.locale) ?? "";
      const param = bounded(event.param);
      const namespace = bounded(event.namespace);
      const id = [reason, locale, key, param, namespace].join("\0");
      if (sent.has(id)) return;
      if (sent.size >= max) {
        dropped++;
        return;
      }
      sent.add(id);
      const fallbackLocale = bounded(event.fallbackLocale);
      const error = errorName(event.error);
      // Only the fields the event has, so a log line or span carries no empty attributes.
      sink({
        reason,
        key,
        locale,
        ...(fallbackLocale !== undefined && { fallbackLocale }),
        ...(namespace !== undefined && { namespace }),
        ...(param !== undefined && { param }),
        ...(error !== undefined && { error }),
      });
    } catch {
      // Reporting never breaks rendering.
    }
  };
}

/**
 * `globalThis[MISS_WATCHER]`: the listener `watchMisses` (`@typedintl/core/testing`) put in place
 * (`Symbol.for`: the same in every bundle copy).
 */
const MISS_WATCHER = Symbol.for("typedintl.missWatcher");

/**
 * An `onMissing` for an app's instance outside production: it hands each miss to the watcher a
 * test put in place with `watchMisses` from `@typedintl/core/testing`, and to nobody without one.
 * The instance is built once, with the app; a test set-up listens to it later, with no code of
 * the app in between.
 *
 * @param event - The miss.
 * @example
 * ```ts
 * const i18n = defineI18n({
 *   config,
 *   onMissing: import.meta.env.PROD ? createMissingReporter({ sink }) : relayMisses,
 * });
 * ```
 */
export function relayMisses(event: MissingTranslationEvent): void {
  const watcher: unknown = Reflect.get(globalThis, MISS_WATCHER);
  if (typeof watcher === "function") Reflect.apply(watcher, undefined, [event]);
}
