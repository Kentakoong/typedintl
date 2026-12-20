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
  type IgnoredPaths,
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
    const config = { ...base, basePath: "/admin/" };
    expect(detectLocaleDetails(request("http://x/admin/th/courses"), config)).toEqual({
      locale: "th",
      source: "path",
    });
    // The base path's own first segment is no locale, and a path outside the base names none.
    expect(detectLocaleDetails(request("http://x/admin"), config).source).toBe("default");
    expect(detectLocaleDetails(request("http://x/th/courses"), config).source).toBe("default");
    expect(detectLocaleDetails(request("http://x/admins/th"), config).source).toBe("default");
    // Without it, the root's first segment (as before).
    expect(detectLocaleDetails(request("http://x/th/courses"), base).locale).toBe("th");
  });
});

describe("resolveLocaleRoute", () => {
  const config = {
    ...base,
    basePath: "/admin",
    redirect: true,
    ignoredPaths: ["/api", "/favicon.ico/"],
  } as const;

  it("redirects a path without a locale to the detected one, keeping the base path and query", () => {
    const route = resolveLocaleRoute(
      request("http://x/admin/courses/42?tab=2#top", { cookie: "locale=th" }),
      config,
    );
    expect(route).toMatchObject({ locale: "th", source: "cookie", pathname: "/courses/42" });
    expect(summary(route.redirect)).toEqual({
      status: 307,
      location: "/admin/th/courses/42?tab=2",
      cache: "no-store",
      vary: "Accept-Language, Cookie",
    });
    expect(summary(resolveLocaleRoute(request("http://x/admin"), config).redirect)?.location).toBe(
      "/admin/en",
    );
    expect(
      summary(
        resolveLocaleRoute(request("http://x/admin/", { "accept-language": "zh-CN" }), config)
          .redirect,
      )?.location,
    ).toBe("/admin/zh-CN");
  });

  it("leaves a path that names the locale exactly alone", () => {
    const route = resolveLocaleRoute(request("http://x/admin/th/courses"), config);
    expect(route).toEqual({
      locale: "th",
      source: "path",
      pathname: "/courses",
      ignored: false,
      redirect: undefined,
    });
    expect(resolveLocaleRoute(request("http://x/admin/zh-CN"), config)).toMatchObject({
      locale: "zh-CN",
      pathname: "/",
      redirect: undefined,
    });
  });

  it("fixes the case of a locale segment with a cacheable 308", () => {
    const route = resolveLocaleRoute(request("http://x/admin/TH/courses?x=1"), config);
    expect(summary(route.redirect)).toEqual({
      status: 308,
      location: "/admin/th/courses?x=1",
      cache: null,
      vary: null,
    });
    expect(summary(resolveLocaleRoute(request("http://x/zh-cn/a"), base).redirect)).toBeUndefined();
    expect(
      summary(resolveLocaleRoute(request("http://x/zh-cn/a"), { ...base, redirect: true }).redirect)
        ?.location,
    ).toBe("/zh-CN/a");
  });

  it("moves a page in another locale to the preferred one, and swaps its segment", () => {
    const route = resolveLocaleRoute(request("http://x/admin/en/courses"), {
      ...config,
      preferred: "th",
    });
    expect(route.source).toBe("preferred");
    expect(summary(route.redirect)).toMatchObject({
      status: 307,
      location: "/admin/th/courses",
      cache: "no-store",
    });
  });

  it("never redirects ignored paths, paths outside the base, or what is not GET or HEAD", () => {
    for (const path of ["/admin/api", "/admin/api/users", "/admin/favicon.ico", "/other/page"]) {
      const route = resolveLocaleRoute(request(`http://x${path}`), config);
      expect({ path, ignored: route.ignored, redirect: route.redirect }).toEqual({
        path,
        ignored: true,
        redirect: undefined,
      });
    }
    // `/apis` is not under `/api`.
    expect(resolveLocaleRoute(request("http://x/admin/apis"), config).redirect).toBeDefined();
    expect(resolveLocaleRoute(request("http://x/admin/page", {}, "POST"), config)).toMatchObject({
      ignored: false,
      redirect: undefined,
    });
    expect(
      resolveLocaleRoute(request("http://x/admin/page", {}, "HEAD"), config).redirect,
    ).toBeDefined();
    const byTest = { ...config, ignoredPaths: (path: string) => path.endsWith(".xml") };
    expect(resolveLocaleRoute(request("http://x/admin/sitemap.xml"), byTest).ignored).toBe(true);
    expect(resolveLocaleRoute(request("http://x/admin/sitemap"), byTest).ignored).toBe(false);
  });

  const ignored = (path: string, overrides: { readonly ignoredPaths?: IgnoredPaths } = {}) =>
    resolveLocaleRoute(request(`http://x${path}`), { ...config, ...overrides }).ignored;

  it("skips files without a list, and matches prefixes ignoring case after the locale segment", () => {
    for (const path of [
      "/admin/robots.txt",
      "/admin/assets/app.js",
      "/admin/.well-known/security.txt",
      "/admin/.well-known",
      "/admin/API/users",
      "/admin/th/api/users",
      "/admin/TH/Api",
    ]) {
      expect({ path, ignored: ignored(path) }).toEqual({ path, ignored: true });
    }
    expect(ignored("/admin/v1.2/notes")).toBe(false);
    expect(ignored("/admin/th/courses")).toBe(false);
    // A function replaces the file rule, and gets the path without the base path and the locale.
    const seen: string[] = [];
    const byTest = (path: string) => {
      seen.push(path);
      return false;
    };
    expect(ignored("/admin/th/page.html", { ignoredPaths: byTest })).toBe(false);
    expect(seen).toEqual(["/page.html"]);
  });

  it("follows trailingSlash, collapses repeated slashes, and sends a path on the request's origin", () => {
    const location = (url: string, trailingSlash: boolean) =>
      resolveLocaleRoute(request(url), { ...config, trailingSlash }).redirect?.headers.get(
        "Location",
      );
    expect(location("http://x/admin/courses/", false)).toBe("/admin/en/courses");
    expect(location("http://x/admin/courses", true)).toBe("/admin/en/courses/");
    expect(location("http://x/admin", true)).toBe("/admin/en/");
    expect(location("http://x/admin//evil.com/x", false)).toBe("/admin/en/evil.com/x");
    expect(location("http://x//evil.com", false)).toBeUndefined();
    expect(
      resolveLocaleRoute(request("http://x//evil.com/x"), {
        ...base,
        redirect: true,
      }).redirect?.headers.get("Location"),
    ).toBe("/en/evil.com/x"); // never `//evil.com/...`, which a browser reads as another host
  });

  const vary = (extra: object) =>
    resolveLocaleRoute(request("http://x/admin/a"), {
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
    expect(summary(response)).toMatchObject({ status: 307, location: "/th/courses" });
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
      basePath: "/admin",
      redirect: true,
      ignoredPaths: ["/api"],
    });
    const thrown: unknown = await run(
      middleware,
      request("http://x/admin/courses", { cookie: "locale=th" }),
    ).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Response);
    expect(summary(thrown instanceof Response ? thrown : undefined)).toMatchObject({
      status: 307,
      location: "/admin/th/courses",
      cache: "no-store",
    });
    expect(await run(middleware, request("http://x/admin/th/courses"))).toMatchObject({
      locale: "th",
    });
    expect((await run(middleware, request("http://x/admin/api/x"))).locale).toBe("en");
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
    const underBase = localeMiddleware(i18n, { basePath: "/admin" });
    expect((await run(underBase, request("http://x/admin/th/a"))).locale).toBe("th");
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
      location: "/th/docs?q=1",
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

  it("redirects a URL in another locale to the preferred one, and stores it", () => {
    const proxy = createProxy(i18n, { routes, preferred: () => "th" });
    const response = proxy(request("http://x/en/about"));
    expect(response instanceof Response ? summary(response) : undefined).toMatchObject({
      status: 307,
      location: "http://x/th/about",
      cache: "no-store",
      vary: "Cookie",
    });
    expect(response instanceof Response ? response.headers.get("Set-Cookie") : "").toContain(
      "locale=th",
    );
    const same = proxy(request("http://x/th/about", { cookie: "locale=th" }));
    expect(same instanceof Response ? same.headers.get("x-middleware-rewrite") : "").toBe(
      "http://x/th/about",
    );
    expect(same instanceof Response ? same.headers.get("Set-Cookie") : "").toBeNull();
  });

  it("marks a rewrite the preferred locale decided as personal", () => {
    const asNeeded = defineLocalizedRoutes({ ...routes, prefixMode: "as-needed" });
    const proxy = createProxy(i18n, { routes: asNeeded, preferred: () => "en" });
    const response = proxy(request("http://x/about", { "accept-language": "th" }));
    expect(response instanceof Response ? response.headers.get("x-middleware-rewrite") : "").toBe(
      "http://x/en/about",
    );
    expect(response instanceof Response ? summary(response) : undefined).toMatchObject({
      cache: "no-store",
      vary: "Cookie",
    });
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

  it("passes ignored paths through untouched, without asking preferred", () => {
    const preferred = vi.fn<() => string>(() => "th");
    const proxy = createProxy(i18n, { routes, ignoredPaths: ["/api"], preferred });
    const response = proxy(request("http://x/api/users"));
    expect(response instanceof Response ? response.headers.get("x-middleware-next") : "").toBe("1");
    expect(response instanceof Response ? response.headers.get("Location") : "").toBeNull();
    expect(preferred).not.toHaveBeenCalled();
    const apis = proxy(request("http://x/apis"));
    expect(apis instanceof Response ? apis.headers.get("Location") : "").toBe("http://x/th/apis");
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

/** A page that says which locale it ran in. */
const echoLocale = (_: Request, locale: string) => new Response(locale);

describe("review fixes", () => {
  it("adds the leading slash an explicit pathname lacks", () => {
    expect(detectLocaleDetails(request("http://x/"), { ...base, pathname: "th/a" })).toEqual({
      locale: "th",
      source: "path",
    });
  });

  it("never asks preferred for a request routing leaves alone", async () => {
    const preferred = vi.fn<(incoming: Request) => string>(() => "th");
    const middleware = createLocaleMiddleware({
      ...base,
      basePath: "/admin",
      ignoredPaths: ["/api"],
      preferred,
    });
    await Promise.all(
      ["/admin/api/x", "/admin/th/API", "/admin/favicon.ico", "/other"].map((path) =>
        middleware(request(`http://x${path}`), echoLocale),
      ),
    );
    expect(preferred).not.toHaveBeenCalled();
    expect(await (await middleware(request("http://x/admin/a"), echoLocale)).text()).toBe("th");

    const start = localeMiddleware(i18n, { redirect: true, ignoredPaths: ["/api"], preferred });
    expect((await run(start, request("http://x/api/x"))).locale).toBe("en");
    const hono = honoContext("http://x/robots.txt");
    await i18nMiddleware(i18n, { preferred })(hono.context, () => Promise.resolve());
    expect(hono.vars.get("locale")).toBe("en");
    expect(preferred).toHaveBeenCalledOnce();
  });

  it("never redirects Start server routes or server functions, by handlerType", async () => {
    const middleware = localeMiddleware(i18n, { redirect: true });
    const results = await Promise.all(
      ["server", "serverFn"].map((handlerType) =>
        middleware.options.server({
          request: request("http://x/hooks/payment", { "accept-language": "th" }),
          handlerType,
          next: () => ({ response: new Response("ok"), locale: getRequestLocale() }),
        }),
      ),
    );
    expect(results.map((result) => result.locale)).toEqual(["th", "th"]);
    await expect(
      middleware.options.server({
        request: request("http://x/hooks/payment"),
        handlerType: "router",
        next: () => ({ response: new Response("ok") }),
      }),
    ).rejects.toBeInstanceOf(Response);
  });

  it("refuses SameSite=None without Secure at setup", () => {
    const none = { sameSite: "None" } as const;
    expect(() => serializeLocaleCookie("th", none)).toThrow(TypeError);
    expect(() => createLocaleMiddleware({ ...base, setCookie: none })).toThrow(/SameSite=None/u);
    expect(() => i18nMiddleware(i18n, { cookie: none })).toThrow(TypeError);
    const routes = defineLocalizedRoutes({ ...base, prefixMode: "always" });
    expect(() => createProxy(routes, { routes, cookie: none })).toThrow(TypeError);
    expect(serializeLocaleCookie("th", { ...none, secure: true })).toContain("SameSite=None");
  });
});
