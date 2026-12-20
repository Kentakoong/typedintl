import { describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { createProxy } from "../../src/providers/next/proxy.js";
import {
  LOCALE_HEADER,
  localeMiddleware,
  type NamespaceHydrationOptions,
  type NamespaceHydrationRouter,
  setupNamespaceHydration,
} from "../../src/providers/tanstack-start/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { i18nMiddleware, type HonoContextLike } from "../../src/server/hono/index.js";
import {
  clearLocaleCookie,
  createLocaleMiddleware,
  detectLocaleDetails,
  getRequestLocale,
  resolveLocaleRoute,
  runWithLocale,
  serializeLocaleCookie,
} from "../../src/server/index.js";

const locales = ["en", "th", "zh-CN"] as const;
const base = { locales, defaultLocale: "en" } as const;

/** A request with a cookie or `Accept-Language`, as a browser sends them. */
const request = (url: string, headers: Record<string, string> = {}, method = "GET"): Request =>
  new Request(url, { headers, method });

/** The parts of a redirect a test reads. */
const summary = (response: Response | undefined) =>
  response === undefined
    ? undefined
    : {
        status: response.status,
        location: response.headers.get("Location"),
        cache: response.headers.get("Cache-Control"),
        vary: response.headers.get("Vary"),
      };

describe("detectLocaleDetails basePath", () => {
  it("reads the first segment after the base path, and nothing outside it", () => {
    const config = { ...base, basePath: "/staff/" };
    expect(detectLocaleDetails(request("http://x/staff/th/courses"), config)).toEqual({
      locale: "th",
      source: "path",
    });
    // The base path's own first segment is no locale, and a path outside the base names none.
    expect(detectLocaleDetails(request("http://x/staff"), config).source).toBe("default");
    expect(detectLocaleDetails(request("http://x/th/courses"), config).source).toBe("default");
    expect(detectLocaleDetails(request("http://x/staffroom/th"), config).source).toBe("default");
    // Without it, the root's first segment (as before).
    expect(detectLocaleDetails(request("http://x/th/courses"), base).locale).toBe("th");
  });
});

describe("resolveLocaleRoute", () => {
  const config = {
    ...base,
    basePath: "/staff",
    redirect: true,
    ignoredPaths: ["/api", "/favicon.ico/"],
  } as const;

  it("redirects a path without a locale to the detected one, keeping the base path and query", () => {
    const route = resolveLocaleRoute(
      request("http://x/staff/courses/42?tab=2#top", { cookie: "locale=th" }),
      config,
    );
    expect(route).toMatchObject({ locale: "th", source: "cookie", pathname: "/courses/42" });
    expect(summary(route.redirect)).toEqual({
      status: 307,
      location: "http://x/staff/th/courses/42?tab=2",
      cache: "no-store",
      vary: "Accept-Language, Cookie",
    });
    expect(summary(resolveLocaleRoute(request("http://x/staff"), config).redirect)?.location).toBe(
      "http://x/staff/en",
    );
    expect(
      summary(
        resolveLocaleRoute(request("http://x/staff/", { "accept-language": "zh-CN" }), config)
          .redirect,
      )?.location,
    ).toBe("http://x/staff/zh-CN");
  });

  it("leaves a path that names the locale exactly alone", () => {
    const route = resolveLocaleRoute(request("http://x/staff/th/courses"), config);
    expect(route).toEqual({
      locale: "th",
      source: "path",
      pathname: "/courses",
      ignored: false,
      redirect: undefined,
    });
    expect(resolveLocaleRoute(request("http://x/staff/zh-CN"), config)).toMatchObject({
      locale: "zh-CN",
      pathname: "/",
      redirect: undefined,
    });
  });

  it("fixes the case of a locale segment with a cacheable 308", () => {
    const route = resolveLocaleRoute(request("http://x/staff/TH/courses?x=1"), config);
    expect(summary(route.redirect)).toEqual({
      status: 308,
      location: "http://x/staff/th/courses?x=1",
      cache: null,
      vary: null,
    });
    expect(summary(resolveLocaleRoute(request("http://x/zh-cn/a"), base).redirect)).toBeUndefined();
    expect(
      summary(resolveLocaleRoute(request("http://x/zh-cn/a"), { ...base, redirect: true }).redirect)
        ?.location,
    ).toBe("http://x/zh-CN/a");
  });

  it("moves a page in another locale to the preferred one, and swaps its segment", () => {
    const route = resolveLocaleRoute(request("http://x/staff/en/courses"), {
      ...config,
      preferred: "th",
    });
    expect(route.source).toBe("preferred");
    expect(summary(route.redirect)).toMatchObject({
      status: 307,
      location: "http://x/staff/th/courses",
      cache: "no-store",
    });
  });

  it("never redirects ignored paths, paths outside the base, or what is not GET or HEAD", () => {
    for (const path of ["/staff/api", "/staff/api/users", "/staff/favicon.ico", "/other/page"]) {
      const route = resolveLocaleRoute(request(`http://x${path}`), config);
      expect({ path, ignored: route.ignored, redirect: route.redirect }).toEqual({
        path,
        ignored: true,
        redirect: undefined,
      });
    }
    // `/apis` is not under `/api`.
    expect(resolveLocaleRoute(request("http://x/staff/apis"), config).redirect).toBeDefined();
    expect(resolveLocaleRoute(request("http://x/staff/page", {}, "POST"), config)).toMatchObject({
      ignored: false,
      redirect: undefined,
    });
    expect(
      resolveLocaleRoute(request("http://x/staff/page", {}, "HEAD"), config).redirect,
    ).toBeDefined();
    const byTest = { ...config, ignoredPaths: (path: string) => path.endsWith(".xml") };
    expect(resolveLocaleRoute(request("http://x/staff/sitemap.xml"), byTest).ignored).toBe(true);
    expect(resolveLocaleRoute(request("http://x/staff/sitemap"), byTest).ignored).toBe(false);
  });

  it("follows trailingSlash, collapses repeated slashes and stays on the request's origin", () => {
    const location = (url: string, trailingSlash: boolean) =>
      resolveLocaleRoute(request(url), { ...config, trailingSlash }).redirect?.headers.get(
        "Location",
      );
    expect(location("http://x/staff/courses/", false)).toBe("http://x/staff/en/courses");
    expect(location("http://x/staff/courses", true)).toBe("http://x/staff/en/courses/");
    expect(location("http://x/staff", true)).toBe("http://x/staff/en/");
    expect(location("http://x/staff//evil.com/x", false)).toBe("http://x/staff/en/evil.com/x");
    expect(location("http://x//evil.com", false)).toBeUndefined();
    expect(
      resolveLocaleRoute(request("http://x//evil.com"), {
        ...base,
        redirect: true,
      }).redirect?.headers.get("Location"),
    ).toBe("http://x/en/evil.com");
  });

  const vary = (extra: object) =>
    resolveLocaleRoute(request("http://x/staff/a"), {
      ...config,
      ...extra,
    }).redirect?.headers.get("Vary");

  it("varies only on what detection read", () => {
    expect(vary({ ignoreCookie: true })).toBe("Accept-Language");
    expect(vary({ ignoreAcceptLanguage: true })).toBe("Cookie");
    expect(vary({ ignoreCookie: true, ignoreAcceptLanguage: true })).toBeNull();
  });

  it("reads the path even when ignorePath is set, so a redirect cannot loop", () => {
    const route = resolveLocaleRoute(request("http://x/th/a", { cookie: "locale=en" }), {
      ...base,
      redirect: true,
      ignorePath: true,
    });
    expect(route).toMatchObject({ locale: "th", source: "path", redirect: undefined });
  });
});

describe("createLocaleMiddleware routing", () => {
  it("answers with the redirect (and its cookie) instead of calling next", async () => {
    const middleware = createLocaleMiddleware({
      ...base,
      redirect: true,
      setCookie: { maxAge: 60 },
      preferred: (incoming) => Promise.resolve(incoming.headers.get("x-user-locale")),
    });
    const next = vi.fn<(incoming: Request, locale: string) => Response>(() => new Response("page"));
    const response = await middleware(request("http://x/courses", { "x-user-locale": "th" }), next);
    expect(next).not.toHaveBeenCalled();
    expect(summary(response)).toMatchObject({ status: 307, location: "http://x/th/courses" });
    expect(response.headers.get("Set-Cookie")).toBe("locale=th; Max-Age=60; Path=/; SameSite=Lax");

    const page = await middleware(request("http://x/th/courses", { "x-user-locale": "th" }), next);
    expect(await page.text()).toBe("page");
    expect(next).toHaveBeenCalledWith(expect.any(Request), "th");
    // No preference: the path decides, and nothing is stored or varied.
    const named = await middleware(request("http://x/zh-CN/a"), next);
    expect(named.headers.get("Set-Cookie")).toBeNull();
    expect(named.headers.get("Vary")).toBeNull();
  });

  it("keeps the old behavior without redirect, with a preferred function", async () => {
    const middleware = createLocaleMiddleware({ ...base, preferred: () => "th" });
    const response = await middleware(
      request("http://x/courses"),
      (_, locale) => new Response(locale),
    );
    expect(await response.text()).toBe("th");
    expect(response.status).toBe(200);
  });
});

describe("locale cookie helpers", () => {
  it("writes and clears the cookie with its attributes", () => {
    expect(serializeLocaleCookie("th")).toBe("locale=th; Path=/; SameSite=Lax");
    expect(
      serializeLocaleCookie("th", {
        name: "lang",
        maxAge: 31_536_000,
        domain: ".example.com",
        secure: true,
        sameSite: "None",
      }),
    ).toBe("lang=th; Max-Age=31536000; Domain=.example.com; Path=/; Secure; SameSite=None");
    expect(clearLocaleCookie({ domain: ".example.com", secure: true, maxAge: 99 })).toBe(
      "locale=; Max-Age=0; Domain=.example.com; Path=/; Secure; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
    expect(() => clearLocaleCookie({ name: "bad name" })).toThrow(TypeError);
  });
});

const i18n = defineI18n({
  config: { locales: ["en", "th"] },
  messages: { hello: "Hello" },
  load: { th: () => Promise.resolve({ hello: "สวัสดี" }) },
});

/** Runs a TanStack request middleware; `next` reports the locale it ran in. */
const run = (middleware: ReturnType<typeof localeMiddleware>, incoming: Request) =>
  middleware.options.server({
    request: incoming,
    next: () => ({ response: new Response("ok"), locale: getRequestLocale() }),
  });

describe("TanStack Start localeMiddleware routing", () => {
  it("throws the redirect, which Start sends, for a page that names no locale", async () => {
    const middleware = localeMiddleware(i18n, {
      basePath: "/staff",
      redirect: true,
      ignoredPaths: ["/api"],
    });
    const thrown: unknown = await run(
      middleware,
      request("http://x/staff/courses", { cookie: "locale=th" }),
    ).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Response);
    expect(summary(thrown instanceof Response ? thrown : undefined)).toMatchObject({
      status: 307,
      location: "http://x/staff/th/courses",
      cache: "no-store",
    });
    expect(await run(middleware, request("http://x/staff/th/courses"))).toMatchObject({
      locale: "th",
    });
    expect((await run(middleware, request("http://x/staff/api/x"))).locale).toBe("en");
  });

  it("never redirects a server function call, which runs in its page's locale", async () => {
    const middleware = localeMiddleware(i18n, { redirect: true, preferred: () => "en" });
    const call = request("http://x/_serverFn/abc", {
      "x-tsr-serverFn": "true",
      [LOCALE_HEADER]: "th",
    });
    expect((await run(middleware, call)).locale).toBe("th");
    const unsent = request("http://x/_serverFn/abc", { "x-tsr-serverFn": "true" });
    expect((await run(middleware, unsent)).locale).toBe("en");
  });

  it("reads the path after basePath and takes an async preferred locale", async () => {
    const underBase = localeMiddleware(i18n, { basePath: "/staff" });
    expect((await run(underBase, request("http://x/staff/th/a"))).locale).toBe("th");
    const preferred = localeMiddleware(i18n, { preferred: () => Promise.resolve("th") });
    const result = await run(preferred, request("http://x/en/a"));
    expect(result.locale).toBe("th");
    expect(result.response.headers.get("Vary")).toBe("Accept-Language, Cookie");
  });
});

/** Minimal stand-in for Hono's `Context`. */
function honoContext(url: string, headers: Record<string, string> = {}) {
  const vars = new Map<string, unknown>();
  const raw = new Request(url, { headers });
  const context: HonoContextLike = {
    req: { raw, query: (name) => new URL(url).searchParams.get(name) ?? undefined },
    res: new Response("ok"),
    set: (key, value) => {
      vars.set(key, value);
    },
  };
  return { context, vars };
}

describe("Hono i18nMiddleware routing", () => {
  it("sets the redirect as the response instead of calling next", async () => {
    const { context } = honoContext("http://x/docs?q=1", { "accept-language": "th" });
    const next = vi.fn<() => Promise<void>>(() => Promise.resolve());
    await i18nMiddleware(i18n, { redirect: true })(context, next);
    expect(next).not.toHaveBeenCalled();
    expect(summary(context.res)).toMatchObject({
      status: 307,
      location: "http://x/th/docs?q=1",
      cache: "no-store",
      vary: "Accept-Language, Cookie",
    });

    const page = honoContext("http://x/th/docs");
    await i18nMiddleware(i18n, { redirect: true })(page.context, next);
    expect(next).toHaveBeenCalledOnce();
    expect(page.vars.get("locale")).toBe("th");
  });

  it("checks ?lang= first, then preferred, and stores only ?lang=", async () => {
    const preferred = vi.fn<(incoming: Request, context: HonoContextLike) => string | null>(
      (_, context) => (context.req.raw.headers.get("x-user") === "ada" ? "th" : null),
    );
    const middleware = i18nMiddleware(i18n, { preferred });
    const fromUser = honoContext("http://x/a", { "x-user": "ada" });
    await middleware(fromUser.context, () => Promise.resolve());
    expect(fromUser.vars.get("locale")).toBe("th");
    expect(fromUser.context.res.headers.get("Set-Cookie")).toBeNull();
    expect(preferred).toHaveBeenCalledWith(fromUser.context.req.raw, fromUser.context);

    const fromQuery = honoContext("http://x/a?lang=en", { "x-user": "ada" });
    await middleware(fromQuery.context, () => Promise.resolve());
    expect(fromQuery.vars.get("locale")).toBe("en");
    expect(fromQuery.context.res.headers.get("Set-Cookie")).toContain("locale=en");
  });
});

describe("Next createProxy preferred and ignoredPaths", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "th"],
    defaultLocale: "en",
    prefixMode: "always",
  });

  it("redirects a URL in another locale to the preferred one, without storing it", () => {
    const proxy = createProxy(i18n, { routes, preferred: () => "th" });
    const response = proxy(request("http://x/en/about"));
    expect(response instanceof Response ? summary(response) : undefined).toMatchObject({
      status: 307,
      location: "http://x/th/about",
      cache: "no-store",
    });
    expect(response instanceof Response ? response.headers.get("Set-Cookie") : "").toBeNull();
    const same = proxy(request("http://x/th/about"));
    expect(same instanceof Response ? same.headers.get("x-middleware-rewrite") : "").toBe(
      "http://x/th/about",
    );
  });

  it("returns a promise only for an async preferred locale", async () => {
    const proxy = createProxy(i18n, { routes, preferred: () => Promise.resolve(null) });
    const pending = proxy(request("http://x/about", { "accept-language": "th" }));
    expect(pending).toBeInstanceOf(Promise);
    expect(summary(await pending)).toEqual({
      status: 307,
      location: "http://x/th/about",
      cache: "no-store",
      vary: "Accept-Language, Cookie",
    });
  });

  it("passes ignored paths through untouched", () => {
    const proxy = createProxy(i18n, { routes, ignoredPaths: ["/api"] });
    const response = proxy(request("http://x/api/users"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("Location")).toBeNull();
    expect(proxy(request("http://x/apis")).headers.get("Location")).toBe("http://x/en/apis");
  });
});

