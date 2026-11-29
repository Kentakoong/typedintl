import { describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { createProxy } from "../../src/next/index.js";
import { localeMiddleware } from "../../src/providers/tanstack-start/index.js";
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
    expect(off.context.res.headers.get("Vary")).toBe("Accept-Language");
    expect(off.context.res.headers.get("Set-Cookie")).toBeNull();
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

describe("typedintl/next createProxy", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "de"],
    defaultLocale: "en",
    prefixMode: "always",
    pathnames: { "/": "/", "/checkout": { en: "/checkout", de: "/kasse" } },
  });
  const proxy = createProxy(i18n, { routes });

  it("rewrites a localized URL to the internal route and sets the cookie", () => {
    const response = proxy(request("/de/kasse?x=1"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("http://shop.test/de/checkout?x=1");
    expect(response.headers.get("Set-Cookie")).toBe(
      "locale=de; Max-Age=31536000; Path=/; SameSite=Lax",
    );
    expect(response.headers.get("Vary")).toBe("Accept-Language, Cookie");
  });

  it("redirects (308) the internal slug to its public URL", () => {
    const response = proxy(request("/de/checkout"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("http://shop.test/de/kasse");
  });

  it("redirects unprefixed URLs to the detected locale", () => {
    const fromHeader = proxy(request("/checkout", { "accept-language": "de" }));
    expect(fromHeader.status).toBe(307);
    expect(fromHeader.headers.get("location")).toBe("http://shop.test/de/kasse");
    const fromCookie = proxy(request("/", { cookie: "locale=de" }));
    expect(fromCookie.headers.get("location")).toBe("http://shop.test/de");
  });

  it("still accepts the route table as its first argument", () => {
    const response = createProxy(routes, { routes })(request("/de/kasse"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("http://shop.test/de/checkout");
  });

  it("passes canonical unknown routes through and can disable the cookie", () => {
    const noCookie = createProxy(i18n, { routes, cookie: false });
    const response = noCookie(request("/en"));
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Vary")).toBe("Accept-Language");
    const unmatched = {
      ...routes,
      match: () => null,
      withLocale: { unsafe: (path: string) => path },
    };
    const passthrough = createProxy(i18n, { routes: unmatched })(request("/missing"));
    expect(passthrough.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("typedintl/providers/tanstack-start localeMiddleware", () => {
  it("is a request middleware that runs next inside runWithLocale and adds Vary", async () => {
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
    expect(result.response.headers.get("Vary")).toBe("Accept-Language, Cookie");
    expect(i18n.forLocale("de").t("hello", { name: "Ada" })).toBe("Hallo, Ada!");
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
});
