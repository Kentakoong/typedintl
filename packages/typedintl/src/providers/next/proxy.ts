import type { LocalizedRouteHelpers } from "../../seo/routes.js";
import {
  applyVaryHeader,
  cookieHoldsLocale,
  serializeCookie,
  type SetLocaleCookieOptions,
} from "../../server/context.js";
import { decodeUnreserved, detectLocaleDetails, negotiateLocale } from "../../server/detect.js";
import { askPreferred, type IgnoredPaths, isIgnoredPath } from "../../server/route.js";

const ONE_YEAR = 31_536_000;

/*
 * Plain Fetch `Response`s carrying the headers Next.js reads from a proxy (exactly what
 * `NextResponse.rewrite()` and `.redirect()` build), so neither the types nor the runtime of
 * `next/server` are imported. `NextRequest` is a `Request` subclass.
 */
const rewrite = (url: URL): Response =>
  new Response(null, { headers: { "x-middleware-rewrite": url.href } });
const redirect = (url: URL, status: 307 | 308): Response =>
  new Response(null, { status, headers: { Location: url.href } });
/** What `NextResponse.next()` builds: the request goes on untouched. */
const passThrough = (): Response => new Response(null, { headers: { "x-middleware-next": "1" } });

/** `path` (with the request's query) as an absolute URL under the `basePath`. */
const toUrl = (request: ProxyRequest, path: string, trailingSlash: boolean): URL => {
  const basePath = request.nextUrl?.basePath ?? "";
  const full =
    path === "/" && basePath !== ""
      ? `${basePath}${trailingSlash ? "/" : ""}`
      : `${basePath}${path}`;
  return new URL(`${full}${request.nextUrl?.search ?? new URL(request.url).search}`, request.url);
};

/**
 * A Fetch `Request`; `NextRequest` adds `nextUrl`, whose `pathname` excludes the `basePath` (which
 * the proxy adds back to every URL it builds).
 */
export type ProxyRequest = Request & {
  readonly nextUrl?:
    | {
        readonly pathname: string;
        readonly search: string;
        readonly basePath?: string | undefined;
      }
    | undefined;
};

/**
 * `raw` with escapes of unreserved characters decoded when its first segment is a locale spelled
 * with them, as the server presets read it; a plain locale segment keeps the rest as written.
 */
function routedPath(raw: string, byLowerCase: ReadonlyMap<string, string>): string {
  const end = raw.indexOf("/", 1);
  const head = raw.slice(1, end === -1 ? undefined : end);
  const decoded = decodeUnreserved(head);
  return decoded !== head && byLowerCase.has(decoded.toLowerCase()) ? decodeUnreserved(raw) : raw;
}

/** The locale a URL itself names (if any) and its canonical pathname. */
function resolveUrl<TLocale extends string>(
  routes: LocalizedRouteHelpers<TLocale>,
  byLowerCase: ReadonlyMap<string, TLocale>,
  pathname: string,
): { readonly named: TLocale | undefined; readonly canonical: string } {
  if (routes.prefixMode === "never") {
    // No URL has a prefix in this mode: one switches the locale and is dropped.
    const end = pathname.indexOf("/", 1);
    const prefixed = byLowerCase.get(
      decodeUnreserved(pathname.slice(1, end === -1 ? undefined : end)).toLowerCase(),
    );
    if (prefixed !== undefined) {
      return {
        named: prefixed,
        canonical: routes.match(end === -1 ? "/" : pathname.slice(end)).pathname,
      };
    }
  }
  const match = routes.match(pathname);
  return {
    named: match.localeSource === "none" ? undefined : match.locale,
    canonical: match.pathname,
  };
}

/**
 * The rewrite to the internal `[locale]` route when `pathname` is the public URL of `canonical` in
 * `locale`, else the redirect to it. `personal`: the locale came from detection or `preferred`.
 */
