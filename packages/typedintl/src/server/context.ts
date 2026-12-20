import { AsyncLocalStorage } from "node:async_hooks";
import { assertLocaleCookie } from "../core/cookie-attributes.js";
import { detectLocaleDetails, type DetectLocaleConfig } from "./detect.js";
import { type LocaleRoutingOptions, preferredFor, resolveLocaleRoute } from "./route.js";

/** Options for building the `Vary` response header. */
export interface VaryHeaderOptions {
  /**
   * Include `Accept-Language`.
   * @default true
   */
  acceptLanguage?: boolean | undefined;
  /**
   * Include `Cookie`.
   * @default true
   */
  cookie?: boolean | undefined;
  /** Existing `Vary` value to merge with; `*` wins over everything. */
  existing?: string | null | undefined;
  /** Additional header names to include. */
  extra?: readonly string[] | undefined;
}

/** Options for the locale `Set-Cookie` header. */
export interface SetLocaleCookieOptions {
  /**
   * Cookie name.
   * @default config.cookieName ?? "locale"
   */
  name?: string | undefined;
  /**
   * Cookie `Path`.
   * @default "/"
   */
  path?: string | undefined;
  /**
   * Cookie `Domain`, e.g. `".example.com"` to share the locale across subdomains.
   * @default undefined (host-only cookie)
   */
  domain?: string | undefined;
  /**
   * Cookie lifetime in seconds (truncated to an integer).
   * @default undefined (session cookie)
   */
  maxAge?: number | undefined;
  /**
   * Cookie `SameSite` attribute. `"None"` needs `secure: true` (browsers reject the cookie
   * otherwise), and setup throws without it.
   * @default "Lax"
   */
  sameSite?: "Lax" | "Strict" | "None" | undefined;
  /**
   * Add the `HttpOnly` attribute.
   * @default false
   */
  httpOnly?: boolean | undefined;
  /**
   * Add the `Secure` attribute.
   * @default false
   */
  secure?: boolean | undefined;
}

/**
 * The user's explicit choice (an account's language): a value, or a function of the request that
 * returns it (it may be async, e.g. to read the session). `null`, `undefined` or a value that is not
 * a supported locale falls through to the next source.
 */
export type PreferredLocale =
  | string
  | null
  | undefined
  | ((request: Request) => string | null | undefined | PromiseLike<string | null | undefined>);

/** Configuration for {@link createLocaleMiddleware}. */
export interface LocaleMiddlewareConfig<TLocale extends string = string>
  extends Omit<DetectLocaleConfig<TLocale>, "preferred">, LocaleRoutingOptions {
  /**
   * Explicit user choice, checked first: a value or a function of the request. The function is not
   * called for a request routing leaves alone (outside `basePath`, a file, `ignoredPaths`).
   */
  preferred?: PreferredLocale;
  /**
   * Add a CDN-safe `Vary` header; pass options to customize it, `false` to disable. Only added when
   * the locale was negotiated (cookie, `Accept-Language` or the default), not when the path named
   * it, and without the headers that `ignoreCookie` / `ignoreAcceptLanguage` exclude.
   * @default true
   */
  vary?: boolean | VaryHeaderOptions | undefined;
  /**
   * Persist the detected locale in a `Set-Cookie` header: only when it differs from the cookie the
   * request sent, and never for a locale the path named (that response stays cacheable).
   * @default false
   */
  setCookie?: boolean | SetLocaleCookieOptions | undefined;
  /**
   * Response header that receives the detected locale. Must be a valid header name.
   * @default undefined (no header)
   */
  headerName?: string | undefined;
}

/**
 * `globalThis[LOCALE_STORAGE]`: the request locale's store, one per realm (`Symbol.for`), so every
 * copy of typedintl in it (a server bundle and a linked package) and a route's reads, in
 * `@typedintl/core/namespace`, read the same one.
 */
const LOCALE_STORAGE = Symbol.for("typedintl.localeStorage");

const isLocaleStorage = (value: unknown): value is AsyncLocalStorage<string> =>
  value instanceof AsyncLocalStorage;

/** The realm's request locale store, made on first use. */
function localeStorage(): AsyncLocalStorage<string> {
  const shared: unknown = Reflect.get(globalThis, LOCALE_STORAGE);
  if (isLocaleStorage(shared)) return shared;
  const made = new AsyncLocalStorage<string>();
  Object.defineProperty(globalThis, LOCALE_STORAGE, { value: made });
  return made;
}

/**
 * Runs `fn` within an isolated `AsyncLocalStorage` request locale scope.
 *
 * @param locale - Locale visible to {@link getRequestLocale} inside `fn`.
 * @param fn - Function to run; receives `locale` (typed as passed).
 * @returns Whatever `fn` returns.
 */
export function runWithLocale<const TLocale extends string, TResult>(
  locale: TLocale,
  fn: (locale: TLocale) => TResult,
): TResult {
  return localeStorage().run(locale, () => fn(locale));
}

