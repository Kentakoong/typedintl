import { detectLocale } from "../../server/detect.js";

/** What the preset needs from a `defineI18n()` result. */
export interface LocaleMiddlewareI18n {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly intl: { preloadLocale(locale: string): Promise<void> };
}

/** Options for {@link localeMiddleware}. */
export interface LocaleMiddlewareOptions {
  /** Locale cookie name; `false` ignores cookies. @default "locale" */
  readonly cookie?: string | false | undefined;
  /** Detect from the first path segment (`/$locale/...` routes). @default true */
  readonly path?: boolean | undefined;
}

/** The options a TanStack Start request middleware server function receives (subset). */
export interface RequestServerOptionsLike<TResult> {
  readonly request: Request;
  readonly next: () => TResult | Promise<TResult>;
}

/**
 * A TanStack Start request middleware, typed structurally so `@tanstack/react-start` is not a
 * dependency: `createMiddleware().server(fn)` returns the same runtime shape.
 */
export interface LocaleRequestMiddleware {
  readonly "~types": {
    readonly type: "request";
    readonly allInput: undefined;
    readonly allOutput: undefined;
    readonly middlewares: undefined;
    readonly serverContext: undefined;
    readonly allServerContext: undefined;
  };
  readonly options: {
    readonly type: "request";
    readonly server: <TResult extends { readonly response: Response }>(
      options: RequestServerOptionsLike<TResult>,
    ) => Promise<TResult>;
  };
}

/** `response` with `Vary` merged; responses with immutable headers are copied first. */
const withVary = async (response: Response, cookie: boolean): Promise<Response> => {
  const { applyVaryHeader } = await import("../../server/context.js");
  try {
    applyVaryHeader(response.headers, { cookie });
    return response;
  } catch {
    const copy = new Response(response.body, response);
    applyVaryHeader(copy.headers, { cookie });
    return copy;
  }
};

/**
 * TanStack Start request middleware: detects the locale (path, then the `locale` cookie, then
 * `Accept-Language`, then the default), loads its catalog, runs the request inside
 * `runWithLocale` (so `getRequestLocale()` works in loaders and server functions) and adds
 * `Vary: Accept-Language, Cookie`. The server-only code is imported on first request, so the
 * module is safe in the isomorphic `start.ts`.
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - Cookie name and path detection.
 * @returns A request middleware for `createStart`.
 * @example
 * ```ts
 * // src/start.ts
 * export const startInstance = createStart(() => ({
 *   requestMiddleware: [localeMiddleware(i18n)],
 * }));
 * ```
 */
export function localeMiddleware(
  i18n: LocaleMiddlewareI18n,
  options: LocaleMiddlewareOptions = {},
): LocaleRequestMiddleware {
  const { cookie = "locale", path = true } = options;
  const server = async <TResult extends { readonly response: Response }>({
    request,
    next,
  }: RequestServerOptionsLike<TResult>): Promise<TResult> => {
    const locale = detectLocale(request, {
      locales: i18n.locales,
      defaultLocale: i18n.defaultLocale,
      cookieName: cookie === false ? undefined : cookie,
      ignoreCookie: cookie === false,
      ignorePath: !path,
    });
    const [{ runWithLocale }] = await Promise.all([
      import("../../server/context.js"),
      i18n.intl.preloadLocale(locale),
    ]);
    const result = await runWithLocale(locale, () => next());
    return { ...result, response: await withVary(result.response, cookie !== false) };
  };
  const types: LocaleRequestMiddleware["~types"] = {
    type: "request",
    allInput: undefined,
    allOutput: undefined,
    middlewares: undefined,
    serverContext: undefined,
    allServerContext: undefined,
  };
  return { "~types": types, options: { type: "request", server } };
}
