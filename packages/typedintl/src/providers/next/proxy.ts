import type { LocalizedRouteHelpers } from "../../seo/routes.js";
import { applyVaryHeader } from "../../server/context.js";
import { detectLocaleDetails } from "../../server/detect.js";

const ONE_YEAR = 31_536_000;

/*
 * Plain Fetch `Response`s carrying the headers Next.js reads from a proxy (exactly what
 * `NextResponse.next()`, `.rewrite()` and `.redirect()` build), so neither the types nor the
 * runtime of `next/server` are imported. `NextRequest` is a `Request` subclass.
 */
const passThrough = (): Response => new Response(null, { headers: { "x-middleware-next": "1" } });
const rewrite = (url: URL): Response =>
  new Response(null, { headers: { "x-middleware-rewrite": url.href } });
const redirect = (url: URL, status: 307 | 308): Response =>
  new Response(null, { status, headers: { Location: url.href } });

/** `Set-Cookie` for the locale; both parts come from the app's config (cookie name, locales). */
const localeCookie = (name: string, locale: string, maxAge: number): string =>
  `${name}=${encodeURIComponent(locale)}; Max-Age=${Math.trunc(maxAge)}; Path=/; SameSite=Lax`;

/** A Fetch `Request`; `NextRequest` adds `nextUrl` (its pathname excludes the `basePath`). */
export type ProxyRequest = Request & {
  readonly nextUrl?: { readonly pathname: string; readonly search: string } | undefined;
};

/** Options for {@link createProxy}. */
export interface CreateProxyOptions<TLocale extends string> {
  /** Route table (`routes` from `createNextIntl`, or `defineLocalizedRoutes`). */
  readonly routes: LocalizedRouteHelpers<TLocale>;
  /**
   * Name of the locale cookie read during detection and written on localized URLs; `false`
   * disables it.
   *
   * @default "locale"
   */
  readonly cookie?: string | false | undefined;
  /**
   * Cookie lifetime in seconds.
   *
   * @default 31536000 (one year)
   */
  readonly maxAge?: number | undefined;
}

/**
 * Build the Next.js `proxy.ts` (formerly `middleware.ts`) for localized routes:
 *
 * 1. A URL that names a locale (`/de/kasse`) is rewritten to the internal `[locale]` route
 *    (`/de/checkout`) and the locale is remembered in a cookie.
 * 2. The internal slug under a locale (`/de/checkout`) is redirected (308) to its public URL.
 * 3. Any other URL (`/`, `/checkout`) is redirected to the URL for the detected locale: the
 *    cookie, then `Accept-Language`, then the default.
 *
 * Every response gets `Vary: Accept-Language, Cookie`. Takes any Fetch `Request` (`NextRequest`
 * is one) and returns a plain `Response` with the headers Next.js reads, so `next/server` is
 * neither imported nor type-checked.
 *
 * @param i18n - Anything with `locales` and `defaultLocale`: the `defineI18n()` result (documented
 * form) or `routes` itself (still accepted).
 * @param options - Route table and cookie settings.
 * @returns The `proxy` function.
 * @example
 * ```ts
 * // src/proxy.ts
 * export const proxy = createProxy(i18n, { routes });
 * export const config = { matcher: ["/((?!api|_next|.*\\..*).*)"] };
 * ```
 */
export function createProxy<TLocale extends string>(
  i18n: { readonly locales: readonly TLocale[]; readonly defaultLocale: NoInfer<TLocale> },
  options: CreateProxyOptions<NoInfer<TLocale>>,
): (request: ProxyRequest) => Response {
  const { routes, cookie = "locale", maxAge = ONE_YEAR } = options;

  const respond = (request: ProxyRequest): Response => {
    const { pathname, search } = request.nextUrl ?? new URL(request.url);
    const toUrl = (path: string): URL => new URL(`${path}${search}`, request.url);
    const match = routes.match(pathname);
    if (match === null) {
      const { locale } = detectLocaleDetails(request, {
        locales: i18n.locales,
        defaultLocale: i18n.defaultLocale,
        cookieName: cookie === false ? undefined : cookie,
        ignoreCookie: cookie === false,
        ignorePath: true,
      });
      const target = routes.withLocale.unsafe(pathname, locale);
      // Already canonical but not a known route: let Next render the 404.
      return target === pathname ? passThrough() : redirect(toUrl(target), 307);
    }
    const localized = routes.withLocale.unsafe(match.pathname, match.locale);
    if (localized !== pathname) return redirect(toUrl(localized), 308);
    const response = rewrite(toUrl(`/${match.locale}${match.pathname}`));
    if (cookie !== false) {
      response.headers.append("Set-Cookie", localeCookie(cookie, match.locale, maxAge));
    }
    return response;
  };

  return (request) => {
    const response = respond(request);
    applyVaryHeader(response.headers, { cookie: cookie !== false });
    return response;
  };
}
