import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import { build } from "esbuild";
import { createElement } from "react";
import type * as ReactModule from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../src/core/index.js";
import * as ClientNext from "../src/providers/next/client.js";
import * as ServerNext from "../src/providers/next/server.js";
import { defineLocalizedRoutes } from "../src/seo/index.js";

function firstOutputText(res: {
  readonly outputFiles?: readonly { readonly text: string }[];
}): string {
  return res.outputFiles?.[0]?.text ?? "";
}

function unloadedEn(): typeof en {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberate unloaded slot to exercise lazy load()
  return undefined as unknown as typeof en;
}

function unloadedFr(): typeof fr {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberate unloaded slot to exercise lazy load()
  return undefined as unknown as typeof fr;
}

function wrapRequestCache<T extends (...args: unknown[]) => unknown>(
  requestScope: AsyncLocalStorage<Map<unknown, unknown>>,
  fn: T,
): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Matches React.cache generic wrapper signature in test mock
  return ((...args: unknown[]) => {
    const store = requestScope.getStore();
    if (!store) return fn(...args);
    if (!store.has(fn)) store.set(fn, fn(...args));
    return store.get(fn);
  }) as T;
}

const en = {
  home: { title: "Home", rich: "Welcome <b>home</b>" },
  nav: { about: "About" },
} as const;

const fr = {
  home: { title: "Accueil", rich: "Bienvenue <b>chez vous</b>" },
  nav: { about: "À propos" },
} as const;

const routesConfig = {
  locales: ["en", "fr"] as const,
  defaultLocale: "en" as const,
  prefixMode: "as-needed" as const,
  pathnames: {
    "/": "/",
    "/about": { en: "/about", fr: "/a-propos" },
    "/users/[id]": { en: "/users/[id]", fr: "/utilisateurs/[id]" },
  },
};

const CustomLink = (props: Record<string, unknown>) =>
  createElement("a", {
    href: typeof props["href"] === "string" ? props["href"] : "",
    "data-prefetch": String(props["prefetch"]),
  });

function pickCatalog(locale: "en" | "fr"): typeof en | typeof fr {
  return locale === "fr" ? fr : en;
}

