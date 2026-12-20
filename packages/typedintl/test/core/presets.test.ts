import { describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { createProxy } from "../../src/providers/next/proxy.js";
import {
  LOCALE_HEADER,
  localeFunctionMiddleware,
  localeMiddleware,
} from "../../src/providers/tanstack-start/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { i18nMiddleware, type HonoContextLike } from "../../src/server/hono/index.js";
import { getRequestLocale } from "../../src/server/index.js";

const i18n = defineI18n({
  config: { locales: ["en", "de"] },
  messages: { hello: "Hello, {name}!" },
  load: { de: () => Promise.resolve({ hello: "Hallo, {name}!" }) },
});

/** Minimal stand-in for Hono's `Context`. */
function honoContext(url: string, headers: Record<string, string> = {}) {
  const vars = new Map<string, unknown>();
  const raw = new Request(url, { headers });
  const context: HonoContextLike & { res: Response } = {
    req: { raw, query: (name) => new URL(url).searchParams.get(name) ?? undefined },
    res: new Response("ok"),
    set: (key, value) => {
      vars.set(key, value);
    },
  };
  return { context, vars };
}

describe("typedintl/server/hono i18nMiddleware", () => {
  it("sets locale, intl and t from ?lang= and writes the cookie", async () => {
    const { context, vars } = honoContext("http://x/api?lang=de");
    let seen: string | undefined;
    await i18nMiddleware(i18n)(context, () => {
      seen = getRequestLocale();
      return Promise.resolve();
    });
    expect(seen).toBe("de");
    expect(vars.get("locale")).toBe("de");
    expect(vars.get("intl")).toBe(i18n.forLocale("de"));
    expect(vars.get("t")).toBe(i18n.forLocale("de").t);
    expect(context.res.headers.get("Vary")).toBe("Accept-Language, Cookie");
    expect(context.res.headers.get("Content-Language")).toBe("de");
    expect(context.res.headers.get("Set-Cookie")).toBe(
      "locale=de; Max-Age=31536000; Path=/; SameSite=Lax",
    );
  });

  it("reads the cookie and Accept-Language without writing a cookie", async () => {
    const fromCookie = honoContext("http://x/", { cookie: "locale=de" });
    await i18nMiddleware(i18n)(fromCookie.context, () => Promise.resolve());
    expect(fromCookie.vars.get("locale")).toBe("de");
    expect(fromCookie.context.res.headers.get("Set-Cookie")).toBeNull();

    const fromHeader = honoContext("http://x/", { "accept-language": "de-AT,en;q=0.5" });
    await i18nMiddleware(i18n)(fromHeader.context, () => Promise.resolve());
    expect(fromHeader.vars.get("locale")).toBe("de");
  });

  it("honours custom query, cookie and vary options", async () => {
    const custom = honoContext("http://x/?l=de", { cookie: "lang=en" });
    await i18nMiddleware(i18n, { queryParam: "l", cookie: "lang", vary: false })(
      custom.context,
      () => Promise.resolve(),
    );
    expect(custom.vars.get("locale")).toBe("de");
    expect(custom.context.res.headers.get("Vary")).toBeNull();
    expect(custom.context.res.headers.get("Set-Cookie")).toContain("lang=de");

    const off = honoContext("http://x/de/page?lang=de", { cookie: "locale=de" });
    await i18nMiddleware(i18n, { queryParam: false, cookie: false, path: true })(off.context, () =>
      Promise.resolve(),
    );
    expect(off.vars.get("locale")).toBe("de");
    // The path named the locale: the response does not depend on Accept-Language.
    expect(off.context.res.headers.get("Vary")).toBeNull();
    expect(off.context.res.headers.get("Set-Cookie")).toBeNull();

    const negotiated = honoContext("http://x/page", { "accept-language": "de" });
    await i18nMiddleware(i18n, { cookie: false, path: true })(negotiated.context, () =>
      Promise.resolve(),
    );
    expect(negotiated.context.res.headers.get("Vary")).toBe("Accept-Language");
  });

  it("still sets Vary and Content-Language when the handler throws", async () => {
    const { context } = honoContext("http://x/?lang=de");
    const failing = i18nMiddleware(i18n)(context, () => Promise.reject(new Error("boom")));
    await expect(failing).rejects.toThrow("boom");
    expect(context.res.headers.get("Vary")).toBe("Accept-Language, Cookie");
    expect(context.res.headers.get("Content-Language")).toBe("de");
    expect(context.res.headers.get("Set-Cookie")).toContain("locale=de");
  });
});

// A plain `Request` (NextRequest is a subclass): the proxy only needs the Fetch API.
const request = (path: string, headers: Record<string, string> = {}) =>
  new Request(new URL(path, "http://shop.test"), { headers });

/** A `NextRequest`-like request under a `basePath`: `nextUrl.pathname` excludes it. */
const basePathRequest = (basePath: string, path: string) => {
  const url = new URL(`${basePath}${path}`, "http://shop.test");
  return Object.assign(new Request(url), {
    nextUrl: { pathname: path, search: url.search, basePath },
  });
};

const pathnames = { "/": "/", "/checkout": { en: "/checkout", de: "/kasse" } };
const DE_COOKIE = "locale=de; Max-Age=31536000; Path=/; SameSite=Lax";
const EN_COOKIE = "locale=en; Max-Age=31536000; Path=/; SameSite=Lax";

/** The parts of a proxy response the tests compare. */
const summary = (response: Response) => ({
  status: response.status,
  location: response.headers.get("location"),
  rewrite: response.headers.get("x-middleware-rewrite"),
  cookie: response.headers.get("Set-Cookie"),
  vary: response.headers.get("Vary"),
});

describe("typedintl/next createProxy (prefixMode: always)", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "de"],
    defaultLocale: "en",
    prefixMode: "always",
    pathnames,
  });
  const proxy = createProxy(i18n, { routes });

  it("rewrites a localized URL to the internal route, sets the cookie and adds no Vary", () => {
    expect(summary(proxy(request("/de/kasse?x=1")))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/de/checkout?x=1",
      cookie: DE_COOKIE,
      vary: null,
    });
    // The cookie already holds the URL's locale: nothing to write.
    expect(
      proxy(request("/de/kasse", { cookie: "locale=de" })).headers.get("Set-Cookie"),
    ).toBeNull();
  });

  it("redirects (308) the internal slug to its public URL", () => {
    const response = proxy(request("/de/checkout"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("http://shop.test/de/kasse");
    expect(response.headers.get("Vary")).toBeNull();
  });

  it("redirects unprefixed URLs to the detected locale, varying on its inputs", () => {
    const fromHeader = proxy(request("/checkout", { "accept-language": "de" }));
    expect(summary(fromHeader)).toEqual({
      status: 307,
      location: "http://shop.test/de/kasse",
      rewrite: null,
      cookie: null,
      vary: "Accept-Language, Cookie",
    });
    const fromCookie = proxy(request("/", { cookie: "locale=de" }));
    expect(fromCookie.headers.get("location")).toBe("http://shop.test/de");
  });

  it("prefers the locale a localized slug names over detection", () => {
    expect(summary(proxy(request("/kasse", { cookie: "locale=en" })))).toEqual({
      status: 308,
      location: "http://shop.test/de/kasse",
      rewrite: null,
      cookie: DE_COOKIE,
      vary: null,
    });
  });

  it("still accepts the route table as its first argument", () => {
    const response = createProxy(routes, { routes })(request("/de/kasse"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("http://shop.test/de/checkout");
  });

  it("can disable the cookie, and rewrites unknown routes under their locale", () => {
    const noCookie = createProxy(i18n, { routes, cookie: false });
    expect(summary(noCookie(request("/de/missing")))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/de/missing",
      cookie: null,
      vary: null,
    });
    expect(noCookie(request("/missing", { cookie: "locale=de" })).headers.get("location")).toBe(
      "http://shop.test/en/missing",
    );
    expect(noCookie(request("/missing")).headers.get("Vary")).toBe("Accept-Language");
  });

  it("writes cookie attributes", () => {
    const custom = createProxy(i18n, {
      routes,
      cookie: { name: "lang", domain: ".shop.test", secure: true, sameSite: "Strict", maxAge: 60 },
    });
    expect(custom(request("/de")).headers.get("Set-Cookie")).toBe(
      "lang=de; Max-Age=60; Domain=.shop.test; Path=/; Secure; SameSite=Strict",
    );
    expect(custom(request("/", { cookie: "lang=de" })).headers.get("location")).toBe(
      "http://shop.test/de",
    );
  });
});

describe("typedintl/next createProxy (prefixMode: as-needed)", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "de"],
    defaultLocale: "en",
    prefixMode: "as-needed",
    pathnames,
  });
  const proxy = createProxy(i18n, { routes });

  it("redirects an unprefixed URL to the detected non-default locale, keeping its cookie", () => {
    const response = proxy(request("/", { cookie: "locale=de", "accept-language": "de" }));
    expect(summary(response)).toEqual({
      status: 307,
      location: "http://shop.test/de",
      rewrite: null,
      cookie: null,
      vary: "Accept-Language, Cookie",
    });
    expect(
      proxy(request("/checkout?x=1", { "accept-language": "de" })).headers.get("location"),
    ).toBe("http://shop.test/de/kasse?x=1");
  });

  it("rewrites an unprefixed URL to the default locale when that is what detection finds", () => {
    expect(summary(proxy(request("/checkout", { "accept-language": "fr" })))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/en/checkout",
      cookie: null,
      vary: "Accept-Language, Cookie",
    });
  });

  it("serves a prefixed URL as named, and switches the cookie to it", () => {
    expect(summary(proxy(request("/de/kasse", { cookie: "locale=en" })))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/de/checkout",
      cookie: DE_COOKIE,
      vary: null,
    });
  });

  it("redirects a default-locale prefix to the unprefixed URL (307) and remembers the choice", () => {
    expect(summary(proxy(request("/en/checkout", { cookie: "locale=de" })))).toEqual({
      status: 307,
      location: "http://shop.test/checkout",
      rewrite: null,
      cookie: EN_COOKIE,
      vary: null,
    });
    // The next request then stays in English.
    expect(
      proxy(request("/checkout", { cookie: "locale=en", "accept-language": "de" })).headers.get(
        "x-middleware-rewrite",
      ),
    ).toBe("http://shop.test/en/checkout");
  });

  it("redirects a non-default locale's slug without its prefix (308)", () => {
    expect(summary(proxy(request("/kasse")))).toEqual({
      status: 308,
      location: "http://shop.test/de/kasse",
      rewrite: null,
      cookie: DE_COOKIE,
      vary: null,
    });
  });

  it("serves the default locale without detection, cookie or Vary when localeDetection is off", () => {
    const fixed = createProxy(i18n, { routes, localeDetection: false });
    expect(summary(fixed(request("/", { cookie: "locale=de", "accept-language": "de" })))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/en",
      cookie: null,
      vary: null,
    });
    expect(fixed(request("/de/kasse")).headers.get("Set-Cookie")).toBeNull();
  });

  it("keeps the basePath on redirects and rewrites", () => {
    expect(proxy(basePathRequest("/shop", "/de/checkout")).headers.get("location")).toBe(
      "http://shop.test/shop/de/kasse",
    );
    expect(proxy(basePathRequest("/shop", "/de/kasse")).headers.get("x-middleware-rewrite")).toBe(
      "http://shop.test/shop/de/checkout",
    );
    expect(proxy(basePathRequest("/shop", "/en")).headers.get("location")).toBe(
      "http://shop.test/shop",
    );
    expect(proxy(basePathRequest("/shop", "/")).headers.get("x-middleware-rewrite")).toBe(
      "http://shop.test/shop/en",
    );
  });

  it("follows the trailingSlash setting instead of fighting Next's own redirect", () => {
    expect(proxy(request("/de/kasse/")).headers.get("location")).toBe("http://shop.test/de/kasse");
    const slashed = createProxy(i18n, {
      routes: defineLocalizedRoutes({ ...routes, trailingSlash: true }),
    });
    expect(slashed(request("/de/kasse/")).headers.get("x-middleware-rewrite")).toBe(
      "http://shop.test/de/checkout",
    );
    expect(slashed(request("/de/kasse")).headers.get("location")).toBe(
      "http://shop.test/de/kasse/",
    );
    expect(slashed(basePathRequest("/shop", "/en/")).headers.get("location")).toBe(
      "http://shop.test/shop/",
    );
  });
});