/**
 * Reads the locale for the current async request context, or `undefined` if
 * called outside `runWithLocale`.
 *
 * Pass the supported `locales` to get the value back typed as that union; a
 * stored locale that is not exactly one of them reads as `undefined`.
 *
 * @param locales - Optional supported locales to validate and type the result against.
 * @returns The active request locale, if any.
 * @example
 * ```ts
 * const locale = getRequestLocale(["en", "th"]); // "en" | "th" | undefined
 * ```
 */
export function getRequestLocale(): string | undefined;
export function getRequestLocale<const TLocale extends string>(
  locales: readonly TLocale[],
): TLocale | undefined;
export function getRequestLocale(locales?: readonly string[]): string | undefined {
  const locale = localeStorage().getStore();
  return locales === undefined ? locale : locales.find((candidate) => candidate === locale);
}

/**
 * Builds a CDN-safe `Vary` header value (defaulting to `"Accept-Language, Cookie"`),
 * merging and deduplicating any existing `Vary` tokens case-insensitively.
 *
 * @param options - Which headers to include and any existing value to merge.
 * @returns The header value, or `"*"` when `existing` contains `*`.
 */
export function createVaryHeader(options: VaryHeaderOptions = {}): string {
  const tokens: string[] = [];
  const seen = new Set<string>();

  const pushToken = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return;
    }
    const lowerToken = trimmed.toLowerCase();
    if (!seen.has(lowerToken)) {
      seen.add(lowerToken);
      tokens.push(trimmed);
    }
  };

  if (options.existing != null && options.existing.length > 0) {
    for (const part of options.existing.split(",")) {
      const trimmed = part.trim();
      if (trimmed === "*") {
        return "*";
      }
      pushToken(trimmed);
    }
  }

  if (options.acceptLanguage !== false) {
    pushToken("Accept-Language");
  }
  if (options.cookie !== false) {
    pushToken("Cookie");
  }
  if (options.extra) {
    for (const header of options.extra) {
      pushToken(header);
    }
  }

  return tokens.join(", ");
}

/**
 * Applies a CDN-safe `Vary` header onto an existing `Headers` instance,
 * preserving any existing `Vary` values.
 *
 * @param headers - Headers to mutate.
 * @param options - Which headers to include; `existing` defaults to the current `Vary` value.
 * @returns The same `headers` instance.
 */
export function applyVaryHeader(headers: Headers, options: VaryHeaderOptions = {}): Headers {
  const nextVary = createVaryHeader({
    ...options,
    existing: options.existing ?? headers.get("Vary"),
  });
  if (nextVary.length > 0) {
    headers.set("Vary", nextVary);
  }
  return headers;
}

/**
 * Whether the request's `name` cookie already holds `locale` (internal: the presets write the
 * cookie only when it would change).
 */
export function cookieHoldsLocale(request: Request, name: string, locale: string): boolean {
  const current = detectLocaleDetails(request, {
    locales: [locale],
    defaultLocale: locale,
    cookieName: name,
    ignorePath: true,
    ignoreAcceptLanguage: true,
  });
  return current.source === "cookie";
}

/** An RFC 9110 field name (token): anything else would corrupt the response headers. */
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~\dA-Za-z]+$/u;

/**
 * Locale `Set-Cookie` value (internal: shared with the framework presets).
 *
 * @throws TypeError for a name, path, domain or `maxAge` that is not valid in a cookie, or
 * `SameSite=None` without `Secure`.
 */
export function serializeCookie(
  name: string,
  value: string,
  options: SetLocaleCookieOptions,
): string {
  const { path = "/", domain } = options;
  const maxAge = options.maxAge === undefined ? undefined : Math.trunc(options.maxAge);
  assertLocaleCookie({ ...options, name, path, maxAge });
  let cookie = `${name}=${encodeURIComponent(value)}`;
  if (maxAge !== undefined) cookie += `; Max-Age=${maxAge}`;
  if (domain !== undefined) cookie += `; Domain=${domain}`;
  if (path !== "") cookie += `; Path=${path}`;
  if (options.httpOnly === true) cookie += "; HttpOnly";
  if (options.secure === true) cookie += "; Secure";
  return `${cookie}; SameSite=${options.sameSite ?? "Lax"}`;
}

/** What {@link createLocaleMiddleware} adds to a page response. */
interface LocaleHeaders {
  readonly vary: boolean;
  readonly cookie: string | undefined;
  readonly header: string | undefined;
  readonly locale: string;
  readonly config: LocaleMiddlewareConfig;
}