describe("typedintl/providers/next", () => {
  describe("RSC / Client bundle isolation & conditional export parity", () => {
    it("bundles client.ts and server.ts with zero node:async_hooks leakage", async () => {
      const cwd = process.cwd();
      const [clientRes, serverRes] = await Promise.all([
        build({
          entryPoints: [resolve(cwd, "packages/typedintl/src/providers/next/client.ts")],
          bundle: true,
          format: "esm",
          minify: true,
          write: false,
          external: ["react", "react-dom", "next", "next/*", "node:*"],
        }),
        build({
          entryPoints: [resolve(cwd, "packages/typedintl/src/providers/next/server.ts")],
          bundle: true,
          format: "esm",
          minify: true,
          write: false,
          external: ["react", "react-dom", "next", "next/*", "node:*"],
        }),
      ]);

      const clientCode = firstOutputText(clientRes);
      const serverCode = firstOutputText(serverRes);

      expect(clientCode).not.toContain("async_hooks");
      expect(clientCode).not.toContain("AsyncLocalStorage");
      expect(serverCode).not.toContain("async_hooks");
      expect(serverCode).not.toContain("AsyncLocalStorage");
      expect(serverCode).not.toContain("useSyncExternalStore");
      expect(serverCode).not.toContain("createContext");
    });

    it("provides compatible createNextIntl and navigation APIs across server.ts and client.ts", () => {
      const serverInst: ReturnType<typeof ClientNext.createNextIntl<typeof locales, "en">> =
        ServerNext.createNextIntl({
          defaultLocale: "en",
          locales: { en, fr },
        });
      const clientInst: ReturnType<typeof ServerNext.createNextIntl<typeof locales, "en">> =
        ClientNext.createNextIntl({
          defaultLocale: "en",
          locales: { en, fr },
        });

      const locales = { en, fr };
      expect(typeof serverInst.getTranslations).toBe("function");
      expect(typeof clientInst.getTranslations).toBe("function");
      expect(typeof serverInst.Link).toBe("function");
      expect(typeof clientInst.Link).toBe("function");
      expect(serverInst.routes.withLocale("/about", "fr")).toBe("/fr/about");
      expect(clientInst.routes.withLocale("/about", "fr")).toBe("/fr/about");
    });
  });

  describe("server.ts (react-server entrypoint)", () => {
    it("resolves getTranslations with setRequestLocale, namespace scoping, and explicit locale ('use cache')", async () => {
      const { setRequestLocale, getTranslations, getLocale, Link } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        prefixMode: routesConfig.prefixMode,
        pathnames: routesConfig.pathnames,
      });

      expect(await getLocale()).toBe("en");
      const tEn = await getTranslations();
      expect(tEn("home.title")).toBe("Home");

      setRequestLocale("fr");
      expect(await getLocale()).toBe("fr");
      const tFr = await getTranslations();
      const tNavFr = await getTranslations("nav");
      expect(tFr("home.title")).toBe("Accueil");
      expect(tNavFr("about")).toBe("À propos");

      // Explicit locale override (for 'use cache' / generateMetadata) does not overwrite request locale
      const tExplicitEn = await getTranslations({ locale: "en", namespace: "nav" });
      expect(tExplicitEn("about")).toBe("About");
      expect(await getLocale()).toBe("fr");

      // Rich-text rendering in RSC returns Fragment with zero dangerouslySetInnerHTML
      const richHtml = renderToString(
        createElement("p", null, tFr("home.rich", { b: (c) => createElement("strong", null, c) })),
      );
      expect(richHtml).toBe("<p>Bienvenue <strong>chez vous</strong></p>");

      // Server Link renders localized href and strips internal props
      const linkHtml = renderToString(
        createElement(Link, { href: "/about", prefetch: true, replace: false }, "About"),
      );
      expect(linkHtml).toBe('<a href="/fr/a-propos">About</a>');
    });

    it("supports async resolveLocale (next/root-params style) and lazy catalog loading", async () => {
      const load = vi.fn<(locale: "en" | "fr") => Promise<typeof en | typeof fr>>((locale) =>
        Promise.resolve(pickCatalog(locale)),
      );
      const { getTranslations, getLocale } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr: unloadedFr() },
        load,
        resolveLocale: () => Promise.resolve("fr"),
      });

      expect(await getLocale()).toBe("fr");
      const t1 = await getTranslations("home");
      const t2 = await getTranslations("nav");
      expect(t1("title")).toBe("Accueil");
      expect(t2("about")).toBe("À propos");
      // Loaded once and memoized within the request box
      expect(load).toHaveBeenCalledTimes(1);
    });

    it("throws clear errors when client-only hooks are called in RSC", () => {
      const { useTranslations, useLocale, usePathname, useRouter } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
      });

      expect(() => useTranslations()).toThrow("client-only");
      expect(() => useLocale()).toThrow("client-only");
      expect(() => usePathname()).toThrow("client-only");
      expect(() => useRouter()).toThrow("client-only");
    });

    it("isolates per-request state across concurrent requests when React.cache is active", async () => {
      const requestScope = new AsyncLocalStorage<Map<unknown, unknown>>();
      vi.resetModules();
      vi.doMock("react", async () => {
        const actual = await vi.importActual<typeof ReactModule>("react");
        return {
          ...actual,
          cache: <T extends (...args: unknown[]) => unknown>(fn: T): T =>
            wrapRequestCache(requestScope, fn),
        };
      });

      const MockedServerNext = await import("../src/providers/next/server.js");
      const load = vi.fn<(locale: "en" | "fr") => Promise<typeof en | typeof fr>>((locale) =>
        Promise.resolve(pickCatalog(locale)),
      );
      const { setRequestLocale, getTranslations, getLocale } = MockedServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en: unloadedEn(), fr: unloadedFr() },
        load,
      });

      const results = await Promise.all(
        (["en", "fr", "en", "fr"] as const).map((loc, idx) =>
          requestScope.run(new Map(), async () => {
            setRequestLocale(loc);
            await new Promise<void>((r) => {
              setTimeout(r, (4 - idx) * 2);
            });
            const active = await getLocale();
            const t1 = await getTranslations("home");
            const t2 = await getTranslations("nav");
            return `${active}:${t1("title")}:${t2("about")}`;
          }),
        ),
      );

      expect(results).toEqual([
        "en:Home:About",
        "fr:Accueil:À propos",
        "en:Home:About",
        "fr:Accueil:À propos",
      ]);
      // Only 1 load per request (4 requests total, not 8 despite 2 getTranslations calls per request)
      expect(load).toHaveBeenCalledTimes(4);

      vi.doUnmock("react");
      vi.resetModules();
    });
  });

  describe("client.ts (default entrypoint) & createLocalizedNavigation", () => {
    it("renders localized Link with active IntlProvider locale, dynamic params, external URLs, and custom Next Link", () => {
      const routes = defineLocalizedRoutes(routesConfig);
      const nav = ClientNext.createLocalizedNavigation(routes);
      const intl = createIntl({ defaultLocale: "fr", locales: { en, fr } });

      const html = renderToString(
        createElement(
          ClientNext.IntlProvider,
          { intl },
          createElement(nav.Link, { href: "/about" }, "About"),
          createElement(
            nav.Link,
            { href: "/users/[id]", params: { id: "42" }, locale: "fr" },
            "User",
          ),
          createElement(nav.Link, { href: "/about", locale: "en" }, "EnAbout"),
          createElement(nav.Link, { href: "https://example.com", locale: "fr" }, "Ext"),
        ),
      );

      expect(html).toContain('<a href="/fr/a-propos">About</a>');
      expect(html).toContain('<a href="/fr/utilisateurs/42">User</a>');
      expect(html).toContain('<a href="/about">EnAbout</a>');
      expect(html).toContain('<a href="https://example.com">Ext</a>');
    });

    it("delegates to custom Next Link / usePathname / useRouter and switches locale on router navigation", async () => {
      const push = vi.fn<(...args: unknown[]) => void>();
      const replace = vi.fn<(...args: unknown[]) => void>();
      const prefetch = vi.fn<(...args: unknown[]) => void>();
      const back = vi.fn<() => void>();
      const forward = vi.fn<() => void>();
      const refresh = vi.fn<() => void>();

      const nextIntl = ClientNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        prefixMode: "as-needed",
        pathnames: routesConfig.pathnames,
        navigation: {
          Link: CustomLink,
          usePathname: () => "/fr/a-propos",
          useRouter: () => ({ push, replace, prefetch, back, forward, refresh }),
        },
      });

      let pathnameResult = "";
      let routerApi: ReturnType<typeof nextIntl.useRouter> | undefined;

      function NavProbe() {
        pathnameResult = nextIntl.usePathname();
        routerApi = nextIntl.useRouter();
        const [locale] = nextIntl.useLocale();
        return createElement(
          "div",
          null,
          locale,
          createElement(nextIntl.Link, { href: "/about", locale: "fr", prefetch: false }),
        );
      }

      const html = renderToString(
        createElement(nextIntl.IntlProvider, null, createElement(NavProbe)),
      );
      expect(pathnameResult).toBe("/about");
      expect(html).toContain('<a href="/fr/a-propos" data-prefetch="false"></a>');

      routerApi?.push("/users/[id]", { locale: "fr", params: { id: "7" }, scroll: false });
      expect(push).toHaveBeenCalledWith("/fr/utilisateurs/7", { scroll: false });
      expect(await nextIntl.getLocale()).toBe("fr");

      routerApi?.replace("/about", { locale: "en" });
      expect(replace).toHaveBeenCalledWith("/about", {});

      routerApi?.prefetch("/about", { locale: "fr" });
      expect(prefetch).toHaveBeenCalledWith("/fr/a-propos", {});

      routerApi?.back();
      routerApi?.forward();
      routerApi?.refresh();
      expect(back).toHaveBeenCalledTimes(1);
      expect(forward).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalledTimes(1);

      expect(nextIntl.getPathname({ href: "/users/[id]", locale: "fr", params: { id: "9" } })).toBe(
        "/fr/utilisateurs/9",
      );
    });

    it("supports standalone Link and client getTranslations without leaking locale side effects", async () => {
      const nextIntl = ClientNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
      });

      const tFr = await nextIntl.getTranslations({ locale: "fr", namespace: "home" });
      expect(tFr("title")).toBe("Accueil");
      expect(await nextIntl.getLocale()).toBe("en");

      const standaloneHtml = renderToString(
        createElement(ClientNext.Link, { href: "/pricing", locale: "fr" }, "Pricing"),
      );
      expect(standaloneHtml).toBe('<a href="/fr/pricing">Pricing</a>');
    });
  });
});
