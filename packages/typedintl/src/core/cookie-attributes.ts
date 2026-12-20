/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** Deno's global, read with `typeof` only: Deno runs as production. */
declare const Deno: unknown;

/** RFC 6265 cookie-name, path-value and domain-value: anything else would corrupt the cookie. */
const COOKIE_NAME_RE = /^[\u0021-\u003A\u003C\u003E-\u007E]+$/u;
const COOKIE_PATH_RE = /^[\u0020-\u003A\u003D-\u007E]*$/u;
const COOKIE_DOMAIN_RE =
  /^\.?[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/iu;

/** Whether `maxAge` and `sameSite` are unset or valid in a cookie header. */
const validLimits = (maxAge: number | undefined, sameSite: string | undefined): boolean =>
  (maxAge === undefined || Number.isSafeInteger(maxAge)) &&
  (sameSite === undefined || /^(?:Lax|Strict|None)$/u.test(sameSite));

/** The locale cookie's attributes, as the server presets and `persist` write them. */
export interface LocaleCookieAttributes {
  readonly name: string;
  readonly path?: string | undefined;
  readonly domain?: string | undefined;
  readonly maxAge?: number | undefined;
  readonly sameSite?: string | undefined;
  readonly secure?: boolean | undefined;
}

/**
 * Throws for a locale cookie the browser would drop or that would corrupt the header (internal:
 * shared by the server presets and `persist`, so both fail at setup the same way).
 *
 * @throws TypeError for a name, path, domain or `maxAge` that is not valid in a cookie, a `sameSite`
 * other than `Lax`, `Strict` or `None`, or `SameSite=None` without `Secure` (browsers reject that
 * cookie).
 */
export function assertLocaleCookie(cookie: LocaleCookieAttributes): void {
  const { name, path = "/", domain, maxAge, sameSite } = cookie;
  const insecure = sameSite === "None" && cookie.secure !== true;
  if (
    insecure ||
    !COOKIE_NAME_RE.test(name) ||
    !COOKIE_PATH_RE.test(path) ||
    (domain !== undefined && !COOKIE_DOMAIN_RE.test(domain)) ||
    !validLimits(maxAge, sameSite)
  ) {
    let message = "[typedintl] Invalid locale cookie";
    // Inline (not a helper call) so production bundles keep only the short message.
    if (
      ((typeof process === "object" && typeof Deno !== "object") ||
        typeof __TYPEDINTL_DEV__ === "boolean") &&
      process.env.NODE_ENV !== "production"
    ) {
      message = insecure
        ? `[typedintl] The locale cookie "${name}" has SameSite=None without Secure, which browsers reject: set secure: true`
        : `${message}: ${JSON.stringify({ name, path, domain, maxAge, sameSite })}`;
    }
    throw new TypeError(message);
  }
}
