import { applyVaryHeader, cookieHoldsLocale, runWithLocale, serializeCookie } from "../context.js";
import type { SetLocaleCookieOptions } from "../context.js";
import { negotiateLocale, type LocaleSource } from "../detect.js";
import { type LocaleRoutingOptions, preferredFor, routeLocale } from "../route.js";

const ONE_YEAR = 31_536_000;

/** What the presets need from a `defineI18n()` result. */
export interface I18nLike {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  forLocale(this: void, locale: string): { readonly t: unknown };
  preload(this: void, locale: string): Promise<{ readonly t: unknown }>;
}

/**
 * Hono environment for {@link i18nMiddleware}: `c.var.locale`, `c.var.intl` (the cached instance
 * for the request locale) and `c.var.t`.
 *
 * @example
 * ```ts
 * const app = new Hono<I18nEnv<typeof i18n>>();
 * ```
 */
export interface I18nEnv<TI18n extends I18nLike> {
  Variables: {
    locale: TI18n["locales"][number];
    intl: ReturnType<TI18n["forLocale"]>;
    t: ReturnType<TI18n["forLocale"]>["t"];
  };
}

/**
 * The subset of Hono's `Context` the middleware uses (Hono is not a dependency). Hono's `Context`
 * matches it when the app is typed with {@link I18nEnv}.
 */
export interface HonoContextLike {
  readonly req: { readonly raw: Request; query(name: string): string | undefined };
  /** The response; the middleware sets it to the locale redirect instead of calling `next`. */
  res: Response;
  set(key: "locale" | "intl" | "t", value: unknown): void;
}

/**
 * Options for {@link i18nMiddleware}. `TContext` types `preferred`'s context: pass the app's
 * `Context` (`i18nMiddleware<Context<AppEnv>>(i18n, { preferred })`) to read its variables.
 */
export interface I18nMiddlewareOptions<
  TContext extends HonoContextLike = HonoContextLike,
> extends Readonly<LocaleRoutingOptions> {
  /**
   * Query parameter carrying an explicit choice (`?lang=de`); `false` to ignore the query.
   *
   * The choice is stored in the cookie, and any site can link to `?lang=`: a cross-site GET
   * (`SameSite=Lax` lets it through) changes the visitor's stored locale. Set `false` where that
   * matters, and switch the locale through a same-site request that writes the cookie instead.
   *
   * @default "lang"
   */
  readonly queryParam?: string | false | undefined;
  /**
   * Locale cookie: its name, or options. It is read during detection and written when the
   * locale came from `queryParam` and differs from the cookie's. `false` neither reads nor writes
   * it.
   *
   * @default { name: "locale", maxAge: 31536000 }
   */
  readonly cookie?: string | false | SetLocaleCookieOptions | undefined;
  /**
   * Detect from the first path segment after `basePath` (`/de/...`) too. On with `redirect`.
   *
   * @default false
   */
  readonly path?: boolean | undefined;
  /**
   * The user's explicit choice (an account's language), checked after `queryParam` and before the
   * path, the cookie and `Accept-Language`: a function of the request and the context, which may
   * be async. Return `null` or `undefined` to fall through. It is not called for a request routing
   * leaves alone (outside `basePath`, a file, `ignoredPaths`).
   */
  readonly preferred?:
    | ((
        request: Request,
        context: TContext,
      ) => string | null | undefined | PromiseLike<string | null | undefined>)
    | undefined;
  /**
   * Add `Vary: Accept-Language, Cookie`, except when the path named the locale.
   *
   * @default true
   */
  readonly vary?: boolean | undefined;
}

const cookieOptions = (
  cookie: I18nMiddlewareOptions["cookie"],
): SetLocaleCookieOptions | undefined => {
  if (cookie === false) return undefined;
  if (typeof cookie === "string") return { name: cookie, maxAge: ONE_YEAR };
  return { name: "locale", maxAge: ONE_YEAR, ...cookie };
};

