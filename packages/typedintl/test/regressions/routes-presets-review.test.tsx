import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as ClientNext from "../../src/providers/next/client.js";
import { createProxy } from "../../src/providers/next/proxy.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { defineLocalizedRoutes, getSeoMetadata } from "../../src/seo/index.js";
import { createLocaleMiddleware, runWithLocale } from "../../src/server/context.js";
import { i18nMiddleware, type HonoContextLike } from "../../src/server/hono/index.js";

const i18n = { locales: ["en", "th", "de"] as const, defaultLocale: "en" as const };
const THAI = "เกี่ยวกับ";
const THAI_ENCODED = encodeURIComponent(THAI);

const routes = defineLocalizedRoutes({
  ...i18n,
  prefixMode: "as-needed",
  pathnames: {
    "/": "/",
    "/about": { en: "/about", th: `/${THAI}`, de: "/über-uns" },
    "/products/[id]": { en: "/products/[id]", de: "/produkte/[id]" },
  },
});

const proxy = createProxy(i18n, { routes });

/** The parts of a proxy response the tests compare. */
const outcome = (path: string, headers: Record<string, string> = {}) => {
  const response = proxy(new Request(new URL(path, "https://site.test"), { headers }));
  return {
    status: response.status,
    location: response.headers.get("location"),
    rewrite: response.headers.get("x-middleware-rewrite"),
  };
};

describe("non-ASCII localized pathnames", () => {
  it("builds percent-encoded URLs, the form browsers send", () => {
    expect(routes.withLocale("/about", "th")).toBe(`/th/${THAI_ENCODED}`);
    expect(routes.withLocale("/about", "de")).toBe("/de/%C3%BCber-uns");
    expect(routes.withLocale.unsafe(`/th/${THAI}?q=1`, "de")).toBe("/de/%C3%BCber-uns?q=1");
    // Explicit params were already encoded; they are not encoded twice.
    expect(routes.withLocale("/products/[id]", "de", { id: "ä b" })).toBe(
      "/de/produkte/%C3%A4%20b",
    );
  });

  it("matches encoded and raw request paths alike", () => {
    for (const path of [
      `/th/${THAI_ENCODED}`,
      `/th/${THAI}`,
      `/th/${THAI_ENCODED.toLowerCase()}`,
    ]) {
      expect(routes.match(path)).toMatchObject({ locale: "th", routeKey: "/about" });
      expect(routes.withoutLocale(path)).toBe("/about");
    }
    expect(routes.match("/de/%C3%BCber-uns")).toMatchObject({ locale: "de", pathname: "/about" });
    expect(routes.withLocale.unsafe(`/th/${THAI_ENCODED}`, "de")).toBe("/de/%C3%BCber-uns");
    // A param keeps the form it had in the URL.
    expect(routes.match("/de/produkte/%C3%A4")).toMatchObject({
      routeKey: "/products/[id]",
      params: { id: "%C3%A4" },
    });
  });

  it("leaves a malformed escape as written", () => {
    expect(routes.match("/de/%E0%A4")).toMatchObject({ routeKey: "/%E0%A4", locale: "de" });
    expect(routes.withLocale.unsafe("/de/%E0%A4", "th")).toBe("/th/%E0%A4");
  });

  it("serves Thai and umlaut slugs through the proxy instead of rewriting to a missing route", () => {
    expect(outcome(`/th/${THAI}`)).toEqual({
      status: 200,
      location: null,
      rewrite: "https://site.test/th/about",
    });
    expect(outcome("/de/über-uns")).toEqual({
      status: 200,
      location: null,
      rewrite: "https://site.test/de/about",
    });
    // The internal slug redirects to the encoded public URL, which then rewrites (no loop).
    expect(outcome("/de/about").location).toBe("https://site.test/de/%C3%BCber-uns");
  });

  it("strips the locale from an encoded usePathname()", () => {
    const nav = ClientNext.createLocalizedNavigation(routes, {
      usePathname: () => `/th/${THAI_ENCODED}`,
    });
    let pathname = "";
    const Probe = () => {
      pathname = nav.usePathname();
      return null;
    };
    renderToString(createElement(Probe));
    expect(pathname).toBe("/about");
  });
});

