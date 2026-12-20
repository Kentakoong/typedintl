import { assertLocaleCookie } from "./cookie-attributes.js";

// The locale cookie as the server presets write it: no `node:` import, so a browser bundle can
// import it from `@typedintl/core` (`@typedintl/core/server` re-exports the same functions).

/** Options for the locale `Set-Cookie` header. */
export interface SetLocaleCookieOptions {
  /**
   * Cookie name. The presets pass their `cookieName`.
   * @default "locale"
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
   * Add the `Secure` attribute. Off unless set, in every environment (a server cannot tell how the
   * page was served): pass `true` on an https site, or `location.protocol === "https:"` in the
   * browser.
   * @default false
   */
  secure?: boolean | undefined;
}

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

/**
 * A `Set-Cookie` value that stores `locale` in the locale cookie, for a response the presets do
 * not write (a server function that switches the locale). In the browser, assign it to
 * `document.cookie` when the user picks a language (without `httpOnly`, which a page cannot set).
 *
 * @param locale - The locale to store.
 * @param options - Cookie name (default `"locale"`) and attributes (`maxAge`, `domain`, `secure`,
 * `sameSite`, ...).
 * @returns The header value.
 * @throws TypeError for a name, path, domain or `maxAge` that is not valid in a cookie.
 * @example
 * ```ts
 * headers.append("Set-Cookie", serializeLocaleCookie("th", { maxAge: 31_536_000, secure: true }));
 * document.cookie = serializeLocaleCookie(picked, { maxAge: 31_536_000 }); // in the browser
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
 * `domain` it was written with: a cookie is only replaced by one with the same three. In the
 * browser, assign it to `document.cookie`.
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
 * The locale cookie for a cookie collector (Next.js `cookies().set()`, Hono's or Start's
 * `setCookie`, the `cookie` package's `serialize`): its name, value and attributes, `sameSite`
 * lower-cased as those APIs take it.
 */
export interface LocaleCookie {
  readonly name: string;
  /** The locale as given, not encoded: the cookie API encodes it (a locale tag needs none). */
  readonly value: string;
  readonly path: string;
  readonly domain: string | undefined;
  /** Seconds; `0` with `expires` in the past when the cookie is deleted. */
  readonly maxAge: number | undefined;
  readonly expires?: Date;
  readonly sameSite: "lax" | "strict" | "none";
  readonly secure: boolean;
  readonly httpOnly: boolean;
}

/** `SameSite` as cookie-setting APIs spell it. */
const SAME_SITE = { Lax: "lax", Strict: "strict", None: "none" } as const;

/**
 * The locale cookie as a name, a value and attributes, for an API that sets cookies by name rather
 * than by header: `cookies().set(localeCookie("th", options))` in Next.js, or
 * `setCookie(cookie.name, cookie.value, cookie)`. `null` deletes it: pass the name, `path` and
 * `domain` it was written with.
 *
 * @param locale - The locale to store, or `null` to delete the cookie.
 * @param options - Cookie name (default `"locale"`) and attributes, as {@link serializeLocaleCookie}
 * takes them.
 * @returns The cookie.
 * @throws TypeError for a name, path, domain or `maxAge` that is not valid in a cookie, or
 * `SameSite=None` without `Secure`.
 * @example
 * ```ts
 * const cookie = localeCookie(null, { secure: true });
 * responseCookies.expire(cookie.name, cookie);
 * ```
 */
export function localeCookie(
  locale: string | null,
  options: SetLocaleCookieOptions = {},
): LocaleCookie {
  const name = options.name ?? "locale";
  const deleted = locale === null;
  const given = options.maxAge === undefined ? undefined : Math.trunc(options.maxAge);
  const maxAge = deleted ? 0 : given;
  const { path = "/", domain } = options;
  assertLocaleCookie({ ...options, name, path, maxAge });
  return {
    name,
    value: locale ?? "",
    path,
    domain,
    maxAge,
    ...(deleted ? { expires: new Date(0) } : {}),
    sameSite: SAME_SITE[options.sameSite ?? "Lax"],
    secure: options.secure === true,
    httpOnly: options.httpOnly === true,
  };
}
