import { matchLocale } from "../server/detect.js";
import type { PersistOption } from "./define-types.js";

const ONE_YEAR = 31_536_000;

/** Reads and writes the chosen locale; every access is guarded (storage can be blocked). */
interface LocaleStore {
  readonly read: () => string | undefined;
  readonly write: (locale: string) => void;
}

const isBrowser = (): boolean => typeof window !== "undefined" && typeof document !== "undefined";

const readCookie = (name: string): string | undefined => {
  for (const pair of document.cookie.split(";")) {
    const separator = pair.indexOf("=");
    if (separator !== -1 && pair.slice(0, separator).trim() === name) {
      return decodeURIComponent(pair.slice(separator + 1).trim());
    }
  }
  return undefined;
};

const guarded =
  <TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult) =>
  (...args: TArgs): TResult | undefined => {
    try {
      return fn(...args);
    } catch {
      // Storage can be blocked (private mode, sandboxed iframes): keep the choice in memory.
      return undefined;
    }
  };

/** The store selected by `persist`, or `undefined` for `false` or outside the browser. */
const createStore = (persist: PersistOption | undefined): LocaleStore | undefined => {
  if (persist === false || !isBrowser()) return undefined;
  const options = typeof persist === "object" ? persist : { storage: persist };
  const key = options.key ?? "locale";
  if (options.storage === "cookie") {
    const maxAge = Math.trunc(options.maxAge ?? ONE_YEAR);
    return {
      read: guarded(() => readCookie(key)),
      write: guarded((locale: string) => {
        document.cookie = `${key}=${encodeURIComponent(locale)}; path=/; max-age=${maxAge}; samesite=lax`;
      }),
    };
  }
  return {
    read: guarded(() => localStorage.getItem(key) ?? undefined),
    write: guarded((locale: string) => {
      localStorage.setItem(key, locale);
    }),
  };
};

/** What `ready()` needs from the i18n object. */
export interface ReadyTarget {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly getLocale: () => string;
  readonly setLocale: (locale: string) => Promise<void>;
  readonly subscribe: (listener: (locale: string) => void) => () => void;
}

const browserLanguages = (): readonly string[] =>
  typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]);

/** Called when `ready()` cannot load the initial locale; the default locale stays active. */
export type LoadErrorHandler = (error: unknown, context: { readonly locale: string }) => void;

const reportLoadError: LoadErrorHandler = (error, { locale }) => {
  // Inline (not a helper call) so production bundles drop the message.
  if (typeof process !== "undefined" && process.env.NODE_ENV !== "production")
    console.error(`[typedintl] Failed to load locale "${locale}":`, error);
};

/**
 * `ready()`: pick the initial locale (stored, else `navigator.languages`, else default) and
 * activate it, then persist it and sync `<html lang>` on every locale change. When the initial
 * locale fails to load, the failure is reported, the active (default) locale stays, the promise
 * still resolves, and the next call tries again.
 */
export function createReady(
  target: ReadyTarget,
  persist: PersistOption | undefined,
  onLoadError: LoadErrorHandler = reportLoadError,
): () => Promise<void> {
  let started: Promise<void> | undefined;
  let store: LocaleStore | undefined;
  let synced: string | undefined;
  const sync = (locale: string): void => {
    if (locale === synced) return;
    synced = locale;
    store?.write(locale);
    document.documentElement.lang = locale;
  };
  let initial: string | undefined;
  const pickInitial = (): string => {
    const stored = store?.read();
    const { locales, defaultLocale } = target;
    return stored !== undefined && locales.includes(stored)
      ? stored
      : (matchLocale(browserLanguages(), locales, defaultLocale) ?? defaultLocale);
  };
  const start = async (): Promise<void> => {
    if (!isBrowser()) return;
    if (initial === undefined) {
      store = createStore(persist);
      initial = pickInitial();
      target.subscribe(sync);
    }
    try {
      await target.setLocale(initial);
      sync(target.getLocale());
    } catch (error) {
      onLoadError(error, { locale: initial });
      // Mirror the fallback without storing it: a retry (or the next visit) aims for `initial`.
      document.documentElement.lang = target.getLocale();
      started = undefined;
    }
  };
  return () => {
    started ??= start();
    return started;
  };
}
