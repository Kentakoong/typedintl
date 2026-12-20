import {
  type DetectLocaleConfig,
  type DetectLocaleResult,
  detectLocaleDetails,
  firstSegment,
  normalizeBasePath,
  requestPathname,
  segmentLocaleIndex,
  stripBase,
} from "./detect.js";

/** Paths the locale redirect leaves alone: prefixes (`"/api"`) or a test of the path. */
export type IgnoredPaths = readonly string[] | ((pathname: string) => boolean);

/**
 * Locale routing for apps whose page URLs start with the locale (`/th/courses`, or
 * `/staff/th/courses` under a base path). Shared by `createLocaleMiddleware` and the TanStack
 * Start and Hono middleware.
 */
export interface LocaleRoutingOptions {
  /**
   * Path the app is served under, e.g. `"/staff"`. The locale is the first segment after it, and
   * redirects keep it. A request outside it is never redirected.
   * @default "" (the site root)
   */
  basePath?: string | undefined;
  /**
   * Redirect a page request whose path does not name the request's locale exactly to the same
   * path under that locale: `/courses` → `/th/courses`, `/TH/courses` → `/th/courses`, and `/en/x`
   * → `/th/x` when `preferred` says `th`. The query is kept.
   *
   * Only `GET` and `HEAD` requests are redirected, never one under `ignoredPaths` or outside
   * `basePath`. A redirect that depends on the request's headers or `preferred` is a `307` with
   * `Cache-Control: no-store` and `Vary`, so no cache hands it to another visitor; one that only
   * fixes the case of the locale segment is a `308`. With `redirect`, the path is always read.
   *
   * @default false
   */
  redirect?: boolean | undefined;
  /**
   * Paths never redirected, relative to `basePath`: a prefix covers itself and everything under it
   * (`"/api"` covers `/api` and `/api/users`, not `/apis`). A function gets the path without the
   * base path. List what is not a page: the API, assets, health checks, `robots.txt`.
   * @default [] (every page path)
   */
  ignoredPaths?: IgnoredPaths | undefined;
  /**
   * End redirect URLs with a slash (`/th/courses/`), or without one (the default). Set it as the
   * app's router does, so a redirect is not followed by the router's own.
   * @default false
   */
  trailingSlash?: boolean | undefined;
}

/** Configuration for {@link resolveLocaleRoute}. */
export interface LocaleRouteConfig<TLocale extends string = string>
  extends DetectLocaleConfig<TLocale>, LocaleRoutingOptions {}

/** Result of {@link resolveLocaleRoute}. */
export interface LocaleRoute<TLocale extends string = string> extends DetectLocaleResult<TLocale> {
  /**
   * The request path without the base path and the locale segment: what the app's own routes see
   * (`/courses` for `/staff/th/courses`). A path outside the base path is returned as it is.
   */
  pathname: string;
  /** Whether the request is outside `basePath` or under `ignoredPaths`, so never redirected. */
  ignored: boolean;
  /** The response to send instead of the page, when `redirect` is on and the path needs one. */
  redirect: Response | undefined;
}

/** Whether `pathname` is one of `ignored` or under one of them (internal: shared with the presets). */
export function isIgnoredPath(pathname: string, ignored: IgnoredPaths | undefined): boolean {
  if (ignored === undefined) return false;
  if (typeof ignored === "function") return ignored(pathname);
  return ignored.some((entry) => {
    const prefix = normalizeBasePath(entry);
    return prefix.length > 0 && (pathname === prefix || pathname.startsWith(`${prefix}/`));
  });
}

/** The localized path: base, locale, then the rest, with no repeated slashes. */
function localizedPath(base: string, locale: string, rest: string, trailingSlash: boolean): string {
  const path = `${base}/${locale}${rest}`.replaceAll(/\/{2,}/gu, "/");
  if (trailingSlash) return path.endsWith("/") ? path : `${path}/`;
  return path.length > 1 && path.endsWith("/") ? path.replace(/\/+$/u, "") : path;
}