describe("typedintl/next createProxy (prefixMode: never)", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "de"],
    defaultLocale: "en",
    prefixMode: "never",
    pathnames: { ...pathnames, "/about": "/about" },
  });
  const proxy = createProxy(i18n, { routes });

  it("serves a shared URL in the detected locale without resetting the cookie", () => {
    expect(summary(proxy(request("/about", { cookie: "locale=de" })))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/de/about",
      cookie: null,
      vary: "Accept-Language, Cookie",
    });
    expect(
      proxy(request("/about", { "accept-language": "de" })).headers.get("x-middleware-rewrite"),
    ).toBe("http://shop.test/de/about");
  });

  it("serves a locale's own slug in that locale and remembers it", () => {
    expect(summary(proxy(request("/kasse", { cookie: "locale=en" })))).toEqual({
      status: 200,
      location: null,
      rewrite: "http://shop.test/de/checkout",
      cookie: DE_COOKIE,
      vary: null,
    });
  });

  it("redirects to the detected locale's slug", () => {
    expect(summary(proxy(request("/checkout", { cookie: "locale=de" })))).toEqual({
      status: 307,
      location: "http://shop.test/kasse",
      rewrite: null,
      cookie: null,
      vary: "Accept-Language, Cookie",
    });
  });

  it("drops a /<locale> prefix and switches the locale with it", () => {
    expect(summary(proxy(request("/de/kasse", { cookie: "locale=en" })))).toEqual({
      status: 307,
      location: "http://shop.test/kasse",
      rewrite: null,
      cookie: DE_COOKIE,
      vary: null,
    });
    expect(summary(proxy(request("/DE/about")))).toEqual({
      status: 307,
      location: "http://shop.test/about",
      rewrite: null,
      cookie: DE_COOKIE,
      vary: null,
    });
    expect(proxy(request("/de")).headers.get("location")).toBe("http://shop.test/");
  });
});

