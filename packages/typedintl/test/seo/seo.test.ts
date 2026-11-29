import { describe, expect, it } from "vitest";
import {
  defineLocalizedRoutes,
  getLocaleInfo,
  getSeoMetadata,
  getSitemapEntries,
} from "../../src/seo/index.js";

function restoreGetTextInfo(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(Intl.Locale.prototype, "getTextInfo", descriptor);
  }
}

describe("typedintl/seo", () => {
  describe("defineLocalizedRoutes", () => {
    it("handles prefixMode: 'as-needed' with localized pathnames and dynamic params", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "fr", "ja"] as const,
        defaultLocale: "en",
        prefixMode: "as-needed",
        pathnames: {
          "/": "/",
          "/about": {
            en: "/about",
            fr: "/a-propos",
            ja: "/about",
          },
          "/blog/[slug]": {
            en: "/blog/[slug]",
            fr: "/articles/[slug]",
            ja: "/blog/[slug]",
          },
          "/docs/[...rest]": {
            en: "/docs/[...rest]",
            fr: "/documentation/[...rest]",
          },
        },
      });

      expect(routes.withLocale("/", "en")).toBe("/");
      expect(routes.withLocale("/", "fr")).toBe("/fr");
      expect(routes.withLocale("/about", "en")).toBe("/about");
      expect(routes.withLocale("/about", "fr")).toBe("/fr/a-propos");
      expect(routes.withLocale.unsafe("/about?ref=nav#team", "fr")).toBe(
        "/fr/a-propos?ref=nav#team",
      );

      // Idempotent switching from an already localized path
      expect(routes.withLocale.unsafe("/fr/a-propos", "en")).toBe("/about");
      expect(routes.build("/blog/[slug]", "fr", { slug: "hello-v1" })).toBe(
        "/fr/articles/hello-v1",
      );
      expect(routes.withLocale.unsafe("/blog/hello-v1", "fr")).toBe("/fr/articles/hello-v1");
      expect(routes.withLocale.unsafe("/docs/guides/getting-started", "fr")).toBe(
        "/fr/documentation/guides/getting-started",
      );

      expect(routes.withoutLocale("/fr")).toBe("/");
      expect(routes.withoutLocale("/fr/a-propos?a=1")).toBe("/about?a=1");
      expect(routes.withoutLocale("/fr/articles/hello-v1")).toBe("/blog/hello-v1");
      expect(routes.withoutLocale("/about")).toBe("/about");

      expect(routes.match("/fr/a-propos")).toEqual({
        locale: "fr",
        pathname: "/about",
        routeKey: "/about",
        params: {},
      });
      expect(routes.match("/fr/articles/hello-v1")).toEqual({
        locale: "fr",
        pathname: "/blog/hello-v1",
        routeKey: "/blog/[slug]",
        params: { slug: "hello-v1" },
      });
      expect(routes.match("/about")).toEqual({
        locale: "en",
        pathname: "/about",
        routeKey: "/about",
        params: {},
      });
    });

    it("handles prefixMode: 'always'", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "always",
        pathnames: {
          "/": "/",
          "/pricing": { en: "/pricing", fr: "/tarifs" },
        },
      });

      expect(routes.withLocale("/", "en")).toBe("/en");
      expect(routes.withLocale("/pricing", "en")).toBe("/en/pricing");
      expect(routes.withLocale("/pricing", "fr")).toBe("/fr/tarifs");
      expect(routes.withoutLocale("/fr/tarifs")).toBe("/pricing");
      expect(routes.match("/en/pricing")).toEqual({
        locale: "en",
        pathname: "/pricing",
        routeKey: "/pricing",
        params: {},
      });
      expect(routes.match("/pricing")).toBeNull();
    });

    it("handles prefixMode: 'never'", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "never",
        pathnames: {
          "/": "/",
          "/about": { en: "/about", fr: "/a-propos" },
        },
      });

      expect(routes.withLocale("/", "fr")).toBe("/");
      expect(routes.withLocale("/about", "fr")).toBe("/a-propos");
      expect(routes.withoutLocale("/a-propos")).toBe("/about");
      expect(routes.match("/a-propos")).toEqual({
        locale: "fr",
        pathname: "/about",
        routeKey: "/about",
        params: {},
      });
      expect(routes.match("/")).toEqual({
        locale: "en",
        pathname: "/",
        routeKey: "/",
        params: {},
      });
    });
  });

  describe("getSeoMetadata", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en-US", "fr-FR", "ja"] as const,
      defaultLocale: "en-US",
      prefixMode: "as-needed",
      pathnames: {
        "/": "/",
        "/about": {
          "en-US": "/about",
          "fr-FR": "/a-propos",
          ja: "/about",
        },
        "/fr-only": {
          "fr-FR": "/seulement-fr",
        },
      },
    });

    it("emits canonical, hreflang alternates, x-default, and OpenGraph locales", () => {
      const meta = getSeoMetadata({
        origin: "https://example.com",
        locale: "fr-FR",
        pathname: "/about",
        routes,
      });

      expect(meta.canonical).toBe("https://example.com/fr-FR/a-propos");
      expect(meta.alternates).toEqual([
        { hreflang: "en-US", href: "https://example.com/about" },
        { hreflang: "fr-FR", href: "https://example.com/fr-FR/a-propos" },
        { hreflang: "ja", href: "https://example.com/ja/about" },
        { hreflang: "x-default", href: "https://example.com/about" },
      ]);
      expect(meta.languages).toEqual({
        "en-US": "https://example.com/about",
        "fr-FR": "https://example.com/fr-FR/a-propos",
        ja: "https://example.com/ja/about",
        "x-default": "https://example.com/about",
      });
      expect(meta.openGraph).toEqual({
        locale: "fr_FR",
        alternateLocale: ["en_US", "ja"],
      });
    });

    it("omits x-default when page is not available in defaultLocale", () => {
      const fromRoute = getSeoMetadata({
        origin: "https://example.com/",
        locale: "fr-FR",
        pathname: "/fr-only",
        routes,
      });

      expect(fromRoute.canonical).toBe("https://example.com/fr-FR/seulement-fr");
      expect(fromRoute.alternates).toEqual([
        {
          hreflang: "fr-FR",
          href: "https://example.com/fr-FR/seulement-fr",
        },
      ]);
      expect(fromRoute.languages["x-default"]).toBeUndefined();
      expect(fromRoute.openGraph).toEqual({
        locale: "fr_FR",
        alternateLocale: [],
      });

      const fromOverride = getSeoMetadata({
        origin: "https://example.com",
        locale: "ja",
        pathname: "/about",
        routes,
        availableLocales: ["fr-FR", "ja"],
      });

      expect(fromOverride.alternates).toEqual([
        { hreflang: "fr-FR", href: "https://example.com/fr-FR/a-propos" },
        { hreflang: "ja", href: "https://example.com/ja/about" },
      ]);
      expect(fromOverride.languages["x-default"]).toBeUndefined();
      expect(fromOverride.openGraph).toEqual({
        locale: "ja",
        alternateLocale: ["fr_FR"],
      });
    });
  });

  describe("getSitemapEntries", () => {
    it("builds sitemap entries with xhtml:link alternates and expands dynamicParams", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "as-needed",
        pathnames: {
          "/": "/",
          "/blog/[slug]": {
            en: "/blog/[slug]",
            fr: "/articles/[slug]",
          },
          "/fr-only": {
            fr: "/seulement-fr",
          },
        },
      });

      const entries = getSitemapEntries({
        origin: "https://example.com",
        routes,
        dynamicParams: {
          "/blog/[slug]": [{ slug: "launch" }],
        },
      });

      expect(entries).toHaveLength(5);

      const homeEn = entries.find((e) => e.url === "https://example.com/");
      expect(homeEn).toEqual({
        url: "https://example.com/",
        locale: "en",
        pathname: "/",
        "xhtml:link": [
          { rel: "alternate", hreflang: "en", href: "https://example.com/" },
          { rel: "alternate", hreflang: "fr", href: "https://example.com/fr" },
          {
            rel: "alternate",
            hreflang: "x-default",
            href: "https://example.com/",
          },
        ],
      });

      const blogFr = entries.find((e) => e.url === "https://example.com/fr/articles/launch");
      expect(blogFr?.["xhtml:link"]).toEqual([
        {
          rel: "alternate",
          hreflang: "en",
          href: "https://example.com/blog/launch",
        },
        {
          rel: "alternate",
          hreflang: "fr",
          href: "https://example.com/fr/articles/launch",
        },
        {
          rel: "alternate",
          hreflang: "x-default",
          href: "https://example.com/blog/launch",
        },
      ]);

      const frOnly = entries.find((e) => e.url === "https://example.com/fr/seulement-fr");
      expect(frOnly?.["xhtml:link"]).toEqual([
        {
          rel: "alternate",
          hreflang: "fr",
          href: "https://example.com/fr/seulement-fr",
        },
      ]);
    });

    it("deduplicates identical URLs when prefixMode is 'never'", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "never",
        pathnames: {
          "/": "/",
          "/about": { en: "/about", fr: "/a-propos" },
        },
      });

      const entries = getSitemapEntries({
        origin: "https://example.com",
        routes,
      });

      expect(entries.map((e) => e.url)).toEqual([
        "https://example.com/",
        "https://example.com/about",
        "https://example.com/a-propos",
      ]);
    });
  });

  describe("getLocaleInfo", () => {
    it("returns canonical lang and text direction for LTR and RTL locales", () => {
      expect(getLocaleInfo("en-us")).toEqual({ lang: "en-US", dir: "ltr" });
      expect(getLocaleInfo("ja")).toEqual({ lang: "ja", dir: "ltr" });
      expect(getLocaleInfo("ar")).toEqual({ lang: "ar", dir: "rtl" });
      expect(getLocaleInfo("ar-EG")).toEqual({ lang: "ar-EG", dir: "rtl" });
      expect(getLocaleInfo("he")).toEqual({ lang: "he", dir: "rtl" });
      expect(getLocaleInfo("fa")).toEqual({ lang: "fa", dir: "rtl" });
      expect(getLocaleInfo("ur")).toEqual({ lang: "ur", dir: "rtl" });
      expect(getLocaleInfo("dv")).toEqual({ lang: "dv", dir: "rtl" });
      expect(getLocaleInfo("ckb")).toEqual({ lang: "ckb", dir: "rtl" });
      expect(getLocaleInfo("ar-Latn")).toEqual({ lang: "ar-Latn", dir: "ltr" });
      expect(getLocaleInfo("pa-Arab")).toEqual({ lang: "pa-Arab", dir: "rtl" });
      expect(getLocaleInfo("ff-Adlm")).toEqual({ lang: "ff-Adlm", dir: "rtl" });
    });

    it("uses the built-in RTL language/script fallback table when Intl.Locale.getTextInfo is unavailable", () => {
      const descriptor = Object.getOwnPropertyDescriptor(Intl.Locale.prototype, "getTextInfo");
      Object.defineProperty(Intl.Locale.prototype, "getTextInfo", {
        value: undefined,
        configurable: true,
        writable: true,
      });

      try {
        expect(getLocaleInfo("en-US")).toEqual({ lang: "en-US", dir: "ltr" });
        expect(getLocaleInfo("ar-SA")).toEqual({ lang: "ar-SA", dir: "rtl" });
        expect(getLocaleInfo("he")).toEqual({ lang: "he", dir: "rtl" });
        expect(getLocaleInfo("yi")).toEqual({ lang: "yi", dir: "rtl" });
        expect(getLocaleInfo("ug")).toEqual({ lang: "ug", dir: "rtl" });
        expect(getLocaleInfo("az")).toEqual({ lang: "az", dir: "ltr" });
        expect(getLocaleInfo("az-Arab")).toEqual({
          lang: "az-Arab",
          dir: "rtl",
        });
        expect(getLocaleInfo("ar-Latn")).toEqual({
          lang: "ar-Latn",
          dir: "ltr",
        });
      } finally {
        restoreGetTextInfo(descriptor);
      }
    });
  });
});

