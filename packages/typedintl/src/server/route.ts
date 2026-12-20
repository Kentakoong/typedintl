import {
  type DetectLocaleConfig,
  type DetectLocaleResult,
  decodeUnreserved,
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
 * `/admin/th/courses` under a base path). Shared by `createLocaleMiddleware` and the TanStack
 * Start and Hono middleware.
 */
export interface LocaleRoutingOptions {
  /**
   * Path the app is served under, e.g. `"/admin"`. The locale is the first segment after it, and
   * redirects keep it. A request outside it is never redirected.
   * @default "" (the site root)
   */
  basePath?: string | undefined;
  /**
   * Redirect a page request whose path does not name the request's locale exactly to the same
   * path under that locale: `/courses` → `/th/courses`, `/TH/courses` → `/th/courses`, and `/en/x`
   * → `/th/x` when `preferred` says `th`. The query is kept. A locale segment (or base path)
   * spelled with escapes of unreserved characters is read decoded (RFC 3986: `/%74h/x` is `/th/x`)
   * and redirected to its plain spelling, so the app only ever serves the plain URL.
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
   * Paths never redirected, and for which `preferred` is not called. They are matched against the
   * path without the base path and the locale segment (`/api/users` for `/admin/th/api/users`).
   * A prefix covers itself and everything under it, ignoring case (`"/api"` covers `/api`, `/API`
   * and `/api/users`, not `/apis`), with escapes of unreserved characters decoded (`/%61pi` is
   * `/api`; `%2F` stays one segment). List what is not a page: the API, health checks.
   *
   * Files are skipped without being listed: a path that ends in a static file's extension
   * (`/favicon.ico`, `/robots.txt`, `/assets/app.js`, images, fonts, audio and video, archives,
   * `.html`, `.csv`, `.json`, `.xml`, `.map`, `.webmanifest`) or that starts with `/.well-known/`. Any other dot is part of a page path
   * (`/users/john.doe`), which is redirected. A function replaces that rule: it gets the path and
   * decides alone.
   * @default [] (every page path but files)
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
   * (`/courses` for `/admin/th/courses`). A path outside the base path is returned as it is.
   */
  pathname: string;
  /** Whether the request is outside `basePath`, a file or under `ignoredPaths`: never redirected. */
  ignored: boolean;
  /** The response to send instead of the page, when `redirect` is on and the path needs one. */
  redirect: Response | undefined;
}

/** Whether `pathname` is one of the `ignored` prefixes or under one, ignoring case (internal). */
export function isIgnoredPath(pathname: string, ignored: IgnoredPaths | undefined): boolean {
  if (ignored === undefined) return false;
  if (typeof ignored === "function") return ignored(pathname);
  const path = pathname.toLowerCase();
  return ignored.some((entry) => {
    const prefix = normalizeBasePath(entry).toLowerCase();
    return prefix.length > 0 && (path === prefix || path.startsWith(`${prefix}/`));
  });
}

/**
 * A file, not a page: a static asset's extension (`/favicon.ico`, `/assets/app.js`), or a path
 * under `/.well-known`. Any other dot is a page's (`/users/john.doe`, `/blog/node.js-tips`).
 */
const isFilePath = (pathname: string): boolean =>
  /\.(?:7z|a?png|aac|apk|avif|bmp|bz2|c?js|css|csv|cur|(?:doc|ppt|xls)x|dmg|epub|eot|exe|flac|gif|gl(?:b|tf)|gz|heic|html?|ics|ico|jfif|jpe?g|jsonld?|jxl|m4[av]|map|md|mjs|mov|mp[34]|og[gv]|opus|otf|pdf|rar|rss|srt|svgz?|tar|tgz|tiff?|ttf|txt|vtt|wasm|wav|web[amp]|webmanifest|woff2?|xml|ya?ml|zip)$|^\/\.well-known(?:\/|$)/iu.test(
    pathname,
  );

/** What {@link locate} reads of the routing config. */
type RoutePathConfig = Pick<
  LocaleRouteConfig,
  "locales" | "pathname" | "basePath" | "ignoredPaths"
>;

/**
 * The request's path split for routing, or `undefined` when it is outside `basePath`. The base,
 * the locale segment, `ignoredPaths` and the file rule are read with the escapes of unreserved
 * characters decoded (`/%65n/%61pi` is `/en/api`). `plain` says whether the base and the locale
 * segment were written that way; when they were, `pathname` is the rest as written, else decoded.
 */
function locate(
  request: Request,
  config: RoutePathConfig,
):
  | {
      readonly segment: string | undefined;
      readonly pathname: string;
      readonly ignored: boolean;
      readonly plain: boolean;
    }
  | undefined {
  const raw = requestPathname(request, config.pathname) ?? "/";
  const decoded = decodeUnreserved(raw);
  const base = normalizeBasePath(config.basePath);
  const inner = stripBase(decoded, base);
  if (inner === undefined) return undefined;
  const segment = firstSegment(inner);
  const named = segment !== undefined && segmentLocaleIndex(segment, config.locales) !== -1;
  // Where the rest starts: after the base and the locale segment (decoded, as long as written).
  const at = base.length + (named ? segment.length + 1 : 0);
  const plain = raw.startsWith(decoded.slice(0, at));
  const routed = decoded.slice(at) || "/";
  const { ignoredPaths } = config;
  const ignored =
    typeof ignoredPaths === "function"
      ? ignoredPaths(routed)
      : isFilePath(routed) || isIgnoredPath(routed, ignoredPaths);
  return { segment, pathname: (plain && raw.slice(at)) || routed, ignored, plain };
}

