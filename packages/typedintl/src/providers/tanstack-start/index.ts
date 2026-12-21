import { isFn, isObj } from "@typedintl/shared";
import {
  type DehydratedNamespaces,
  hydrateNamespaces,
  type NamespaceLoadFailure,
  type NamespacePreloader,
  type StreamedNamespaces,
} from "../../namespace/hydrate.js";
import { detectLocaleDetails, type LocaleSource } from "../../server/detect.js";
import type { LocaleRoutingOptions } from "../../server/route.js";

/**
 * Request header {@link localeFunctionMiddleware} sends with every server function call from the
 * browser: the locale the page shows. {@link localeMiddleware} reads it on server function requests
 * only, and only when it names a configured locale exactly.
 */
export const LOCALE_HEADER = "x-typedintl-locale";

/** What the preset needs from a `defineI18n()` result. */
export interface LocaleMiddlewareI18n<TLocale extends string = string> {
  readonly locales: readonly TLocale[];
  readonly defaultLocale: TLocale;
  readonly intl: { preloadLocale(this: void, locale: string): Promise<void> };
}

/** Options for {@link localeMiddleware}. */
export interface LocaleMiddlewareOptions extends Readonly<LocaleRoutingOptions> {
  /** Locale cookie name; `false` ignores cookies. @default "locale" */
  readonly cookie?: string | false | undefined;
  /**
   * Detect from the first path segment after `basePath` (`/$locale/...` routes). On with
   * `redirect`.
   * @default true
   */
  readonly path?: boolean | undefined;
  /**
   * The user's explicit choice, checked first (an account's language): a function of the request,
   * which may be async. Return `null` or `undefined` to fall through to the path, the cookie and
   * `Accept-Language`. A server function call from the browser runs in the locale its page shows
   * ({@link LOCALE_HEADER}) instead. It is not called for a request routing leaves alone (outside
   * `basePath`, a file, `ignoredPaths`).
   */
  readonly preferred?:
    | ((request: Request) => string | null | undefined | PromiseLike<string | null | undefined>)
    | undefined;
}