describe("seo metadata hardening", () => {
  it("uses language_REGION for OG locales and stays on origin", () => {
    const routes = defineLocalizedRoutes({
      locales: ["zh-Hant-TW", "en"],
      defaultLocale: "en",
      prefixMode: "always",
    });
    const meta = getSeoMetadata({
      origin: "https://example.com",
      locale: "zh-Hant-TW",
      pathname: "/",
      routes,
    });
    expect(meta.openGraph.locale).toBe("zh_TW");
    expect(meta.openGraph.alternateLocale).toEqual(["en"]);
    for (const a of meta.alternates) expect(new URL(a.href).origin).toBe("https://example.com");
  });
});

describe("optional catch-all routes", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "de"],
    defaultLocale: "en",
    prefixMode: "as-needed",
    pathnames: { "/shop/[[...filters]]": { de: "/laden/[[...filters]]" } },
  });

  it("omits a missing optional catch-all and fills a given one", () => {
    expect(routes.withLocale("/shop/[[...filters]]", "de")).toBe("/de/laden");
    expect(routes.withLocale("/shop/[[...filters]]", "de", { filters: "red/xl" })).toBe(
      "/de/laden/red/xl",
    );
  });

  it("matches zero or more trailing segments", () => {
    expect(routes.match("/de/laden")).toMatchObject({
      routeKey: "/shop/[[...filters]]",
      params: {},
    });
    expect(routes.match("/de/laden/red/xl")).toMatchObject({
      routeKey: "/shop/[[...filters]]",
      params: { filters: "red/xl" },
    });
    expect(routes.withLocale.unsafe("/de/laden/red", "en")).toBe("/shop/red");
  });
});