/**
 * Whether the request is one routing leaves alone: outside `basePath`, a file, or under
 * `ignoredPaths` (internal: the presets skip `preferred` for it).
 */
export function isIgnoredRequest(request: Request, config: RoutePathConfig): boolean {
  return locate(request, config)?.ignored ?? true;
}

const asPreference = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  // `null` and `undefined` are how an app says it has no preference; anything else is a bug.
  if (value !== null && value !== undefined) {
    console.error(
      "[typedintl] preferred answered something other than a locale string:",
      new TypeError(`expected a string, null or undefined, got ${typeof value}`),
    );
  }
  return undefined;
};

const noPreference = (error: unknown): undefined => {
  console.error("[typedintl] preferred threw:", error);
  return undefined;
};

/**
 * `ask()`, an app's `preferred`, as a string or nothing (internal): one that throws, rejects or
 * answers anything else is no preference, so detection decides instead of the request failing.
 * A promise only when `ask` answered a thenable.
 */
export function askPreferred(
  ask: () => string | null | undefined | PromiseLike<string | null | undefined>,
): string | undefined | Promise<string | undefined> {
  try {
    const chosen = ask();
    // A thenable, not `instanceof`: a promise from another realm (a `vm` context, an iframe) counts.
    return typeof chosen === "object" && typeof chosen?.then === "function"
      ? Promise.resolve(chosen).then(asPreference, noPreference)
      : asPreference(chosen);
  } catch (error) {
    noPreference(error);
    return undefined;
  }
}

/**
 * `ask()`, the preset's `preferred`, unless routing leaves the request alone (internal: so a
 * session lookup never runs for `/favicon.ico` or the API).
 */
export function preferredFor(
  request: Request,
  config: RoutePathConfig,
  ask: Parameters<typeof askPreferred>[0] | undefined,
): string | undefined | Promise<string | undefined> {
  return ask === undefined || isIgnoredRequest(request, config) ? undefined : askPreferred(ask);
}

/** The localized path: base, locale, then the rest, with no repeated slashes. */
function localizedPath(base: string, locale: string, rest: string, trailingSlash: boolean): string {
  const path = `${base}/${locale}${rest}`.replaceAll(/\/{2,}/gu, "/");
  if (trailingSlash) return path.endsWith("/") ? path : `${path}/`;
  return path.length > 1 && path.endsWith("/") ? path.replace(/\/+$/u, "") : path;
}

/**
 * The redirect to `target` (with the request's query), as a path on the request's origin. `from`:
 * a path that named the locale in another case redirects the same way for everyone (`308`); one
 * spelled with escapes does too, but `private`, as shared caches may key the spellings apart. Any
 * other redirect depends on the visitor (cookie, `Accept-Language`, `preferred`): `307`, not
 * stored, varying on what was read.
 */
function redirectTo(
  request: Request,
  target: string,
  from: "path" | "encoded path" | "visitor",
  config: LocaleRouteConfig,
): Response {
  // A path, not an absolute URL: behind a proxy that ends TLS, `request.url` may say `http:`.
  const headers = new Headers({
    Location: `${target}${new URL(request.url, "http://localhost").search}`,
  });
  if (from === "encoded path") headers.set("Cache-Control", "private");
  if (from === "visitor") {
    headers.set("Cache-Control", "no-store");
    const vary = [
      config.ignoreAcceptLanguage === true ? "" : "Accept-Language",
      config.ignoreCookie === true ? "" : "Cookie",
    ].filter((name) => name.length > 0);
    if (vary.length > 0) headers.set("Vary", vary.join(", "));
  }
  return new Response(null, { status: from === "visitor" ? 307 : 308, headers });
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
 *   basePath: "/admin",
 *   redirect: true,
 *   ignoredPaths: ["/api"],
 * });
 * if (route.redirect) return route.redirect; // `/admin/courses` → `/admin/th/courses`
 * ```
 */
export function resolveLocaleRoute<const TLocale extends string = string>(
  request: Request,
  config: LocaleRouteConfig<TLocale>,
): LocaleRoute<TLocale> {
  const redirect = config.redirect === true;
  const detected = detectLocaleDetails(request, {
    ...config,
    ignorePath: redirect ? false : config.ignorePath,
  });
  const at = locate(request, config);
  if (at === undefined) {
    const full = requestPathname(request, config.pathname) ?? "/";
    return { ...detected, pathname: full, ignored: true, redirect: undefined };
  }
  const { segment, pathname, ignored, plain } = at;
  const base = normalizeBasePath(config.basePath);
  const { locale, source } = detected;
  // A locale segment (or base) spelled with escapes is answered with its plain spelling, as one in
  // another case is: only plain URLs reach the app, so no later step reads the path differently.
  const needed = redirect && !ignored && (segment !== locale || !plain) && isPageRequest(request);
  const pathRedirect = plain ? "path" : "encoded path";
  return {
    ...detected,
    pathname,
    ignored,
    redirect: needed
      ? redirectTo(
          request,
          localizedPath(base, locale, pathname, config.trailingSlash === true),
          source === "path" ? pathRedirect : "visitor",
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