describe("request paths that look like route templates", () => {
  it("are served by the proxy instead of throwing", () => {
    expect(outcome("/:x")).toEqual({
      status: 200,
      location: null,
      rewrite: "https://site.test/en/:x",
    });
    expect(outcome("/en/[x]").location).toBe("https://site.test/[x]");
    expect(outcome("/foo/:id/bar").rewrite).toBe("https://site.test/en/foo/:id/bar");
    expect(outcome("/products/[id]").rewrite).toBe("https://site.test/en/products/[id]");
    expect(outcome("/de/produkte/[id]").rewrite).toBe("https://site.test/de/products/[id]");
  });

  it("are taken literally by withLocale, getSeoMetadata and getPathname", () => {
    expect(routes.withLocale.unsafe("/foo/[[...x]]", "de")).toBe("/de/foo/[[...x]]");
    expect(routes.withLocale.unsafe("/foo/:id/bar", "de")).toBe("/de/foo/:id/bar");
    const seo = getSeoMetadata({
      origin: "https://site.test",
      locale: "en",
      pathname: "/en/[x]",
      routes,
    });
    expect(seo.canonical).toBe("https://site.test/[x]");
    const nav = ClientNext.createLocalizedNavigation(routes);
    expect(nav.getPathname({ href: "/[x]/:y", locale: "de" })).toBe("/de/[x]/:y");
  });

  it("still throw for a missing param the caller was meant to pass", () => {
    expect(() => routes.withLocale.unsafe("/products/[id]", "de", {})).toThrow(
      'Missing route param "id"',
    );
  });
});

describe("protocol-relative results", () => {
  it("never come out of match() or withoutLocale()", () => {
    expect(routes.match("/en//evil.com").pathname).toBe("/evil.com");
    expect(routes.withoutLocale("/en//evil.com")).toBe("/evil.com");
    expect(routes.withoutLocale("/de///evil.com?x")).toBe("/evil.com?x");
    // An empty segment never fills a param, so it cannot lead the canonical path: repeated
    // slashes collapse before matching.
    const swapped = defineLocalizedRoutes({
      ...i18n,
      prefixMode: "always",
      pathnames: { "/[b]/[a]": { en: "/[b]/[a]", de: "/x/[b]/[a]" } },
    });
    expect(swapped.match("/de/x//evil.com").pathname).toBe("/x/evil.com");
    expect(swapped.withoutLocale("/de/x//evil.com")).toBe("/x/evil.com");
  });
});

describe("next client useRouter()", () => {
  it("returns the same router between renders", () => {
    const base = { push: vi.fn<() => void>(), replace: vi.fn<() => void>() };
    const nav = ClientNext.createLocalizedNavigation(routes, { useRouter: () => base });
    const seen: unknown[] = [];
    const Probe = () => {
      const router = nav.useRouter();
      const [pass, setPass] = useState(0);
      seen.push(router);
      if (pass === 0) setPass(1);
      return null;
    };
    renderToString(createElement(Probe));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
  });
});

describe("next getMessages()", () => {
  const en = { home: { title: "Home" }, nav: { about: "About" } };
  const fr = { home: { title: "Accueil" }, nav: { about: "À propos" } };

  it("computes each (locale, namespaces) result once", async () => {
    const server = ServerNext.createNextIntl({
      defaultLocale: "en",
      locales: { en, fr: undefined },
      load: () => Promise.resolve(fr),
    });
    const first = await server.getMessages({ locale: "fr", namespaces: ["home", "nav"] });
    expect(await server.getMessages({ locale: "fr", namespaces: ["nav", "home"] })).toBe(first);
    expect(await runWithLocale("fr", () => server.getMessages())).toBe(
      await server.getMessages({ locale: "fr" }),
    );
    expect(await server.getMessages({ locale: "fr", namespaces: ["home"] })).toEqual({
      locale: "fr",
      catalog: { home: fr.home },
    });
  });
});