/** `response` with the locale headers; one that needs none, or cannot be rebuilt, as it is. */
function withLocaleHeaders(response: Response, add: LocaleHeaders): Response {
  const { vary, cookie, header, config } = add;
  // `new Response()` accepts statuses 200-599 only: a 101 or an error response stays as it is.
  if (
    (!vary && cookie === undefined && header === undefined) ||
    response.status < 200 ||
    response.status > 599
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (vary) {
    applyVaryHeader(headers, {
      acceptLanguage: config.ignoreAcceptLanguage !== true,
      cookie: config.ignoreCookie !== true,
      ...(typeof config.vary === "object" ? config.vary : {}),
    });
  }
  if (header !== undefined) headers.set(header, add.locale);
  if (cookie !== undefined) headers.append("Set-Cookie", cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * A `Set-Cookie` value that stores `locale` in the locale cookie, for a response the presets do
 * not write (a server function that switches the locale).
 *
 * @param locale - The locale to store.
 * @param options - Cookie name (default `"locale"`) and attributes (`maxAge`, `domain`, `secure`,
 * `sameSite`, ...).
 * @returns The header value.
 * @throws TypeError for a name, path, domain or `maxAge` that is not valid in a cookie.
 * @example
 * ```ts
 * headers.append("Set-Cookie", serializeLocaleCookie("th", { maxAge: 31_536_000, secure: true }));
 * ```
 */
export function serializeLocaleCookie(
  locale: string,
  options: SetLocaleCookieOptions = {},
): string {
  return serializeCookie(options.name ?? "locale", locale, options);
}

/**
 * A `Set-Cookie` value that deletes the locale cookie, e.g. on sign-out. Pass the name, `path` and
 * `domain` it was written with: a cookie is only replaced by one with the same three.
 *
 * @param options - Cookie name (default `"locale"`) and attributes; `maxAge` is ignored.
 * @returns The header value (`Max-Age=0` and an `Expires` in the past).
 * @throws TypeError for a name, path or domain that is not valid in a cookie.
 * @example
 * ```ts
 * headers.append("Set-Cookie", clearLocaleCookie({ domain: ".example.com", secure: true }));
 * ```
 */
export function clearLocaleCookie(options: SetLocaleCookieOptions = {}): string {
  const cookie = serializeCookie(options.name ?? "locale", "", { ...options, maxAge: 0 });
  return `${cookie}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/**
 * Creates a WinterCG/Web-Standard middleware wrapper that detects the request
 * locale, executes `next` inside `runWithLocale`, and attaches CDN-safe `Vary`
 * (and optional locale/cookie) response headers.
 *
 * Same policy as the other presets: `Vary` and `Set-Cookie` only when the locale was negotiated
 * (not named by the path), and the cookie only when its value changes. A response that cannot be
 * rebuilt (`101 Switching Protocols`, `Response.error()`) is returned untouched.
 *
 * With `redirect`, a page request whose path does not name its locale gets a redirect to the URL
 * that does (see {@link LocaleRoutingOptions}), and `next` is not called; the redirect carries the
 * `Set-Cookie` the page would have.
 *
 * @param config - Detection config, routing (`basePath`, `redirect`, `ignoredPaths`,
 * `trailingSlash`) and the `vary`, `setCookie` and `headerName` response options.
 * @returns `(request, next) => Promise<Response>`; `next` receives the request and detected locale.
 * @throws TypeError for an invalid `headerName` or cookie name, path, domain or `maxAge`.
 * @example
 * ```ts
 * const withLocale = createLocaleMiddleware({
 *   locales: ["en", "fr"],
 *   defaultLocale: "en",
 *   setCookie: { maxAge: 31_536_000 },
 * });
 * const response = await withLocale(request, (req, locale) => render(req, locale));
 * ```
 */
export function createLocaleMiddleware<const TLocale extends string = string>(
  config: LocaleMiddlewareConfig<TLocale>,
): (
  request: Request,
  next: (request: Request, locale: TLocale) => Response | Promise<Response>,
) => Promise<Response> {
  const { headerName } = config;
  if (headerName !== undefined && headerName.length > 0 && !HEADER_NAME_RE.test(headerName)) {
    throw new TypeError(`[typedintl] Invalid headerName: ${JSON.stringify(headerName)}`);
  }
  const cookieOptions =
    config.setCookie === undefined || config.setCookie === false
      ? undefined
      : { ...(config.setCookie === true ? {} : config.setCookie) };
  const cookieName = cookieOptions?.name ?? config.cookieName ?? "locale";
  // Fail at setup, not on the first request that writes the cookie.
  if (cookieOptions) serializeCookie(cookieName, config.defaultLocale, cookieOptions);

  const { preferred } = config;
  return async (request, next) => {
    const detection = {
      ...config,
      preferred:
        typeof preferred === "function"
          ? await preferredFor(request, config, () => preferred(request))
          : preferred,
    };
    const route = config.redirect === true ? resolveLocaleRoute(request, detection) : undefined;
    const { locale, source } = route ?? detectLocaleDetails(request, detection);

    // A locale named by the path does not depend on the request headers, and is no preference to
    // store: the response stays cacheable.
    const fromPath = source === "path";
    const cookie =
      cookieOptions === undefined || fromPath || cookieHoldsLocale(request, cookieName, locale)
        ? undefined
        : serializeCookie(cookieName, locale, cookieOptions);
    if (route?.redirect !== undefined) {
      if (cookie !== undefined) route.redirect.headers.append("Set-Cookie", cookie);
      return route.redirect;
    }

    const response = await runWithLocale(locale, () => next(request, locale));
    return withLocaleHeaders(response, {
      vary: config.vary !== false && !fromPath,
      cookie,
      header: headerName === undefined || headerName.length === 0 ? undefined : headerName,
      locale,
      config,
    });
  };
}