/**
 * Hono middleware: detects the request locale (`?lang=`, then `preferred`, then the path when
 * `path` is on, then the `locale` cookie, then `Accept-Language`, then the default), sets `c.var.locale`, `c.var.intl` (from
 * `i18n.forLocale`, loading the catalog first when needed) and `c.var.t`, runs the rest of the
 * request inside `runWithLocale`, and adds `Content-Language`, `Vary` (not when the path named the
 * locale) and, for an explicit `?lang=` choice the cookie does not hold yet, a `Set-Cookie`.
 *
 * With `redirect`, a page request whose path does not name its locale is answered with a redirect
 * to the URL that does (`/docs` → `/de/docs`), except `ignoredPaths`; see `LocaleRoutingOptions`
 * of `@typedintl/core/server`.
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - Query parameter, cookie, path detection, `Vary`, the preferred locale and
 * routing.
 * @returns A Hono middleware.
 * @throws TypeError for a cookie name, path, domain or `maxAge` that is not valid in a cookie, or
 * `SameSite=None` without `Secure`.
 * @example
 * ```ts
 * const app = new Hono<I18nEnv<typeof i18n>>();
 * app.use(i18nMiddleware(i18n));
 * app.get("/hello", (c) => c.text(c.var.t("hello", { name: "Ada" })));
 * ```
 */
export function i18nMiddleware<TContext extends HonoContextLike = HonoContextLike>(
  i18n: I18nLike,
  options: I18nMiddlewareOptions<TContext> = {},
): (context: TContext, next: () => Promise<void>) => Promise<void> {
  const { queryParam = "lang", vary = true, preferred, redirect = false } = options;
  const cookie = cookieOptions(options.cookie);
  // Fail at setup, not on the first request that writes the cookie.
  if (cookie) serializeCookie(cookie.name ?? "locale", i18n.defaultLocale, cookie);
  const detection = {
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
    cookieName: cookie?.name ?? "locale",
    ignoreCookie: cookie === undefined,
    ignorePath: !(options.path === true || redirect),
    basePath: options.basePath,
    redirect,
    ignoredPaths: options.ignoredPaths,
    trailingSlash: options.trailingSlash,
  };
  return async (context, next) => {
    const request = context.req.raw;
    const query = queryParam === false ? undefined : context.req.query(queryParam);
    const fromQuery =
      query === undefined ? undefined : negotiateLocale([query], i18n.locales, i18n.defaultLocale);
    const chosen =
      fromQuery ??
      (await preferredFor(request, detection, preferred && (() => preferred(request, context))));
    const route = routeLocale(request, { ...detection, preferred: chosen });
    if (route.redirect !== undefined) {
      context.res = route.redirect;
      return;
    }
    const { locale, source } = route;
    const intl = await i18n.preload(locale);
    context.set("locale", locale);
    context.set("intl", intl);
    context.set("t", intl.t);

    try {
      await runWithLocale(locale, () => next());
    } finally {
      // Also when `next()` rejects (a throwing `notFound`): Hono copies these headers onto the
      // response `onError` builds.
      addHeaders(context, { locale, source, vary, cookie, chosen: fromQuery !== undefined });
    }
  };
}

/** `Vary` (not for a locale the path named), `Content-Language`, and the cookie for a `?lang=`. */
function addHeaders(
  context: HonoContextLike,
  add: {
    readonly locale: string;
    readonly source: LocaleSource;
    readonly vary: boolean;
    readonly cookie: SetLocaleCookieOptions | undefined;
    readonly chosen: boolean;
  },
): void {
  const { locale, cookie } = add;
  const { headers } = context.res;
  if (add.vary && add.source !== "path") {
    applyVaryHeader(headers, { cookie: cookie !== undefined });
  }
  headers.set("Content-Language", locale);
  const name = cookie?.name ?? "locale";
  if (cookie !== undefined && add.chosen && !cookieHoldsLocale(context.req.raw, name, locale)) {
    headers.append("Set-Cookie", serializeCookie(name, locale, cookie));
  }
}
