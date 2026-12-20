import { describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { createProxy } from "../../src/providers/next/proxy.js";
import { localeMiddleware } from "../../src/providers/tanstack-start/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { i18nMiddleware, type HonoContextLike } from "../../src/server/hono/index.js";
import {
  createLocaleMiddleware,
  detectLocaleDetails,
  resolveLocaleRoute,
} from "../../src/server/index.js";

// RFC 3986 §6.2.2.2: `%65` is `e`, so `/%65n/x` is the URL `/en/x`. Routing reads the locale
// segment, `ignoredPaths` and the file rule decoded, and answers a page whose locale segment is
// spelled encoded with a redirect to its plain spelling. `%2F` is no unreserved character: it stays
// encoded, and never becomes a separator.

const locales = ["en", "th"] as const;
const base = { locales, defaultLocale: "en" } as const;
const config = { ...base, redirect: true, ignoredPaths: ["/api"] } as const;

const request = (url: string, headers: Record<string, string> = {}): Request =>
  new Request(url, { headers });

const route = (path: string, overrides: object = {}) => {
  const result = resolveLocaleRoute(request(`http://x${path}`), { ...config, ...overrides });
  return {
    locale: result.locale,
    source: result.source,
    pathname: result.pathname,
    ignored: result.ignored,
    status: result.redirect?.status,
    location: result.redirect?.headers.get("Location") ?? undefined,
  };
};

describe("resolveLocaleRoute with a percent-encoded path", () => {
  it("reads an encoded locale segment and redirects to its plain spelling (308)", () => {
    expect(route("/%65n/%6fverview")).toEqual({
      locale: "en",
      source: "path",
      pathname: "/overview",
      ignored: false,
      status: 308,
      location: "/en/overview",
    });
    expect(route("/%74h/x")).toMatchObject({ locale: "th", status: 308, location: "/th/x" });
    // Upper- and lower-case hex digits, and an encoded upper-case letter, which the case fix covers.
    expect(route("/e%6E/%6Fverview")).toMatchObject({ status: 308, location: "/en/overview" });
    expect(route("/%45N/x")).toMatchObject({ locale: "en", status: 308, location: "/en/x" });
    expect(route("/staff/%65n/%6fverview", { basePath: "/staff" })).toMatchObject({
      locale: "en",
      status: 308,
      location: "/staff/en/overview",
    });
    expect(route("/%73taff/en/x", { basePath: "/staff" })).toMatchObject({
      status: 308,
      location: "/staff/en/x",
    });
    // The redirect keeps the query, and a cookie never moves a locale the path names.
    const withQuery = resolveLocaleRoute(
      request("http://x/%74h/x?q=1", { cookie: "locale=en" }),
      config,
    );
    expect(withQuery.redirect?.headers.get("Location")).toBe("/th/x?q=1");
  });

  it("leaves a path whose locale segment is plain as it is, encoded rest included", () => {
    expect(route("/en/%6fverview")).toEqual({
      locale: "en",
      source: "path",
      pathname: "/%6fverview",
      ignored: false,
      status: undefined,
      location: undefined,
    });
    expect(route("/th/%E0%B8%81")).toMatchObject({ pathname: "/%E0%B8%81", status: undefined });
  });

  it("never decodes %2F into a separator", () => {
    expect(route("/en%2Fx")).toMatchObject({
      locale: "en",
      source: "default",
      location: "/en/en%2Fx",
    });
    // No locale segment: the rest is kept as written, as on any other path.
    expect(route("/%65n%2Fx")).toMatchObject({ source: "default", location: "/en/%65n%2Fx" });
    expect(route("/en/a%2Fb")).toMatchObject({ pathname: "/a%2Fb", status: undefined });
    expect(route("/%61pi%2Fx")).toMatchObject({ ignored: false, location: "/en/%61pi%2Fx" });
  });

  it("matches ignoredPaths and the file rule against the decoded path", async () => {
    for (const path of ["/%61pi/x", "/%41PI", "/en/%61pi/x", "/%65n/api", "/assets/app%2Ejs"]) {
      expect({ path, ...route(path) }).toMatchObject({ path, ignored: true, status: undefined });
    }
    const preferred = vi.fn<() => string>(() => "th");
    const ignored = createLocaleMiddleware({ ...config, preferred });
    const response = await ignored(request("http://x/%61pi/x"), () => new Response("ok"));
    expect(response.status).toBe(200);
    expect(preferred).not.toHaveBeenCalled();
  });

  it("detects an encoded locale segment without redirect", () => {
    expect(detectLocaleDetails(request("http://x/%74h/x"), base)).toEqual({
      locale: "th",
      source: "path",
    });
    expect(
      detectLocaleDetails(request("http://x/admin/%74h/x"), { ...base, basePath: "/admin" }),
    ).toEqual({ locale: "th", source: "path" });
  });
});

const i18n = defineI18n({
  config: { locales: ["en", "th"] },
  messages: { hello: "Hello" },
  load: { th: () => Promise.resolve({ hello: "สวัสดี" }) },
});

const echo = (_: Request, locale: string) => new Response(locale);

const locationOf = (response: unknown) =>
  response instanceof Response ? [response.status, response.headers.get("Location")] : response;

const cacheOf = (path: string) =>
  resolveLocaleRoute(request(`http://x${path}`), config).redirect?.headers.get("Cache-Control");
const at = (pathname: string) => resolveLocaleRoute(request("http://x/"), { ...config, pathname });

const viaRequest = (path: string) => {
  const { redirect, ...rest } = resolveLocaleRoute(request(`http://x${path}`), config);
  return { ...rest, location: redirect?.headers.get("Location") };
};
const viaPathname = (path: string) => {
  const { redirect, ...rest } = at(path);
  return { ...rest, location: redirect?.headers.get("Location") };
};

describe("the redirect from an encoded spelling", () => {
  it("is private, so no shared cache stores a redirect for a spelling it may key apart", () => {
    expect(cacheOf("/%65n/x")).toBe("private");
    // A plain spelling in the wrong case stays a public permanent redirect.
    expect(cacheOf("/EN/x")).toBeNull();
    // A detected locale's redirect was already no-store.
    expect(cacheOf("/x")).toBe("no-store");
  });

  it("reads an explicit pathname as a URL path, so %2e%2e never becomes a literal ..", () => {
    expect(at("/%65n/%2e%2e/admin").pathname).not.toContain("..");
    expect(at("/en/%2e%2e/admin")).toMatchObject({ locale: "en", pathname: "/admin" });
    expect(at("/en/../th/x")).toMatchObject({ locale: "th", pathname: "/x" });
    expect(at("en/x")).toMatchObject({ locale: "en", pathname: "/x" });
    expect(at("/en\\..\\th/x")).toMatchObject({ locale: "th", pathname: "/x" });
  });

  it("reads a leading // in an explicit pathname as a path, as a request's URL is read", () => {
    for (const path of ["//foo/admin", "//evil.com/api/x", "//th/x", "//evil.com/../api/x"]) {
      expect(viaPathname(path)).toEqual(viaRequest(path));
    }
    expect(at("//evil.com/api/x")).toMatchObject({ ignored: false, pathname: "//evil.com/api/x" });
  });

  it("leaves an explicit pathname with no dot segment as written", () => {
    expect(at("/th/เกี่ยวกับ").pathname).toBe("/เกี่ยวกับ");
    expect(at("/th/a b").pathname).toBe("/a b");
    expect(at("/th/a?b#c").pathname).toBe("/a?b#c");
    expect(at("/th/a\\b").pathname).toBe("/a\\b");
    expect(at("/th/a..b/.x/x.").pathname).toBe("/a..b/.x/x.");
  });
});

describe("the presets with a percent-encoded path", () => {
  it("createLocaleMiddleware redirects, or runs in the encoded segment's locale", async () => {
    const redirecting = createLocaleMiddleware(config);
    expect(locationOf(await redirecting(request("http://x/%65n/%6fverview"), echo))).toEqual([
      308,
      "/en/overview",
    ]);
    const detecting = createLocaleMiddleware(base);
    expect(await (await detecting(request("http://x/%74h/x"), echo)).text()).toBe("th");
  });

  it("TanStack Start localeMiddleware throws the redirect to the plain spelling", async () => {
    const middleware = localeMiddleware(i18n, { redirect: true, ignoredPaths: ["/api"] });
    const thrown: unknown = await middleware.options
      .server({ request: request("http://x/%74h/x"), next: () => ({ response: new Response() }) })
      .catch((error: unknown) => error);
    expect(locationOf(thrown)).toEqual([308, "/th/x"]);
    const api = await middleware.options.server({
      request: request("http://x/%61pi/x"),
      next: () => ({ response: new Response("api") }),
    });
    expect(api.response.status).toBe(200);
  });

  it("Hono i18nMiddleware answers with the redirect", async () => {
    const raw = request("http://x/%65n/%6fverview");
    const context: HonoContextLike = {
      req: { raw, query: () => undefined },
      res: new Response("ok"),
      set: () => undefined,
    };
    const next = vi.fn<() => Promise<void>>(() => Promise.resolve());
    await i18nMiddleware(i18n, { redirect: true })(context, next);
    expect(next).not.toHaveBeenCalled();
    expect(locationOf(context.res)).toEqual([308, "/en/overview"]);
  });

  it("Next createProxy redirects to the plain spelling and keeps ignoredPaths decoded", () => {
    const routes = defineLocalizedRoutes({ ...base, prefixMode: "always" });
    const proxy = createProxy(i18n, { routes, ignoredPaths: ["/api"] });
    expect(locationOf(proxy(request("http://x/%74h/about")))).toEqual([308, "http://x/th/about"]);
    const api = proxy(request("http://x/%61pi/x"));
    expect(api.headers.get("x-middleware-next")).toBe("1");
    const never = defineLocalizedRoutes({ ...base, prefixMode: "never" });
    const switching = createProxy(i18n, { routes: never })(request("http://x/%74h/about"));
    expect(locationOf(switching)).toEqual([307, "http://x/about"]);
  });

  it("Next createProxy decodes the rest like the server presets, privately", () => {
    const routes = defineLocalizedRoutes({ ...base, prefixMode: "always" });
    const proxy = createProxy(i18n, { routes });
    const encoded = proxy(request("http://x/%74h/%61bout"));
    expect(locationOf(encoded)).toEqual([308, "http://x/th/about"]);
    expect(encoded.headers.get("Cache-Control")).toBe("private");
    // A plain locale segment keeps its rest as written, as the server presets do.
    const plain = proxy(request("http://x/th/%61bout"));
    expect(plain.headers.get("x-middleware-rewrite")).toBe("http://x/th/%61bout");
    const wrongCase = proxy(request("http://x/TH/%61bout"));
    expect(locationOf(wrongCase)).toEqual([308, "http://x/th/%61bout"]);
    expect(wrongCase.headers.get("Cache-Control")).toBeNull();
    const never = defineLocalizedRoutes({ ...base, prefixMode: "never" });
    const switching = createProxy(i18n, { routes: never })(request("http://x/%74h/%61bout"));
    expect(locationOf(switching)).toEqual([307, "http://x/about"]);
  });
});

describe("the route helpers with a percent-encoded locale prefix", () => {
  const routes = defineLocalizedRoutes({ ...base, prefixMode: "always" });

  it("read the encoded prefix as the locale, and keep %2F in one segment", () => {
    expect(routes.match("/%74h/x")).toMatchObject({
      locale: "th",
      localeSource: "prefix",
      pathname: "/x",
    });
    expect(routes.withoutLocale("/%65n/%6fverview")).toBe("/%6fverview");
    expect(routes.withLocale.unsafe("/%74h/x", "en")).toBe("/en/x");
    expect(routes.match("/en%2Fx")).toMatchObject({ localeSource: "none", pathname: "/en%2Fx" });
  });

  it("decode only unreserved escapes, so no other character lower-cases into a locale", () => {
    const uk = defineLocalizedRoutes({
      locales: ["en", "uk"],
      defaultLocale: "en",
      prefixMode: "always",
    });
    // U+212A KELVIN SIGN lower-cases to `k`: `/u%E2%84%AA` is no spelling of `/uk`.
    expect(uk.match("/u%E2%84%AA/x")).toMatchObject({ localeSource: "none" });
    expect(uk.match("/u%6B/x")).toMatchObject({ locale: "uk", localeSource: "prefix" });
    const proxy = createProxy(uk, { routes: uk, localeDetection: false });
    expect(locationOf(proxy(request("http://x/u%E2%84%AA/x")))).toEqual([
      308,
      "http://x/en/u%E2%84%AA/x",
    ]);
  });
});
