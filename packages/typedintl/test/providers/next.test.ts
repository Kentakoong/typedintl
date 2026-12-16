import { AsyncLocalStorage } from "node:async_hooks";
import { build } from "esbuild";
import { createElement } from "react";
import type * as ReactModule from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { runWithLocale } from "../../src/server/context.js";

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

/** The standalone server `Link` to `/about`, rendered in a `runWithLocale(locale)` scope. */
const renderLinkIn = (locale: string): string =>
  runWithLocale(locale, () =>
    renderToString(createElement(ServerNext.Link, { href: "/about" }, "About")),
  );

describe("@typedintl/core/providers/next", () => {
  describe("RSC / Client bundle isolation & conditional export parity", () => {
    it("keeps node:async_hooks out of the client bundle and client-only React APIs out of the server bundle", async () => {
      const cwd = process.cwd();
      const [clientRes, serverRes] = await Promise.all([
        build({
          entryPoints: [`${cwd}/packages/typedintl/src/providers/next/client.ts`],
          bundle: true,
          format: "esm",
          minify: true,
          write: false,
          external: ["react", "react-dom", "next", "next/*", "node:*"],
        }),
        build({
          entryPoints: [`${cwd}/packages/typedintl/src/providers/next/server.ts`],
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
      // The server entry reads the runWithLocale() AsyncLocalStorage scope (and nothing else
      // from typedintl/server, e.g. no `cookie`).
      expect(serverCode).not.toContain("cookie");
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

      // Outside any request scope there is no global fallback to mutate.
      expect(() => {
        setRequestLocale("fr");
      }).toThrow(
        "[typedintl] setRequestLocale() called outside a React Server Component request scope; wrap the handler with runWithLocale()",
      );

      await runWithLocale("fr", async () => {
        // Same locale as the scope is a no-op; a conflicting one throws.
        setRequestLocale("fr");
        expect(() => {
          setRequestLocale("en");
        }).toThrow('conflicts with the enclosing runWithLocale("fr") scope');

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
          createElement(
            "p",
            null,
            tFr("home.rich", { b: (c) => createElement("strong", null, c) }),
          ),
        );
        expect(richHtml).toBe("<p>Bienvenue <strong>chez vous</strong></p>");

        // Server Link renders localized href and strips internal props
        const linkHtml = renderToString(
          createElement(Link, { href: "/about", prefetch: true, replace: false }, "About"),
        );
        expect(linkHtml).toBe('<a href="/fr/a-propos">About</a>');
      });
    });

    it("rejects unsupported setRequestLocale locales before they reach the request scope", async () => {
      const { setRequestLocale, getLocale } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
      });
      for (const locale of ["/evil.example", "\\evil.example", "de"]) {
        expect(() => {
          // @ts-expect-error not a configured locale
          setRequestLocale(locale);
        }).toThrow(`[typedintl] setRequestLocale(): unsupported locale ${JSON.stringify(locale)}`);
      }
      await runWithLocale("fr", async () => {
        expect(() => {
          // @ts-expect-error not a configured locale
          setRequestLocale("/evil.example");
        }).toThrow(RangeError);
        expect(await getLocale()).toBe("fr");
      });
    });

    it("standalone Link adds no prefix for a request locale that is not a path segment", () => {
      expect(renderLinkIn("/evil.example")).toBe('<a href="/about">About</a>');
      expect(renderLinkIn("\\evil.example")).toBe('<a href="/about">About</a>');
      expect(renderLinkIn("..")).toBe('<a href="/about">About</a>');
      expect(renderLinkIn("fr")).toBe('<a href="/fr/about">About</a>');
      expect(renderLinkIn("pt-BR")).toBe('<a href="/pt-BR/about">About</a>');
    });

    it("rejects unconfigured getTranslations locales like the client", async () => {
      const { getTranslations } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
      });
      await expect(
        // @ts-expect-error "de" is not a configured locale
        getTranslations({ locale: "de" }),
      ).rejects.toThrow(
        '[typedintl] getTranslations(): unsupported locale "de". Expected one of: en, fr.',
      );
      await runWithLocale("fr", async () => {
        const t = await getTranslations({ locale: "en" });
        expect(t("home.title")).toBe("Home");
      });
    });

    it("isolates the request locale across interleaved runWithLocale() requests without React.cache", async () => {
      const { getLocale, getTranslations, Link } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
      });
      const routes = defineLocalizedRoutes(routesConfig);
      const simulateRequest = (locale: "en" | "fr", delayMs: number) =>
        runWithLocale(locale, async () => {
          await new Promise<void>((done) => {
            setTimeout(done, delayMs);
          });
          const active = await getLocale();
          const t = await getTranslations("nav");
          const boundHref = renderToString(createElement(Link, { href: "/about" }));
          const standaloneHref = renderToString(
            createElement(ServerNext.Link, { href: "/about", routes }),
          );
          return `${active}:${t("about")}:${boundHref}:${standaloneHref}`;
        });

      const results = await Promise.all([
        simulateRequest("fr", 8),
        simulateRequest("en", 1),
        simulateRequest("fr", 4),
      ]);
      expect(results).toEqual([
        'fr:À propos:<a href="/fr/about"></a>:<a href="/fr/a-propos"></a>',
        'en:About:<a href="/about"></a>:<a href="/about"></a>',
        'fr:À propos:<a href="/fr/about"></a>:<a href="/fr/a-propos"></a>',
      ]);
      // Nothing leaks once the requests finish.
      expect(await getLocale()).toBe("en");
    });

    it("resolves the locale from getRootParamLocale (next/root-params) before resolveLocale", async () => {
      const resolveLocale = vi.fn<() => string>(() => "en");
      const { getLocale } = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        getRootParamLocale: () => Promise.resolve("fr"),
        resolveLocale,
      });
      expect(await getLocale()).toBe("fr");
      expect(resolveLocale).not.toHaveBeenCalled();
      expect(await runWithLocale("en", () => getLocale())).toBe("en");

      const unsupported = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        getRootParamLocale: () => "de",
        resolveLocale,
      });
      expect(await unsupported.getLocale()).toBe("en");
      expect(resolveLocale).toHaveBeenCalledTimes(1);
    });

    it("renders unsafe-scheme hrefs without navigating and passes hash/query hrefs through", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { Link } = ServerNext.createNextIntl({ defaultLocale: "en", locales: { en, fr } });
      const html = renderToString(
        createElement(
          "div",
          null,
          createElement(Link, { href: "javascript:alert(1)" }, "a"),
          createElement(ServerNext.Link, { href: " java\tscript:alert(1)" }, "b"),
          createElement(Link, { href: "DATA:text/html,x" }, "c"),
          createElement(Link, { href: "mailto:hi@example.com" }, "d"),
          createElement(Link, { href: "#top" }, "e"),
          createElement(ServerNext.Link, { href: "?page=2", locale: "fr" }, "f"),
        ),
      );
      expect(html).toBe(
        '<div><a>a</a><a>b</a><a>c</a><a href="mailto:hi@example.com">d</a><a href="#top">e</a><a href="?page=2">f</a></div>',
      );
      expect(warn).toHaveBeenCalledTimes(3);
      expect(warn.mock.calls[0]?.[0]).toContain("[typedintl] Refusing to navigate");
      warn.mockRestore();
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

      expect(() => useTranslations()).toThrow("is a client API");
      expect(() => useLocale()).toThrow("is a client API");
      expect(() => usePathname()).toThrow("is a client API");
      expect(() => useRouter()).toThrow("is a client API");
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

      const MockedServerNext = await import("../../src/providers/next/server.js");
      const load = vi.fn<(locale: "en" | "fr") => Promise<typeof en | typeof fr>>((locale) =>
        Promise.resolve(pickCatalog(locale)),
      );
      const { setRequestLocale, getTranslations, getLocale, Link } =
        MockedServerNext.createNextIntl({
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
            const linkHtml = renderToString(createElement(Link, { href: "/" }));
            return `${active}:${t1("title")}:${t2("about")}:${linkHtml}`;
          }),
        ),
      );

      expect(results).toEqual([
        'en:Home:About:<a href="/"></a>',
        'fr:Accueil:À propos:<a href="/fr"></a>',
        'en:Home:About:<a href="/"></a>',
        'fr:Accueil:À propos:<a href="/fr"></a>',
      ]);
      // Catalogs are loaded once per locale and shared across requests (fr pulls in its lazy
      // fallback en, which is already cached); only the locale pin is per request.
      expect(load).toHaveBeenCalledTimes(2);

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
      // Switching to the default locale keeps its prefix, so the proxy can store the choice.
      expect(html).toContain('<a href="/en/about">EnAbout</a>');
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

    it("rejects getTranslations for unconfigured locales instead of caching them", async () => {
      const nextIntl = ClientNext.createNextIntl({ defaultLocale: "en", locales: { en, fr } });
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Simulates an unvalidated request locale
      const untrusted = "zz-attacker" as "fr";
      await expect(nextIntl.getTranslations({ locale: untrusted })).rejects.toThrow(
        '[typedintl] getTranslations(): unsupported locale "zz-attacker"',
      );
    });

    it("ignores unsafe-scheme hrefs in Link and the router, and passes hash/query hrefs through", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const push = vi.fn<(...args: unknown[]) => void>();
      const nav = ClientNext.createLocalizedNavigation(defineLocalizedRoutes(routesConfig), {
        Link: CustomLink,
        useRouter: () => ({ push, replace: push }),
      });
      let router: ReturnType<typeof nav.useRouter> | undefined;
      function Probe() {
        router = nav.useRouter();
        return createElement(
          "div",
          null,
          createElement(nav.Link, { href: "javascript:alert(1)" }, "a"),
          createElement(ClientNext.Link, { href: "vbscript:x" }, "b"),
          createElement(ClientNext.Link, { href: "#top", locale: "fr" }, "c"),
          createElement(ClientNext.Link, { href: "?page=2", locale: "fr" }, "d"),
        );
      }
      const html = renderToString(createElement(Probe));
      expect(html).toBe('<div><a>a</a><a>b</a><a href="#top">c</a><a href="?page=2">d</a></div>');
      router?.push("javascript:alert(1)");
      router?.replace("data:text/html,x");
      expect(push).not.toHaveBeenCalled();
      router?.push("#section");
      expect(push).toHaveBeenCalledWith("#section", {});
      expect(warn).toHaveBeenCalledTimes(4);
      warn.mockRestore();
    });

    it("reports a failed client setRequestLocale via console.error, never an unhandled rejection", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const unhandled = vi.fn<(reason: unknown) => void>();
      process.on("unhandledRejection", unhandled);
      const nextIntl = ClientNext.createNextIntl({ defaultLocale: "en", locales: { en, fr } });
      vi.stubGlobal("window", {}); // the browser: setRequestLocale is a no-op during SSR
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Unknown locale makes core setLocale() reject
      nextIntl.setRequestLocale("de" as "fr");
      vi.unstubAllGlobals();
      await new Promise<void>((done) => {
        setTimeout(done, 0);
      });
      expect(error.mock.calls[0]?.[0]).toBe("[typedintl] Failed to switch locale:");
      expect(unhandled).not.toHaveBeenCalled();
      process.off("unhandledRejection", unhandled);
      error.mockRestore();
    });
  });
  describe("lazy locales, messages and request isolation", () => {
    const locales = { en, fr: unloadedFr() };

    it("loads each lazy catalog once per process, keeps instances per request, and retries failures", async () => {
      let fail = true;
      const load = vi.fn<(locale: "en" | "fr") => Promise<typeof en | typeof fr>>((locale) => {
        if (fail) {
          fail = false;
          return Promise.reject(new Error("offline"));
        }
        return Promise.resolve(pickCatalog(locale));
      });
      const { getTranslations } = ServerNext.createNextIntl({ defaultLocale: "en", locales, load });
      await expect(getTranslations({ locale: "fr" })).rejects.toThrow("offline");
      const results = await Promise.all(
        (["fr", "en", "fr", "fr"] as const).map((locale) =>
          runWithLocale(locale, async () => (await getTranslations("home"))("title")),
        ),
      );
      expect(results).toEqual(["Accueil", "Home", "Accueil", "Accueil"]);
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("hands client components a lazy locale through getMessages() without sharing state", async () => {
      const load = vi.fn<(locale: "en" | "fr") => Promise<typeof en | typeof fr>>((locale) =>
        Promise.resolve(pickCatalog(locale)),
      );
      const server = ServerNext.createNextIntl({ defaultLocale: "en", locales, load });
      const client = ClientNext.createNextIntl({ defaultLocale: "en", locales, load });

      const messages = await runWithLocale("fr", () =>
        server.getMessages({ namespaces: ["home"] }),
      );
      expect(messages).toEqual({ locale: "fr", catalog: { home: fr.home } });
      expect(await server.getMessages({ locale: "fr", namespaces: ["nav", "home"] })).toEqual({
        locale: "fr",
        catalog: fr,
      });
      // The client bundles the default locale already: nothing to send.
      expect(await server.getMessages({ locale: "en" })).toEqual({ locale: "en", catalog: {} });
      await expect(
        // @ts-expect-error "de" is not a configured locale
        server.getMessages({ locale: "de" }),
      ).rejects.toThrow('unsupported locale "de"');
      load.mockClear();

      // Two server renders at once, in two locales, from one client module.
      const Title = () => createElement("h1", null, client.useTranslations("home")("title"));
      const [frHtml, enHtml] = await Promise.all([
        Promise.resolve().then(() =>
          renderToString(createElement(client.IntlProvider, { messages }, createElement(Title))),
        ),
        Promise.resolve().then(() =>
          renderToString(
            createElement(client.IntlProvider, { locale: "en" }, createElement(Title)),
          ),
        ),
      ]);
      expect(frHtml).toBe("<h1>Accueil</h1>");
      expect(enHtml).toBe("<h1>Home</h1>");
      expect(load).not.toHaveBeenCalled();
      expect(await client.getLocale()).toBe("en");
      await expect(client.getMessages()).rejects.toThrow("getMessages is a server API");
    });

    it("warns once in development when a lazy locale renders on the server without messages", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const client = ClientNext.createNextIntl({
        defaultLocale: "en",
        locales,
        load: (locale: "en" | "fr") => Promise.resolve(pickCatalog(locale)),
      });
      const Title = () => createElement("h1", null, client.useTranslations("home")("title"));
      const render = () =>
        renderToString(createElement(client.IntlProvider, { locale: "fr" }, createElement(Title)));
      expect(render()).toBe("<h1>Home</h1>");
      render();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain(
        '<IntlProvider locale="fr"> rendered on the server',
      );
      warn.mockRestore();
    });

    it("never lets a client setRequestLocale() during server rendering leak into other requests", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const routes = defineLocalizedRoutes(routesConfig);
      const client = ClientNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        routes,
      });
      // Request A (a Client Component rendered on the server) pins "fr" the wrong way...
      client.setRequestLocale("fr");
      // ...request B, rendered after it in the same process, must still be English.
      const html = renderToString(createElement(client.Link, { href: "/about" }));
      expect(html).toBe('<a href="/about"></a>');
      expect(warn.mock.calls[0]?.[0]).toContain("is a no-op on the server");
      warn.mockRestore();
    });

    it("uses navigation.getLocale when given, on the server and the client", () => {
      const navigation = { getLocale: () => "fr" as const };
      const server = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        navigation,
      });
      const client = ClientNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        navigation,
      });
      const serverHtml = runWithLocale("en", () =>
        renderToString(createElement(server.Link, { href: "/about" })),
      );
      expect(serverHtml).toBe('<a href="/fr/about"></a>');
      expect(renderToString(createElement(client.Link, { href: "/about" }))).toBe(
        '<a href="/fr/about"></a>',
      );
    });

    it("keeps the prefix on links and router calls that switch to the default locale (as-needed)", () => {
      const push = vi.fn<(...args: unknown[]) => void>();
      const client = ClientNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        pathnames: routesConfig.pathnames,
        navigation: { useRouter: () => ({ push, replace: push }), usePathname: () => "/fr" },
      });
      const server = ServerNext.createNextIntl({
        defaultLocale: "en",
        locales: { en, fr },
        pathnames: routesConfig.pathnames,
      });
      let router: ReturnType<typeof client.useRouter> | undefined;
      function Switcher() {
        router = client.useRouter();
        return createElement(
          "nav",
          null,
          createElement(client.Link, { href: "/about", locale: "en" }),
          createElement(client.Link, { href: "/", locale: "en" }),
          createElement(client.Link, { href: "/about", locale: "fr" }),
        );
      }
      const html = renderToString(
        createElement(client.IntlProvider, { locale: "fr" }, createElement(Switcher)),
      );
      expect(html).toBe(
        '<nav><a href="/en/about"></a><a href="/en"></a><a href="/fr/a-propos"></a></nav>',
      );
      router?.push("/about?x=1", { locale: "en" });
      expect(push).toHaveBeenCalledWith("/en/about?x=1", {});
      // Server Link: same rule against the request locale.
      const serverHtml = runWithLocale("fr", () =>
        renderToString(createElement(server.Link, { href: "/about", locale: "en" })),
      );
      expect(serverHtml).toBe('<a href="/en/about"></a>');
      expect(
        runWithLocale("en", () =>
          renderToString(createElement(server.Link, { href: "/about", locale: "en" })),
        ),
      ).toBe('<a href="/about"></a>');
    });
  });
});
