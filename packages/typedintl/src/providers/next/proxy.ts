import type { LocalizedRouteHelpers } from "../../seo/routes.js";
import {
  applyVaryHeader,
  cookieHoldsLocale,
  serializeCookie,
  type SetLocaleCookieOptions,
} from "../../server/context.js";
import { detectLocaleDetails } from "../../server/detect.js";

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
 * names the locale stay cacheable. The `basePath` (`nextUrl.basePath`) is kept on every URL. Domain
 * routing is not supported.
 *
 * Takes any Fetch `Request` (`NextRequest` is one) and returns a plain `Response` with the headers
 * Next.js reads, so `next/server` is neither imported nor type-checked.
 *
 * @param i18n - Anything with `locales` and `defaultLocale`: the `defineI18n()` result (documented
 * form) or `routes` itself (still accepted).
 * @param options - Route table, cookie and detection settings.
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
  const { routes, cookie = "locale", localeDetection = true } = options;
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
  const byLowerCase = new Map(locales.map((locale) => [locale.toLowerCase(), locale]));
  /** The locale the URL itself names (if any) and its canonical pathname. */
  const resolve = (
    pathname: string,
  ): { readonly named: TLocale | undefined; readonly canonical: string } => {
    if (routes.prefixMode === "never") {
      // No URL has a prefix in this mode: one switches the locale and is dropped.
      const end = pathname.indexOf("/", 1);
      const prefixed = byLowerCase.get(
        pathname.slice(1, end === -1 ? undefined : end).toLowerCase(),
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
  };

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

  return (request) => {
    const { pathname } = request.nextUrl ?? new URL(request.url);
    const { named, canonical } = resolve(pathname);
    const negotiated = named === undefined && localeDetection;
    const locale =
      named ?? (negotiated ? detectLocaleDetails(request, detection).locale : defaultLocale);
    const target = routes.withLocale.unsafe(canonical, locale);

    let response: Response;
    if (target === pathname) {
      const internal = `/${locale}${canonical === "/" ? "" : canonical}`;
      response = rewrite(toUrl(request, internal, routes.trailingSlash));
    } else {
      // Permanent only when the redirect depends on nothing but this URL and the target URL names
      // the locale itself, so a cached redirect can never skip a needed cookie update.
      const targetNamesLocale =
        routes.prefixMode === "always" ||
        (routes.prefixMode === "as-needed" && locale !== defaultLocale);
      const status = !negotiated && targetNamesLocale ? 308 : 307;
      response = redirect(toUrl(request, target, routes.trailingSlash), status);
    }

    if (named !== undefined) rememberLocale(request, response, named);
    if (negotiated) applyVaryHeader(response.headers, { cookie: cookieOptions !== undefined });
    return response;
  };
}