/** A hydration i18n whose `intl` records the locales it is switched to. */
const app = (setLocale = vi.fn<(locale: string) => Promise<void>>(() => Promise.resolve())) => {
  let current = "en";
  const intl = {
    getLocale: () => current,
    setLocale: (locale: string) => {
      current = locale;
      return setLocale(locale);
    },
  };
  const hydrationI18n: NamespaceHydrationOptions["i18n"] = {
    intl,
    isLocale: (value) => value === "en" || value === "th",
    preload: () => Promise.resolve(),
  };
  const namespaces = { dehydrateUntil: () => ({ preloaded: {}, rendered: Promise.resolve({}) }) };
  return { hydrationI18n, namespaces, setLocale, intl };
};

describe("setupNamespaceHydration locale", () => {
  it("sends the request's locale and switches the browser's instance before hydrating", async () => {
    const { hydrationI18n, namespaces, setLocale, intl } = app();
    const server: NamespaceHydrationRouter = { isServer: true, options: {} };
    setupNamespaceHydration(server, { i18n: hydrationI18n, namespaces, locale: true });
    const state: unknown = await runWithLocale("th", () => server.options.dehydrate?.());
    expect(state).toMatchObject({ typedintlLocale: "th" });
    // Outside a request (no localeMiddleware) nothing is sent.
    expect(await server.options.dehydrate?.()).not.toHaveProperty("typedintlLocale");

    const client: NamespaceHydrationRouter = { isServer: false, options: {} };
    setupNamespaceHydration(client, { i18n: hydrationI18n, namespaces, locale: true });
    await client.options.hydrate?.(state);
    expect(setLocale).toHaveBeenCalledExactlyOnceWith("th");
    expect(intl.getLocale()).toBe("th");
    await client.options.hydrate?.(state);
    expect(setLocale).toHaveBeenCalledOnce();
  });

  it("sends nothing by default, and never a locale the app lacks", async () => {
    const { hydrationI18n, namespaces, setLocale } = app();
    const server: NamespaceHydrationRouter = { isServer: true, options: {} };
    setupNamespaceHydration(server, { i18n: hydrationI18n, namespaces });
    expect(await runWithLocale("th", () => server.options.dehydrate?.())).not.toHaveProperty(
      "typedintlLocale",
    );
    const custom: NamespaceHydrationRouter = { isServer: true, options: {} };
    setupNamespaceHydration(custom, { i18n: hydrationI18n, namespaces, locale: () => "de" });
    expect(await custom.options.dehydrate?.()).not.toHaveProperty("typedintlLocale");

    // A client without the option ignores a sent locale; one with it ignores an unknown one.
    const off: NamespaceHydrationRouter = { isServer: false, options: {} };
    setupNamespaceHydration(off, { i18n: hydrationI18n, namespaces });
    await off.options.hydrate?.({ typedintlLocale: "th" });
    const on: NamespaceHydrationRouter = { isServer: false, options: {} };
    setupNamespaceHydration(on, { i18n: hydrationI18n, namespaces, locale: true });
    await on.options.hydrate?.({ typedintlLocale: "de" });
    expect(setLocale).not.toHaveBeenCalled();
  });

  it("reports a failed switch and still hydrates", async () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (error: unknown) => reported.push(error));
    const { hydrationI18n, namespaces } = app(
      vi.fn<(locale: string) => Promise<void>>(() => Promise.reject(new Error("offline"))),
    );
    const client: NamespaceHydrationRouter = { isServer: false, options: {} };
    setupNamespaceHydration(client, { i18n: hydrationI18n, namespaces, locale: () => "th" });
    await expect(client.options.hydrate?.({ typedintlLocale: "th" })).resolves.toBeUndefined();
    expect(reported).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});