describe("next server instance IntlProvider", () => {
  it("throws like the module-level one instead of dropping messages", () => {
    const server = ServerNext.createNextIntl({ defaultLocale: "en", locales: { en: {}, de: {} } });
    const messages = { locale: "de" as const, catalog: {} };
    expect(() => renderToString(createElement(server.IntlProvider, { messages }))).toThrow(
      "IntlProvider is a client API",
    );
  });
});

const respond = () => new Response("ok");

describe("createLocaleMiddleware cookies and headers", () => {
  const config = { locales: ["en", "fr"] as const, defaultLocale: "en" as const };

  it("writes the cookie only when it changes, and never for a locale the path names", async () => {
    const middleware = createLocaleMiddleware({ ...config, setCookie: true });
    const negotiated = new Request("https://example.com/", {
      headers: { "accept-language": "fr" },
    });
    expect((await middleware(negotiated, respond)).headers.get("Set-Cookie")).toBe(
      "locale=fr; Path=/; SameSite=Lax",
    );
    const same = new Request("https://example.com/", { headers: { cookie: "locale=fr" } });
    expect((await middleware(same, respond)).headers.get("Set-Cookie")).toBeNull();
    const fromPath = await middleware(new Request("https://example.com/fr/page"), respond);
    expect(fromPath.headers.get("Set-Cookie")).toBeNull();
    expect(fromPath.headers.get("Vary")).toBeNull();
  });

  it("rejects an invalid headerName", () => {
    expect(() =>
      createLocaleMiddleware({ ...config, headerName: "X-Locale\r\nX-Evil: 1" }),
    ).toThrow(TypeError);
    expect(() => createLocaleMiddleware({ ...config, headerName: "bad name" })).toThrow(TypeError);
  });

  it("returns responses it cannot rebuild untouched", async () => {
    const middleware = createLocaleMiddleware({ ...config, headerName: "Content-Language" });
    const error = Response.error();
    expect(await middleware(new Request("https://example.com/"), () => error)).toBe(error);
    const upgrade = new Response(null);
    Object.defineProperty(upgrade, "status", { value: 101 });
    expect(await middleware(new Request("https://example.com/"), () => upgrade)).toBe(upgrade);
  });
});

/** Minimal stand-in for Hono's `Context`. */
function honoContext(url: string, headers: Record<string, string> = {}) {
  const raw = new Request(url, { headers });
  const context: HonoContextLike & { res: Response } = {
    req: { raw, query: (name) => new URL(url).searchParams.get(name) ?? undefined },
    res: new Response("ok"),
    set: () => {},
  };
  return context;
}

describe("hono i18nMiddleware cookies and headers", () => {
  const hono = {
    locales: ["en", "de"],
    defaultLocale: "en",
    forLocale: () => ({ t: () => "" }),
    preload: () => Promise.resolve({ t: () => "" }),
  };

  it("writes the ?lang cookie only when it changes", async () => {
    const same = honoContext("http://x/?lang=de", { cookie: "locale=de" });
    await i18nMiddleware(hono)(same, () => Promise.resolve());
    expect(same.res.headers.get("Set-Cookie")).toBeNull();
  });

  it("adds no Vary for a locale the path names", async () => {
    const fromPath = honoContext("http://x/de/page", { cookie: "locale=en" });
    await i18nMiddleware(hono, { path: true })(fromPath, () => Promise.resolve());
    expect(fromPath.res.headers.get("Vary")).toBeNull();
    expect(fromPath.res.headers.get("Set-Cookie")).toBeNull();
  });
});
