import { assertLocaleCookie } from "./cookie-attributes.js";
import type { PersistOption } from "./define-types.js";

/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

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
    const { domain, secure, sameSite = "Lax", path = "/" } = options;
    const attributes = `; path=${path}; max-age=${Math.trunc(options.maxAge ?? ONE_YEAR)}${
      domain === undefined ? "" : `; domain=${domain}`
    }${secure === true ? "; secure" : ""}; samesite=${sameSite}`;
    return {
      read: guarded(() => readCookie(key)),
      write: guarded((locale: string) => {
        document.cookie = `${key}=${encodeURIComponent(locale)}${attributes}`;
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
  /** Where to put the listener told the locale of each switch as it is asked for. */
  readonly switches: { switching?: (locale: string) => void };
}

const browserLanguages = (): readonly string[] =>
  typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]);

/** Likely subtags of `tag` (`zh-TW` → `zh-Hant-TW`), or `undefined` for an invalid tag. */
const likely = (tag: string): Intl.Locale | undefined => {
  try {
    return new Intl.Locale(tag).maximize();
  } catch {
    return undefined;
  }
};

/** RFC 4647 lookup of `tag` in `same`: exact (ignoring case), then truncated (`de-CH` → `de`). */
const lookup = (tag: string, same: readonly string[]): string | undefined => {
  for (let at = tag.length; at > 0; at = tag.lastIndexOf("-", at - 1)) {
    const prefix = tag.slice(0, at).toLowerCase();
    const hit = same.find((locale) => locale.toLowerCase() === prefix);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/**
 * The best of `locales` for the browser's languages (best first), with the rules of
 * `matchLocale` from `@typedintl/core/server`, which `defineI18n` does not bundle (~0.8 KB gzip):
 * per language, among the locales of its likely script (`zh-TW` never matches `zh` or `zh-Hans`),
 * an exact match, then a truncated one (`de-CH` → `de`), then a later language's exact variant of
 * the same script, then the closest locale (same likely region, then `defaultLocale`, then
 * declaration order). Navigator tags are already canonical, so they are compared ignoring case.
 * A bare language after a regional tag of the same language reads in that tag's script
 * (`zh-TW, zh` is Traditional Chinese twice): the same rule as `withEchoScripts` in
 * `server/detect.ts`, which `matchLocale` applies. Change both together.
 */
function matchBrowserLocale(
  languages: readonly string[],
  locales: readonly string[],
  defaultLocale: string,
): string | undefined {
  const preferred = languages.map((tag, at) => {
    const regional = tag.includes("-")
      ? undefined
      : languages.slice(0, at).find((other) => other.startsWith(`${tag}-`));
    const script = regional === undefined ? undefined : likely(regional)?.script;
    return script === undefined || script === likely(tag)?.script ? tag : `${tag}-${script}`;
  });
  const infos = locales.map((locale) => likely(locale));
  for (const [index, tag] of preferred.entries()) {
    const want = likely(tag);
    const sameScript = (info: Intl.Locale | undefined): boolean =>
      info?.language === want?.language && info?.script === want?.script;
    const same = locales.filter((_, at) => want !== undefined && sameScript(infos[at]));
    if (same.length === 0) continue;
    const later = preferred.slice(index + 1).filter((other) => sameScript(likely(other)));
    const explicit = [tag, ...later]
      .map((other) => lookup(other, same))
      .find((hit) => hit !== undefined);
    if (explicit !== undefined) return explicit;
    let best = same[0];
    let top = -1;
    for (const locale of same) {
      const score =
        (likely(locale)?.region === want?.region ? 2 : 0) + (locale === defaultLocale ? 1 : 0);
      if (score > top) [best, top] = [locale, score];
    }
    return best;
  }
  return undefined;
}

/** Called when `ready()` cannot load the initial locale; the default locale stays active. */
export type LoadErrorHandler = (error: unknown, context: { readonly locale: string }) => void;

const reportLoadError: LoadErrorHandler = (error, { locale }) => {
  // Inline (not a helper call) so production bundles drop the message.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  )
    console.error(`[typedintl] Failed to load locale "${locale}":`, error);
};

/**
 * `ready()`: pick the initial locale (stored, else `navigator.languages`, else default) and
 * activate it, then persist it and sync `<html lang>` on every locale change. When the initial
 * locale fails to load, the failure is reported, the active (default) locale stays, the promise
 * still resolves, and the next call tries again.
 *
 * It does not look at a locale the page was rendered or hydrated in: an app whose URL names the
 * locale (server rendering, path routing) does not call it.
 *
 * @throws TypeError at setup for a `persist` cookie that is not valid, as the server presets do.
 */
export function createReady(
  target: ReadyTarget,
  persist: PersistOption | undefined,
  onLoadError: LoadErrorHandler = reportLoadError,
): () => Promise<void> {
  // Development only (the server presets check the same cookie in every build, so a production
  // client bundle carries none of it). `process.env.NODE_ENV` is read as written, so bundlers
  // replace it; where nothing did and nothing marks development, the build counts as production.
  if (
    typeof persist === "object" &&
    persist.storage === "cookie" &&
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production"
  ) {
    const { key = "locale", maxAge } = persist;
    assertLocaleCookie({
      ...persist,
      name: key,
      maxAge: maxAge === undefined ? maxAge : Math.trunc(maxAge),
    });
  }
  let started: Promise<void> | undefined;
  let store: LocaleStore | undefined;
  let synced: string | undefined;
  /**
   * While `ready()` activates its first locale: what the loads announce meanwhile (the locale still
   * active) is no change to store. The first locale is stored once active, unless `initial: false`;
   * the last switch asked for meanwhile (a user's pick of a configured locale) is stored once the
   * load settles, even when it fails, if it is then the active locale.
   */
  let quiet = false;
  /** `ready()`'s own switch is being asked for: no pick. */
  let own = false;
  let picked: string | undefined;
  target.switches.switching = (locale) => {
    if (quiet && !own && target.locales.includes(locale)) picked = locale;
  };
  const sync = (locale: string): void => {
    if (locale === synced) return;
    synced = locale;
    if (!quiet) store?.write(locale);
    document.documentElement.lang = locale;
  };
  let initial: string | undefined;
  const pickInitial = (): string => {
    const stored = store?.read();
    const { locales, defaultLocale } = target;
    return stored !== undefined && locales.includes(stored)
      ? stored
      : (matchBrowserLocale(browserLanguages(), locales, defaultLocale) ?? defaultLocale);
  };
  const start = async (): Promise<void> => {
    if (!isBrowser()) return;
    if (initial === undefined) {
      store = createStore(persist);
      initial = pickInitial();
      target.subscribe(sync);
    }
    quiet = true;
    picked = undefined;
    try {
      own = true;
      const switched = target.setLocale(initial);
      own = false;
      await switched;
      quiet = typeof persist === "object" && persist.initial === false;
      synced = undefined;
      sync(target.getLocale());
    } catch (error) {
      onLoadError(error, { locale: initial });
      // Mirror the fallback without storing it: a retry (or the next visit) aims for `initial`.
      document.documentElement.lang = target.getLocale();
      started = undefined;
    } finally {
      own = false;
      quiet = false;
      // Only a pick that became the locale: not one whose load failed or that a later switch left.
      if (picked !== undefined && picked === target.getLocale()) store?.write(picked);
    }
  };
  return () => {
    started ??= start();
    return started;
  };
}