/** Runs a TanStack request middleware; `next` reports the locale it ran in. */
const runMiddleware = (middleware: ReturnType<typeof localeMiddleware>, incoming: Request) =>
  middleware.options.server({
    request: incoming,
    // Start says which handler a request goes to: server function calls live under `/_serverFn`.
    handlerType: new URL(incoming.url).pathname.startsWith("/_serverFn/") ? "serverFn" : "router",
    next: () => ({ response: new Response("ok"), locale: getRequestLocale() }),
  });

/** A TanStack server function request carrying the page's locale. */
const serverFnRequest = (locale: string): Request =>
  new Request("http://x/_serverFn/abc", {
    headers: { "x-tsr-serverFn": "true", [LOCALE_HEADER]: locale, cookie: "locale=en" },
  });

describe("typedintl/providers/tanstack-start localeMiddleware", () => {
  it("is a request middleware that runs next inside runWithLocale; no Vary for a path locale", async () => {
    const middleware = localeMiddleware(i18n);
    expect(middleware.options.type).toBe("request");
    const next = vi.fn<() => { response: Response; locale: string | undefined }>(() => ({
      response: new Response("ok"),
      locale: getRequestLocale(),
    }));
    const result = await middleware.options.server({
      request: new Request("http://x/de/page"),
      next,
    });
    expect(next).toHaveBeenCalledWith();
    expect(result.locale).toBe("de");
    expect(result.response.headers.get("Vary")).toBeNull();
    expect(i18n.forLocale("de").t("hello", { name: "Ada" })).toBe("Hallo, Ada!");

    const negotiated = await runMiddleware(
      middleware,
      new Request("http://x/page", { headers: { "accept-language": "de" } }),
    );
    expect(negotiated.locale).toBe("de");
    expect(negotiated.response.headers.get("Vary")).toBe("Accept-Language, Cookie");
  });

  it("copies responses with immutable headers and honours options", async () => {
    const middleware = localeMiddleware(i18n, { cookie: false, path: false });
    const result = await middleware.options.server({
      request: new Request("http://x/de/page", { headers: { cookie: "locale=de" } }),
      next: () =>
        Promise.resolve({ response: Response.redirect("http://x/en"), locale: getRequestLocale() }),
    });
    expect(result.locale).toBe("en");
    expect(result.response.status).toBe(302);
    expect(result.response.headers.get("Vary")).toBe("Accept-Language");
  });

  it("runs server functions in the locale the page sent, validated exactly", async () => {
    const middleware = localeMiddleware(i18n);
    const sent = await runMiddleware(middleware, serverFnRequest("de"));
    expect(sent.locale).toBe("de");
    expect(sent.response.headers.get("Vary")).toBe(`${LOCALE_HEADER}, Accept-Language, Cookie`);
    // Not a configured locale (not even after negotiation): ignored, the cookie decides.
    expect((await runMiddleware(middleware, serverFnRequest("de-AT"))).locale).toBe("en");
    expect((await runMiddleware(middleware, serverFnRequest("fr"))).locale).toBe("en");
    // Page requests never read the header.
    const page = new Request("http://x/page", { headers: { [LOCALE_HEADER]: "de" } });
    expect((await runMiddleware(middleware, page)).locale).toBe("en");
  });
});

describe("typedintl/providers/tanstack-start localeFunctionMiddleware", () => {
  const i18nLike = { intl: { getLocale: () => "de" } };

  it("sends the page locale from the browser only", async () => {
    const middleware = localeFunctionMiddleware(i18nLike);
    expect(middleware.options.type).toBe("function");
    const next = vi.fn<(context?: { readonly headers?: HeadersInit }) => Promise<string>>(() =>
      Promise.resolve("result"),
    );
    // Server rendering: the call already runs in the page request's locale.
    expect(await middleware.options.client({ next })).toBe("result");
    expect(next).toHaveBeenLastCalledWith();
    vi.stubGlobal("window", {});
    try {
      await middleware.options.client({ next });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(next).toHaveBeenLastCalledWith({ headers: { [LOCALE_HEADER]: "de" } });
  });
});