function respondIn<TLocale extends string>(
  request: ProxyRequest,
  routes: LocalizedRouteHelpers<TLocale>,
  route: {
    readonly locale: TLocale;
    readonly canonical: string;
    readonly pathname: string;
    readonly personal: boolean;
    readonly defaultLocale: TLocale;
  },
  raw: string,
): Response {
  const { locale, canonical, personal } = route;
  const target = routes.withLocale.unsafe(canonical, locale);
  if (target === raw) {
    const internal = `/${locale}${canonical === "/" ? "" : canonical}`;
    return rewrite(toUrl(request, internal, routes.trailingSlash));
  }
  // Permanent only when the redirect depends on nothing but this URL and the target URL names
  // the locale itself, so a cached redirect can never skip a needed cookie update.
  const targetNamesLocale =
    routes.prefixMode === "always" ||
    (routes.prefixMode === "as-needed" && locale !== route.defaultLocale);
  const response = redirect(
    toUrl(request, target, routes.trailingSlash),
    !personal && targetNamesLocale ? 308 : 307,
  );
  // A redirect from an encoded spelling stays out of shared caches, as the server presets' does.
  if (personal) response.headers.set("Cache-Control", "no-store");
  else if (raw !== route.pathname) response.headers.set("Cache-Control", "private");
  return response;
}

/** Options for {@link createProxy}. */
export interface CreateProxyOptions<TLocale extends string> {
  /** Route table (`routes` from `createNextIntl`, or `defineLocalizedRoutes`). */
  readonly routes: LocalizedRouteHelpers<TLocale>;
  /**
   * The locale cookie: its name, or its name and attributes (`domain`, `secure`, `sameSite`,
   * `maxAge`, ...). It is read during detection and written when a URL names a locale other than
   * the one it holds. `false` neither reads nor writes it.
   *
   * @default "locale" (`Path=/; SameSite=Lax`, one year)
   */
  readonly cookie?: string | SetLocaleCookieOptions | false | undefined;
  /**
   * Detect the locale (cookie, then `Accept-Language`) for URLs that do not name one. `false` serves
   * them in the default locale and never reads or writes the cookie.
   *
   * @default true
   */
  readonly localeDetection?: boolean | undefined;
  /**
   * The user's explicit choice (an account's language), over the locale a URL names and over
   * detection: a function of the request, which may be async (the proxy then returns a promise).
   * A URL in another locale is redirected (`307`, `Cache-Control: no-store`) to the chosen one's,
   * and the cookie is set to it. Return `null` or `undefined` to fall through. It is not called for
   * `ignoredPaths`.
   */
  readonly preferred?:
    | ((
        request: ProxyRequest,
      ) => string | null | undefined | PromiseLike<string | null | undefined>)
    | undefined;
  /**
   * Paths the proxy passes through untouched (no rewrite, redirect or cookie), relative to the
   * `basePath`: a prefix covers itself and everything under it (`"/api"` covers `/api/users`). A
   * function gets the pathname. The `matcher` of the proxy's `config` does the same before the
   * proxy runs; this is for paths a matcher cannot express.
   * @default []
   */
  readonly ignoredPaths?: IgnoredPaths | undefined;
}

/**
 * Build the Next.js `proxy.ts` (formerly `middleware.ts`) for localized routes.
 *
 * A URL names its locale with a `/<locale>` prefix (`/de/kasse`) or with a pathname only that locale
 * uses (`/kasse`). Otherwise (`/`, `/checkout`, every URL in `"never"` mode) the locale is detected:
 * the cookie, then `Accept-Language`, then the default (unless `localeDetection` is `false`). Then:
 *
 * - The public URL for that locale is rewritten to the internal `[locale]` route (`/de/kasse` to
 *   `/de/checkout`). In `"as-needed"` mode that is the unprefixed URL for the default locale, so a
 *   visitor whose detected locale is another one is redirected (307) to its prefixed URL instead.
 * - Any other URL is redirected to the public one: the internal slug (`/de/checkout`), a missing or
 *   superfluous prefix, or (`"never"` mode) a `/<locale>` prefix, which switches the locale.
 *
 * Localized pathnames may be non-ASCII (`/th/เกี่ยวกับ`): request paths are compared decoded, and
 * redirects go to the percent-encoded URL that `routes.withLocale` builds.
 *
 * The cookie is written only when the URL named a locale other than the cookie's. `Vary:
 * Accept-Language, Cookie` is added only to responses that depended on detection, so pages whose URL
 * names the locale stay cacheable, and a redirect that depended on detection or `preferred` also
 * gets `Cache-Control: no-store`, so no cache hands it to another visitor. The `basePath` (`nextUrl.basePath`) is kept on every URL. Domain
 * routing is not supported.
 *
 * Takes any Fetch `Request` (`NextRequest` is one) and returns a plain `Response` with the headers
 * Next.js reads, so `next/server` is neither imported nor type-checked.
 *
 * @param i18n - Anything with `locales` and `defaultLocale`: the `defineI18n()` result (documented
 * form) or `routes` itself (still accepted).
 * @param options - Route table, cookie, detection, the preferred locale and ignored paths.
 * @returns The `proxy` function; it returns a promise only when `preferred` does.
 * @example
 * ```ts
 * // src/proxy.ts
 * export const proxy = createProxy(i18n, { routes });
 * export const config = { matcher: ["/((?!api|_next|.*\\..*).*)"] };
 * ```
 */
