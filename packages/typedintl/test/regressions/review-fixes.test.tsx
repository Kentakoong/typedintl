import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { IntlProvider, useLocale, useTranslations } from "../../src/providers/react/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { runWithLocale } from "../../src/server/context.js";

const en = { greeting: "Hello", onlyEn: "English only" } as const;
const fr = { greeting: "Bonjour" } as const;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fr deliberately lacks `onlyEn` to exercise fallback
const locales = { en, fr: fr as unknown as typeof en };

function Greeting(): ReactNode {
  const t = useTranslations<typeof en>();
  const [locale] = useLocale();
  return createElement("p", null, `${locale}:${t("greeting")}:${t("onlyEn")}`);
}

describe("controlled <IntlProvider locale> (SSR and hydration)", () => {
  it("renders the controlled locale on the first (server) render, falling back to the default", () => {
    const intl = createIntl({ defaultLocale: "en", locales });
    const html = renderToString(
      createElement(IntlProvider, { intl, locale: "fr" }, createElement(Greeting)),
    );
    expect(html).toBe("<p>fr:Bonjour:English only</p>");
    // Rendering never mutates the shared instance (no effects run on the server).
    expect(intl.getLocale()).toBe("en");
  });
  it("applies to the Next.js client provider too", () => {
    const next = ClientNext.createNextIntl({ defaultLocale: "en", locales });
    const html = renderToString(
      createElement(next.IntlProvider, { locale: "fr" }, createElement(Greeting)),
    );
    expect(html).toBe("<p>fr:Bonjour:English only</p>");
  });
});

describe("locale-pinned instances keep the default-locale fallback", () => {
  it("createIntl({ locale }) starts there and still falls back to defaultLocale", () => {
    const intl = createIntl({ defaultLocale: "en", locale: "fr", locales });
    expect(intl.getLocale()).toBe("fr");
    expect(intl.t("greeting")).toBe("Bonjour");
    expect(intl.t("onlyEn")).toBe("English only");
    // Unknown initial locales are ignored.
    const unknownLocale: string = "xx";
    // @ts-expect-error unknown locales are rejected by the types too
    expect(createIntl({ defaultLocale: "en", locale: unknownLocale, locales }).getLocale()).toBe(
      "en",
    );
  });

  it("server and client getTranslations({ locale }) fall back to en", async () => {
    const server = ServerNext.createNextIntl({ defaultLocale: "en", locales });
    const client = ClientNext.createNextIntl({ defaultLocale: "en", locales });
    const tServer = await server.getTranslations({ locale: "fr" });
    const tClient = await client.getTranslations({ locale: "fr" });
    expect(tServer("greeting")).toBe("Bonjour");
    expect(tServer("onlyEn")).toBe("English only");
    expect(tClient("onlyEn")).toBe("English only");
    await runWithLocale("fr", async () => {
      const t = await server.getTranslations();
      expect(t("onlyEn")).toBe("English only");
    });
  });
});

describe("Next.js entries", () => {
  it("getPathname refuses unsafe schemes in any case on both entries", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "fr"] as const,
      defaultLocale: "en",
      prefixMode: "as-needed",
    });
    for (const nav of [
      ClientNext.createLocalizedNavigation(routes),
      ServerNext.createLocalizedNavigation(routes),
    ]) {
      expect(() => nav.getPathname({ href: "javascript:alert(1)", locale: "fr" })).toThrow(
        "[typedintl] getPathname()",
      );
      expect(() => nav.getPathname({ href: "JaVaScRiPt:alert(1)", locale: "fr" })).toThrow(
        "only http(s), mailto, and tel",
      );
      expect(() => nav.getPathname({ href: "data:text/html,x", locale: "fr" })).toThrow(
        "only http(s), mailto, and tel",
      );
      expect(nav.getPathname({ href: "https://example.com", locale: "fr" })).toBe(
        "https://example.com",
      );
      expect(nav.getPathname({ href: "/about", locale: "fr" })).toBe("/fr/about");
    }
  });

  it("both entries export the same names, with client-only stubs on the server", () => {
    expect(Object.keys(ServerNext).toSorted()).toEqual(Object.keys(ClientNext).toSorted());
    expect(() => ServerNext.useTranslations()).toThrow(
      '[typedintl] useTranslations is a client API; use it in a "use client" component',
    );
    expect(() => ServerNext.IntlContext.Provider).toThrow("IntlContext is a client API");
    expect(ServerNext.createNextClientIntl).toBe(ServerNext.createNextIntl);
    expect(ClientNext.createNextServerIntl).toBe(ClientNext.createNextIntl);
  });
});

describe("seo route params", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "de"] as const,
    defaultLocale: "en",
    prefixMode: "always",
    pathnames: {
      "/docs/[slug]": { en: "/docs/[slug]", de: "/doku/[slug]" },
      "/files/[...path]": "/files/[...path]",
      "/x/[constructor]": "/x/[constructor]",
    },
  });

  it("rejects . and .. segments in explicit params", () => {
    expect(() => routes.withLocale.unsafe("/docs/[slug]", "de", { slug: ".." })).toThrow(
      '[typedintl] Route param "slug"',
    );
    expect(() =>
      routes.withLocale.unsafe("/files/[...path]", "de", { path: "a/../../admin" }),
    ).toThrow("[typedintl]");
    expect(routes.withLocale.unsafe("/docs/[slug]", "de", { slug: "a.b" })).toBe("/de/doku/a.b");
  });

  it("reads params as own properties only", () => {
    expect(() => routes.withLocale.unsafe("/x/[constructor]", "de", {})).toThrow(
      'Missing route param "constructor"',
    );
    expect(routes.withLocale.unsafe("/x/[constructor]", "de", { constructor: "c" })).toBe(
      "/de/x/c",
    );
  });
});

describe("core prototype safety", () => {
  it("has() and loadNamespace() ignore prototype locale keys", async () => {
    const load = vi.fn<() => Promise<Record<string, unknown>>>(() =>
      Promise.resolve({ polluted: "yes" }),
    );
    // Widened locale type: these calls pass locale strings the catalog does not declare.
    const catalogs: Record<string, object | undefined> = { en: { hello: "Hi" } };
    const intl = createIntl({ defaultLocale: "en", locales: catalogs, load });
    // `Object` (the inherited `constructor`) has an own `name`; it must not count as a catalog.
    expect(intl.has("name", "constructor")).toBe(false);
    expect(intl.has("length", "constructor")).toBe(false);
    expect(intl.has("hello", "constructor")).toBe(true); // via the en fallback
    // Not a declared locale: rejected before the loader runs.
    await expect(intl.loadNamespace("ns", "__proto__")).rejects.toThrow("Unknown locale");
    expect(load).not.toHaveBeenCalled();
    const probe: Record<string, unknown> = {};
    expect(probe["ns"]).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
});