/**
 * The redirect to `target` (with the request's query). A path that named the locale in another
 * case redirects the same way for everyone (`308`); any other redirect depends on the visitor
 * (cookie, `Accept-Language`, `preferred`): `307`, not stored, varying on what was read.
 */
function redirectTo(
  request: Request,
  target: string,
  fromPath: boolean,
  config: LocaleRouteConfig,
): Response {
  const url = new URL(request.url);
  url.pathname = target;
  url.hash = "";
  const headers = new Headers({ Location: url.href });
  if (!fromPath) {
    headers.set("Cache-Control", "no-store");
    const vary = [
      config.ignoreAcceptLanguage === true ? "" : "Accept-Language",
      config.ignoreCookie === true ? "" : "Cookie",
    ].filter((name) => name.length > 0);
    if (vary.length > 0) headers.set("Vary", vary.join(", "));
  }
  return new Response(null, { status: fromPath ? 308 : 307, headers });
}

/** Whether `request` is a page request the redirect may answer (`GET` or `HEAD`). */
const isPageRequest = (request: Request): boolean =>
  request.method === "GET" || request.method === "HEAD";

/**
 * Detects the request's locale (`preferred`, then the path after `basePath`, then the cookie,
 * `Accept-Language` and the default, as {@link detectLocaleDetails}), and with `redirect` on,
 * builds the redirect to the URL that names it.
 *
 * @param request - Web-Standard request.
 * @param config - Detection config plus the base path, redirect, ignored paths and trailing slash.
 * @returns The locale and its source, the path the app's routes see, whether the path is ignored,
 * and the redirect to send, if any.
 * @example
 * ```ts
 * const route = resolveLocaleRoute(request, {
 *   locales: ["en", "th"],
 *   defaultLocale: "en",
 *   basePath: "/staff",
 *   redirect: true,
 *   ignoredPaths: ["/api", "/assets"],
 * });
 * if (route.redirect) return route.redirect; // `/staff/courses` → `/staff/th/courses`
 * ```
 */
export function resolveLocaleRoute<const TLocale extends string = string>(
  request: Request,
  config: LocaleRouteConfig<TLocale>,
): LocaleRoute<TLocale> {
  const redirect = config.redirect === true;
  const full = requestPathname(request, config.pathname) ?? "/";
  const detected = detectLocaleDetails(request, {
    ...config,
    pathname: full,
    ignorePath: redirect ? false : config.ignorePath,
  });
  const base = normalizeBasePath(config.basePath);
  const inner = stripBase(full, base);
  if (inner === undefined)
    return { ...detected, pathname: full, ignored: true, redirect: undefined };

  const segment = firstSegment(inner);
  const named = segment !== undefined && segmentLocaleIndex(segment, config.locales) !== -1;
  const rest = named ? inner.slice(segment.length + 1) : inner;
  const pathname = rest.length === 0 ? "/" : rest;
  const ignored = isIgnoredPath(inner, config.ignoredPaths);
  const { locale, source } = detected;
  const needed = redirect && !ignored && segment !== locale && isPageRequest(request);
  return {
    ...detected,
    pathname,
    ignored,
    redirect: needed
      ? redirectTo(
          request,
          localizedPath(base, locale, pathname, config.trailingSlash === true),
          source === "path",
          config,
        )
      : undefined,
  };
}

/**
 * Internal (the presets' shared path): {@link resolveLocaleRoute} with `redirect` on, else plain
 * detection, which reads no more of the request than before routing existed.
 */
export function routeLocale<TLocale extends string>(
  request: Request,
  config: LocaleRouteConfig<TLocale>,
): DetectLocaleResult<TLocale> & { readonly redirect?: Response | undefined } {
  return config.redirect === true
    ? resolveLocaleRoute(request, config)
    : detectLocaleDetails(request, config);
}