export function createProxy<TLocale extends string>(
  i18n: { readonly locales: readonly TLocale[]; readonly defaultLocale: NoInfer<TLocale> },
  options: CreateProxyOptions<NoInfer<TLocale>> & { readonly preferred?: undefined },
): (request: ProxyRequest) => Response;
export function createProxy<TLocale extends string>(
  i18n: { readonly locales: readonly TLocale[]; readonly defaultLocale: NoInfer<TLocale> },
  options: CreateProxyOptions<NoInfer<TLocale>>,
): (request: ProxyRequest) => Response | Promise<Response>;
export function createProxy<TLocale extends string>(
  i18n: { readonly locales: readonly TLocale[]; readonly defaultLocale: NoInfer<TLocale> },
  options: CreateProxyOptions<NoInfer<TLocale>>,
): (request: ProxyRequest) => Response | Promise<Response> {
  const { routes, cookie = "locale", localeDetection = true, preferred, ignoredPaths } = options;
  const { locales, defaultLocale } = i18n;
  const cookieOptions: SetLocaleCookieOptions | undefined =
    cookie === false || !localeDetection
      ? undefined
      : { maxAge: ONE_YEAR, ...(typeof cookie === "string" ? { name: cookie } : cookie) };
  const detection = {
    locales,
    defaultLocale,
    cookieName: cookieOptions?.name ?? "locale",
    ignoreCookie: cookieOptions === undefined,
    ignorePath: true,
  };
  // Fail at setup, not on the first request that writes the cookie.
  if (cookieOptions) serializeCookie(detection.cookieName, defaultLocale, cookieOptions);
  const byLowerCase = new Map(locales.map((locale) => [locale.toLowerCase(), locale]));

  /** Adds `Set-Cookie` when the URL named a locale other than the request cookie's. */
  const rememberLocale = (request: Request, response: Response, named: TLocale): void => {
    if (cookieOptions === undefined) return;
    if (!cookieHoldsLocale(request, detection.cookieName, named)) {
      response.headers.append(
        "Set-Cookie",
        serializeCookie(detection.cookieName, named, cookieOptions),
      );
    }
  };

  const respond = (
    request: ProxyRequest,
    raw: string,
    chosen: string | null | undefined,
  ): Response => {
    const pathname = routedPath(raw, byLowerCase);
    const { named, canonical } = resolveUrl(routes, byLowerCase, pathname);
    const wanted = chosen == null ? undefined : negotiateLocale([chosen], locales, defaultLocale);
    // The user's choice decides only where it differs from what the URL names.
    const fromPreferred = wanted === named ? undefined : wanted;
    const negotiated = fromPreferred === undefined && named === undefined && localeDetection;
    const locale =
      fromPreferred ??
      named ??
      (negotiated ? detectLocaleDetails(request, detection).locale : defaultLocale);
    const response = respondIn(
      request,
      routes,
      {
        locale,
        canonical,
        pathname,
        personal: negotiated || fromPreferred !== undefined,
        defaultLocale,
      },
      raw,
    );

    const remembered = fromPreferred ?? named;
    if (remembered !== undefined) rememberLocale(request, response, remembered);
    if (negotiated) applyVaryHeader(response.headers, { cookie: cookieOptions !== undefined });
    if (fromPreferred !== undefined) {
      // The user's choice (read from the session, say) decided even a rewrite: no cache may keep it.
      response.headers.set("Cache-Control", "no-store");
      applyVaryHeader(response.headers, { acceptLanguage: false });
    }
    return response;
  };

  return (request) => {
    const { pathname } = request.nextUrl ?? new URL(request.url);
    if (isIgnoredPath(decodeUnreserved(pathname), ignoredPaths)) return passThrough();
    const chosen = preferred && askPreferred(() => preferred(request));
    return typeof chosen === "object"
      ? chosen.then((value) => respond(request, pathname, value))
      : respond(request, pathname, chosen);
  };
}
