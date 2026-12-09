import { detectLocaleDetails } from "../../server/detect.js";

/**
 * Request header {@link localeFunctionMiddleware} sends with every server function call from the
 * browser: the locale the page shows. {@link localeMiddleware} reads it on server function requests
 * only, and only when it names a configured locale exactly.
 */
export const LOCALE_HEADER = "x-typedintl-locale";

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
const withVary = async (response: Response, extra: readonly string[]): Promise<Response> => {
  const { applyVaryHeader } = await import("../../server/context.js");
  try {
    applyVaryHeader(response.headers, { acceptLanguage: false, cookie: false, extra });
    return response;
  } catch {
    const copy = new Response(response.body, response);
    applyVaryHeader(copy.headers, { acceptLanguage: false, cookie: false, extra });
    return copy;
  }
};

/**
 * TanStack Start request middleware: detects the locale, loads its catalog, runs the request inside
 * `runWithLocale` (so `getRequestLocale()` works in loaders and server functions) and adds `Vary`
 * for the headers detection read.
 *
 * Detection order: for a server function request, the {@link LOCALE_HEADER} that
 * {@link localeFunctionMiddleware} sends (the URL of such a request names no locale); otherwise
 * the first path segment; then the `locale` cookie, `Accept-Language` and the default locale.
 * A locale from the path adds no `Vary`. The server-only code is imported on first request, so
 * the module is safe in the isomorphic `start.ts`.
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - Cookie name and path detection.
 * @returns A request middleware for `createStart`.
 * @example
 * ```ts
 * // src/start.ts
 * export const startInstance = createStart(() => ({
 *   requestMiddleware: [localeMiddleware(i18n)],
 *   functionMiddleware: [localeFunctionMiddleware(i18n)],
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
    // TanStack's server function fetcher marks its requests with this header.
    const serverFn = request.headers.get("x-tsr-serverfn") === "true";
    const sent = serverFn ? request.headers.get(LOCALE_HEADER) : null;
    const { locale, source } = detectLocaleDetails(request, {
      locales: i18n.locales,
      defaultLocale: i18n.defaultLocale,
      preferred: sent !== null && i18n.locales.includes(sent) ? sent : undefined,
      cookieName: cookie === false ? undefined : cookie,
      ignoreCookie: cookie === false,
      ignorePath: !path || serverFn,
    });
    const [{ runWithLocale }] = await Promise.all([
      import("../../server/context.js"),
      i18n.intl.preloadLocale(locale),
    ]);
    const result = await runWithLocale(locale, () => next());
    if (source === "path") return result;
    const vary = serverFn ? [LOCALE_HEADER, "Accept-Language"] : ["Accept-Language"];
    if (cookie !== false) vary.push("Cookie");
    return { ...result, response: await withVary(result.response, vary) };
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

/** What {@link localeFunctionMiddleware} needs from a `defineI18n()` result. */
export interface LocaleFunctionMiddlewareI18n {
  readonly intl: { getLocale(): string };
}

/** The options a TanStack Start function middleware client function receives (subset). */
export interface FunctionClientOptionsLike<TResult> {
  readonly next: (context?: { readonly headers?: HeadersInit }) => Promise<TResult>;
}

/**
 * A TanStack Start function middleware, typed structurally so `@tanstack/react-start` is not a
 * dependency: `createMiddleware({ type: "function" }).client(fn)` returns the same runtime shape.
 */
export interface LocaleFunctionMiddleware {
  readonly "~types": {
    readonly type: "function";
    readonly middlewares: undefined;
    readonly input: undefined;
    readonly allInput: undefined;
    readonly output: undefined;
    readonly allOutput: undefined;
    readonly clientContext: undefined;
    readonly allClientContextBeforeNext: undefined;
    readonly allClientContextAfterNext: undefined;
    readonly serverContext: undefined;
    readonly serverSendContext: undefined;
    readonly allServerSendContext: undefined;
    readonly allServerContext: undefined;
    readonly clientSendContext: undefined;
    readonly allClientSendContext: undefined;
    readonly validator: undefined;
  };
  readonly options: {
    readonly type: "function";
    readonly client: <TResult>(options: FunctionClientOptionsLike<TResult>) => Promise<TResult>;
  };
}

/**
 * TanStack Start function middleware: server functions called from the browser send the locale the
 * page shows (in {@link LOCALE_HEADER}), so {@link localeMiddleware} runs them in that locale
 * rather than one detected from the cookie or `Accept-Language`. Calls made during server
 * rendering already run in the page request's locale and send nothing.
 *
 * Register it next to {@link localeMiddleware}, which validates the header.
 *
 * @param i18n - The `defineI18n()` result.
 * @returns A function middleware for `createStart`.
 * @example
 * ```ts
 * // src/start.ts
 * export const startInstance = createStart(() => ({
 *   requestMiddleware: [localeMiddleware(i18n)],
 *   functionMiddleware: [localeFunctionMiddleware(i18n)],
 * }));
 * ```
 */
export function localeFunctionMiddleware(
  i18n: LocaleFunctionMiddlewareI18n,
): LocaleFunctionMiddleware {
  const client = <TResult>({ next }: FunctionClientOptionsLike<TResult>): Promise<TResult> =>
    typeof window === "undefined"
      ? next()
      : next({ headers: { [LOCALE_HEADER]: i18n.intl.getLocale() } });
  return {
    "~types": {
      type: "function",
      middlewares: undefined,
      input: undefined,
      allInput: undefined,
      output: undefined,
      allOutput: undefined,
      clientContext: undefined,
      allClientContextBeforeNext: undefined,
      allClientContextAfterNext: undefined,
      serverContext: undefined,
      serverSendContext: undefined,
      allServerSendContext: undefined,
      allServerContext: undefined,
      clientSendContext: undefined,
      allClientSendContext: undefined,
      validator: undefined,
    },
    options: { type: "function", client },
  };
}