/** The options a TanStack Start request middleware server function receives (subset). */
export interface RequestServerOptionsLike<TResult> {
  readonly request: Request;
  readonly next: () => TResult | Promise<TResult>;
  /**
   * What handles the request, as Start decides from its path: `"serverFn"` (a server function
   * call) or `"router"` (a page, and a server route too). A request without it is a page: the
   * `x-tsr-serverFn` header, which any client can send, never makes it a server function call.
   */
  readonly handlerType?: string | undefined;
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

/** The `Vary` names a response gets when its locale did not come from the path. */
const varyFor = (serverFn: boolean, cookie: string | false): string[] => {
  const vary = serverFn ? [LOCALE_HEADER, "Accept-Language"] : ["Accept-Language"];
  if (cookie !== false) vary.push("Cookie");
  return vary;
};

/**
 * `next()` in `locale`: its catalog loaded, inside `runWithLocale`, and the response varying on the
 * headers detection read (none when the path named the locale).
 */
async function runIn<TResult extends { readonly response: Response }>(
  i18n: LocaleMiddlewareI18n,
  route: { readonly locale: string; readonly source: LocaleSource },
  vary: readonly string[],
  next: () => TResult | Promise<TResult>,
): Promise<TResult> {
  const { locale, source } = route;
  const [{ runWithLocale }] = await Promise.all([
    import("../../server/context.js"),
    i18n.intl.preloadLocale(locale),
  ]);
  const result = await runWithLocale(locale, () => next());
  if (source === "path") return result;
  return { ...result, response: await withVary(result.response, vary) };
}

/**
 * TanStack Start request middleware: detects the locale, loads its catalog, runs the request inside
 * `runWithLocale` (so `getRequestLocale()` works in loaders and server functions) and adds `Vary`
 * for the headers detection read.
 *
 * Detection order: for a server function request, the {@link LOCALE_HEADER} that
 * {@link localeFunctionMiddleware} sends (the URL of such a request names no locale); otherwise
 * `preferred(request)`, then the first path segment after `basePath`; then the `locale` cookie,
 * `Accept-Language` and the default locale. A locale from the path adds no `Vary`. The server-only
 * code is imported on first request, so the module is safe in the isomorphic `start.ts`.
 *
 * With `redirect`, a page request whose path does not name its locale is answered with a redirect
 * to the URL that does (`/admin/courses` → `/admin/th/courses`), except server function calls
 * (by Start's `handlerType`), files and `ignoredPaths`; see `LocaleRoutingOptions` of
 * `@typedintl/core/server`. Start reports a server route as a page request, so list server routes
 * (an `/api`) in `ignoredPaths`.
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - Cookie name, path detection, the preferred locale and routing.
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
  const decide = decider(i18n, options);
  const server = async <TResult extends { readonly response: Response }>({
    request,
    next,
    handlerType,
  }: RequestServerOptionsLike<TResult>): Promise<TResult> => {
    const route = await decide({ request, handlerType }, false);
    // Start answers a thrown `Response` with it, as it does `throw redirect()`.
    // oxlint-disable-next-line typescript/only-throw-error -- Start's redirect protocol
    if (route.redirect !== undefined) throw route.redirect;
    return route.run(next);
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

/** What one call of a {@link localeStep} reads: Start's request middleware options will do. */
export interface LocaleStepInput {
  readonly request: Request;
  /** What handles the request, as Start's middleware receives it (`"serverFn"`, `"router"`). */
  readonly handlerType?: string | undefined;
  /**
   * The user's explicit choice for this call, in place of the step's `preferred` option: a locale
   * (an account's language read after the session), a function of the request, or `null` for none.
   * `undefined` uses the option.
   */
  readonly preferred?:
    | string
    | null
    | ((request: Request) => string | null | undefined | PromiseLike<string | null | undefined>)
    | undefined;
}

/** The request's locale, as one call of a {@link localeStep} decided it. */
export interface LocaleStepResult<TLocale extends string = string> {
  /** The request's locale, one of the app's. */
  readonly locale: TLocale;
  /** Where it came from. */
  readonly source: LocaleSource;
  /**
   * The path without the base path and the locale segment: what the app's own routes see
   * (`/courses` for `/admin/th/courses`).
   */
  readonly pathname: string;
  /** Whether routing leaves the request alone: outside `basePath`, a file, or `ignoredPaths`. */
  readonly ignored: boolean;
  /**
   * With `redirect`, the redirect a page request needs (`307`/`308`), for the app to send, add its
   * cookies to, or replace with its own target. Never for a server function call.
   */
  readonly redirect: Response | undefined;
  /**
   * Runs the rest of the request in `locale`, as {@link localeMiddleware} does: loads its catalog,
   * runs `next` inside `runWithLocale` (so `getRequestLocale()`, a route's reads and
   * `setupNamespaceHydration`'s `locale: true` see it), and adds `Vary` for the headers detection
   * read.
   */
  run<TResult extends { readonly response: Response }>(
    next: () => TResult | Promise<TResult>,
  ): Promise<TResult>;
}

/**
 * {@link localeMiddleware} as a step an app calls between its own request steps, for an app that
 * needs the locale in the middle of its middleware: after refusing a request, with a preferred
 * locale known only once the session is read, or to add its cookies to the redirect or send
 * another target. It decides as the middleware does (same options, `LOCALE_HEADER` for server
 * function calls, `preferred` not asked for an ignored request), but hands the redirect back
 * instead of throwing it, and runs the rest only when the app calls `run`. Call it as often as
 * needed (before and after the session, say).
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - As {@link localeMiddleware} takes them.
 * @returns `(input) => Promise<LocaleStepResult>`; `input` may be Start's middleware options.
 * @example
 * ```ts
 * const locale = localeStep(i18n, { redirect: true, basePath: "/admin", ignoredPaths: ["/api"] });
 * const appMiddleware = createMiddleware().server(async (options) => {
 *   const session = await readSession(options.request);
 *   const route = await locale({ ...options, preferred: session?.language ?? null });
 *   if (route.redirect) return withSessionCookies(route.redirect);
 *   return route.run(() => options.next({ context: { session } }));
 * });
 * ```
 */
export function localeStep<const TLocale extends string>(
  i18n: LocaleMiddlewareI18n<TLocale>,
  options: LocaleMiddlewareOptions = {},
): (input: LocaleStepInput) => Promise<LocaleStepResult<TLocale>> {
  const decide = decider(i18n, options);
  return (input) => decide(input, true);
}

/**
 * The one decision behind {@link localeMiddleware} and {@link localeStep}. `full` says whether the
 * caller reads the path the app's routes see (`pathname`, `ignored`); without it, a request that
 * needs neither a redirect nor `preferred` is detected without loading the routing code.
 */
function decider<const TLocale extends string>(
  i18n: LocaleMiddlewareI18n<TLocale>,
  options: LocaleMiddlewareOptions,
): (input: LocaleStepInput, full: boolean) => Promise<LocaleStepResult<TLocale>> {
  const { cookie = "locale", path = true, redirect = false } = options;
  const detection = {
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
    cookieName: cookie === false ? undefined : cookie,
    ignoreCookie: cookie === false,
    basePath: options.basePath,
    ignoredPaths: options.ignoredPaths,
    trailingSlash: options.trailingSlash,
  };
  return async ({ request, handlerType, preferred = options.preferred }, full) => {
    // A server function call, as Start says (by its path), not by the `x-tsr-serverFn` header a
    // client can set on any request: its URL names no locale, and it is never redirected.
    const serverFn = handlerType === "serverFn";
    const page = !serverFn && handlerType !== "server";
    const sent = serverFn ? request.headers.get(LOCALE_HEADER) : null;
    const fromHeader: string | undefined = i18n.locales.find((locale) => locale === sent);
    const config = {
      ...detection,
      preferred: fromHeader,
      ignorePath: serverFn || !(path || redirect),
    };
    const done = (route: StepRoute<TLocale>): LocaleStepResult<TLocale> =>
      stepResult(i18n, varyFor(serverFn, cookie), route);
    const ask = askOf(request, preferred);
    const redirects = page && redirect;
    // The routing code loads on the first request that may be redirected or ask `preferred`: an app
    // with neither (and the browser, which imports `start.ts` too) never downloads it.
    if (!full && ask === undefined && !redirects) return done(detectLocaleDetails(request, config));
    const routing = await import("../../server/route.js");
    config.preferred ??= page
      ? await routing.preferredFor(request, detection, ask)
      : ask && (await routing.askPreferred(ask));
    if (!full && !redirects) return done(detectLocaleDetails(request, config));
    return done(routing.resolveLocaleRoute(request, { ...config, redirect: redirects }));
  };
}

/** The part of a route that {@link LocaleStepResult} and `run` read. */
interface StepRoute<TLocale extends string> {
  readonly locale: TLocale;
  readonly source: LocaleSource;
  readonly pathname?: string;
  readonly ignored?: boolean;
  readonly redirect?: Response | undefined;
}

/** `ask`, the app's `preferred` for this call, as a function; `undefined` for none. */
const askOf = (
  request: Request,
  preferred: LocaleStepInput["preferred"],
): (() => string | null | undefined | PromiseLike<string | null | undefined>) | undefined => {
  if (preferred === null || preferred === undefined) return undefined;
  return () => (typeof preferred === "function" ? preferred(request) : preferred);
};

const stepResult = <TLocale extends string>(
  i18n: LocaleMiddlewareI18n<TLocale>,
  vary: readonly string[],
  route: StepRoute<TLocale>,
): LocaleStepResult<TLocale> => ({
  locale: route.locale,
  source: route.source,
  pathname: route.pathname ?? "/",
  ignored: route.ignored ?? false,
  redirect: route.redirect,
  run: (next) => runIn(i18n, route, vary, next),
});

/** What {@link localeFunctionMiddleware} needs from a `defineI18n()` result. */
export interface LocaleFunctionMiddlewareI18n {
  readonly intl: { getLocale(this: void): string };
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

/**
 * Same well-known symbol as `namespace/preload.ts`: `set[ROUTE_CHUNKS](routeIds)` gives the code
 * chunks of the routes, read from the router the set was set up with.
 */
const ROUTE_CHUNKS = Symbol.for("typedintl.routeChunks");
/** The same symbol as `namespace/preload.ts`: `set[PAGE_LOCALE]()` gives the page's locale. */
const PAGE_LOCALE = Symbol.for("typedintl.pageLocale");

/** The key of the router's dehydrated state that carries the namespaces. */
const STATE_KEY = "typedintlNamespaces";
/** The key of the router's dehydrated state that carries the request's locale. */
const LOCALE_KEY = "typedintlLocale";

/**
 * What {@link setupNamespaceHydration} needs from a TanStack router, typed structurally so
 * `@tanstack/react-router` is not a dependency: a `createRouter()` result.
 */
export interface NamespaceHydrationRouter {
  readonly isServer: boolean;
  readonly options: {
    dehydrate?(this: void): unknown;
    hydrate?(this: void, dehydrated: unknown): unknown;
  };
  /** Start's manifest of each route's chunks (server only), for `namespacePreloadLinks`' `routes`. */
  readonly ssr?: RouteChunksRouter["ssr"];
  /** Attached by Start for the request being rendered (server only). */
  readonly serverSsr?:
    | {
        onRenderFinished(listener: () => void): void;
        onCleanup?(listener: (settled: boolean) => void): void;
      }
    | undefined;
}

/** Options for {@link setupNamespaceHydration}. */
export interface NamespaceHydrationOptions {
  /** The `defineI18n()` result. */
  readonly i18n: NamespacePreloader;
  /** The request's `createNamespaceSet(i18n)` (the one in the router context). */
  readonly namespaces: { dehydrateUntil(finished: PromiseLike<unknown>): StreamedNamespaces };
  /**
   * Called on the server once a page rendered, with the namespaces it recorded while rendering
   * that no route preloaded (they reach the browser at the end of the page; the browser loads
   * them as soon as their modules define them, without holding hydration back). Collect the
   * names in tests to assert what a page renders. The page has been rendered and
   * streamed by then, so a throw cannot fail the request: it is reported like `onLoadError`'s
   * default (`reportError`, else `console.error`) on the server, and the browser still gets the
   * namespaces.
   *
   * @default nothing
   */
  readonly onUnpreloaded?: ((namespaces: DehydratedNamespaces) => void) | undefined;
  /**
   * Called in the browser with each namespace load that fails before hydrating. The page then
   * hydrates with what loaded, and a namespace that failed loads again when a component asks for
   * it (its `useTranslations` suspends until it does). Rethrow to stop hydrating instead. Also
   * called when a file of a bundled namespace fails, then or later (a switch to another
   * language): once per file, until it loads. For a file that failed before the page hydrated
   * it is called with the page's next load, where a rethrow is ignored.
   *
   * @default `reportError` (the browser's, which monitoring tools catch as an uncaught error),
   * else `console.error`
   */
  readonly onLoadError?: ((error: unknown, failure: NamespaceLoadFailure) => void) | undefined;
  /**
   * Send the request's locale with the page, and switch `i18n.intl` to it in the browser before
   * the page hydrates, so code outside components (a toast, a loader, the locale
   * `localeFunctionMiddleware` sends) uses it from the start. `true` sends the locale
   * {@link localeMiddleware} detected (`getRequestLocale()`); a function returns the one to send,
   * on the server (read from the router's matches, say). A locale the app does not support is not
   * sent. A failed switch is reported like `onLoadError`'s default and does not stop hydrating.
   *
   * @default false
   */
  readonly locale?: boolean | (() => string | undefined) | undefined;
}

/** Reports an error nothing can catch: the runtime's `reportError`, else `console.error`. */
const report = (message: string, cause: unknown): void => {
  const error = new Error(`[typedintl] ${message}`, { cause });
  const reportError: unknown = Reflect.get(globalThis, "reportError");
  if (isFn(reportError)) Reflect.apply(reportError, globalThis, [error]);
  else console.error(error);
};

/**
 * The default `onLoadError`: an error naming the namespaces, with the load's error as its cause.
 * Before the page hydrates, or after it for a bundled namespace's file.
 */
const reportLoadError = (error: unknown, { locale, namespaces }: NamespaceLoadFailure): void => {
  report(`Namespaces of "${locale}" failed to load (${namespaces.join(", ")})`, error);
};

const ignoreUnpreloaded = (): void => {};

/** The locale to send with the page: `option`'s, else the request's (`localeMiddleware`). */
async function localeToSend(
  option: NamespaceHydrationOptions["locale"],
  i18n: NamespacePreloader,
): Promise<string | undefined> {
  if (option === undefined || option === false) return undefined;
  const locale =
    option === true ? (await import("../../server/context.js")).getRequestLocale() : option();
  return i18n.isLocale(locale) ? locale : undefined;
}

/** Switches the browser's instance to the page's `locale` (reported, never thrown, on failure). */
async function switchLocale(intl: object, locale: unknown): Promise<void> {
  const setLocale: unknown = Reflect.get(intl, "setLocale");
  const getLocale: unknown = Reflect.get(intl, "getLocale");
  if (typeof locale !== "string" || !isFn(setLocale)) return;
  if (isFn(getLocale) && Reflect.apply(getLocale, intl, []) === locale) return;
  try {
    await Reflect.apply(setLocale, intl, [locale]);
  } catch (error) {
    report(`Locale "${locale}" failed to load before hydrating`, error);
  }
}

/**
 * Send the namespaces of a request with its page, and load them in the browser before it
 * hydrates (`@typedintl/core/namespace`). Call it in `getRouter()` with the router and the request's
 * namespace set; it wraps the router's `dehydrate` and `hydrate` (keeping any you set).
 *
 * Start serializes the router state after the route loaders ran but before the page renders, so
 * a plain `set.dehydrate()` there misses what `useTranslations` records while rendering. This sends
 * the preloaded namespaces with the first chunk (the browser starts loading them at once) and the
 * ones recorded while rendering as a promise that resolves when the render ends (Start streams
 * it). The browser hydrates once both loaded: for a page without slow streamed Suspense boundaries
 * that costs nothing; one that streams hydrates at the end of the stream. When the route preloads
 * cover the page, the promise brings nothing; `onUnpreloaded` hears the others.
 *
 * A namespace that fails to load in the browser does not stop hydration: `onLoadError` reports it
 * and the page hydrates with what loaded. With `locale`, the request's locale goes with them and
 * the browser's `i18n.intl` switches to it before hydrating.
 *
 * @param router - The `createRouter()` result.
 * @param options - The i18n instance, the request's namespace set, and the reporters.
 * @example
 * ```ts
 * // src/router.tsx
 * export function getRouter() {
 *   const namespaces = createNamespaceSet(i18n);
 *   const router = createRouter({ routeTree, context: { namespaces } });
 *   setupNamespaceHydration(router, { i18n, namespaces });
 *   return router;
 * }
 * ```
 */
export function setupNamespaceHydration(
  router: NamespaceHydrationRouter,
  options: NamespaceHydrationOptions,
): void {
  const {
    i18n,
    namespaces,
    onUnpreloaded = ignoreUnpreloaded,
    onLoadError = reportLoadError,
  } = options;
  const routerOptions = router.options;
  if (router.isServer) {
    // `namespacePreloadLinks(set, { routes })` in a route's `head()`, which has no router: the set
    // reads the routes' chunks from this router's manifest (Start attaches it later: read then).
    Reflect.set(namespaces, ROUTE_CHUNKS, (routeIds: readonly string[]): string[] =>
      chunksOfRoutes(router.ssr, routeIds),
    );
    // And the page's locale, where the app says how to read it: the hints of what the browser
    // loads in that locale as it starts (`eager` of the chunk map).
    if (isFn(options.locale)) Reflect.set(namespaces, PAGE_LOCALE, options.locale);
    const own = routerOptions.dehydrate;
    routerOptions.dehydrate = async () => {
      const base: unknown = await own?.();
      // Read when Start dehydrates: `serverSsr` belongs to the request being rendered.
      const ssr = router.serverSsr;
      const finished = new Promise<void>((resolve) => {
        if (ssr === undefined) {
          resolve();
          return;
        }
        ssr.onRenderFinished(resolve);
        // An aborted request never finishes rendering: settle anyway.
        ssr.onCleanup?.(() => {
          resolve();
        });
      });
      const { preloaded, rendered } = namespaces.dehydrateUntil(finished);
      const state: StreamedNamespaces = {
        preloaded,
        // The browser needs these names whatever the callback does, and a rejection would be
        // serialized into the page (its message included) instead of reaching the server's logs.
        rendered: rendered.then((late) => {
          try {
            if (Object.keys(late).length > 0) onUnpreloaded(late);
          } catch (error) {
            report("onUnpreloaded threw", error);
          }
          return late;
        }),
      };
      const locale = await localeToSend(options.locale, i18n);
      return {
        ...(isObj(base) ? base : undefined),
        [STATE_KEY]: state,
        ...(locale === undefined ? undefined : { [LOCALE_KEY]: locale }),
      };
    };
  } else {
    const own = routerOptions.hydrate;
    routerOptions.hydrate = async (dehydrated: unknown) => {
      const locale = isObj(dehydrated) ? dehydrated[LOCALE_KEY] : undefined;
      await Promise.all([
        own?.(dehydrated),
        hydrateNamespaces(i18n, isObj(dehydrated) ? dehydrated[STATE_KEY] : undefined, {
          onLoadError,
        }),
        options.locale !== undefined && options.locale !== false && i18n.isLocale(locale)
          ? switchLocale(i18n.intl, locale)
          : undefined,
      ]);
    };
  }
}

/**
 * What {@link routeChunks} reads of a TanStack router, typed structurally: its matches and, on
 * the server, Start's manifest of each route's chunks.
 */
export interface RouteChunksRouter {
  readonly state: { readonly matches: readonly { readonly routeId: string }[] };
  readonly ssr?:
    | {
        readonly manifest?:
          | {
              readonly routes: Readonly<
                Record<string, { readonly preloads?: readonly unknown[] | undefined } | undefined>
              >;
            }
          | undefined;
      }
    | undefined;
}

/** The `href` of a manifest preload: the entry itself when it is a string, else its field. */
function hrefOf(preload: unknown): unknown {
  if (typeof preload === "string") return preload;
  return isObj(preload) ? Reflect.get(preload, "href") : undefined;
}

/**
 * The chunks Start preloads for the matched routes (the server's manifest): pass them to
 * `namespacePreloadLinks(namespaces, { code, locale })` of `@typedintl/core/namespace/chunks` so
 * the page hints the words of every route chunk, also on a first request whose render has not
 * recorded them yet. `[]` in the browser and in development.
 *
 * @param router - The router (`useRouter()`).
 * @returns The chunk URLs.
 * @example
 * ```tsx
 * // After the page's content: React hoists the links into the streamed <head>.
 * function NamespaceLinks() {
 *   const { namespaces, locale } = Route.useRouteContext();
 *   const code = routeChunks(useRouter());
 *   return namespacePreloadLinks(namespaces, { code, locale }).map((link) => (
 *     <link key={link.href} {...link} />
 *   ));
 * }
 * ```
 */
export function routeChunks(router: RouteChunksRouter): string[] {
  return chunksOfRoutes(
    router.ssr,
    router.state.matches.map((match) => match.routeId),
  );
}

/** The chunks a Start manifest preloads for `routeIds`; `[]` without a manifest. */
function chunksOfRoutes(ssr: RouteChunksRouter["ssr"], routeIds: readonly string[]): string[] {
  const routes = ssr?.manifest?.routes;
  if (routes === undefined) return [];
  const out: string[] = [];
  for (const routeId of routeIds) {
    for (const preload of routes[routeId]?.preloads ?? []) {
      const href = hrefOf(preload);
      if (typeof href === "string") out.push(href);
    }
  }
  return out;
}
