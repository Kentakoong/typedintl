import { describe, expect, it } from "vitest";
import {
  defineLocalizedRoutes,
  getLocaleInfo,
  getLocaleName,
  getSeoMetadata,
  getSitemapEntries,
} from "../../src/seo/index.js";

function restoreGetTextInfo(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(Intl.Locale.prototype, "getTextInfo", descriptor);
  }
}

describe("@typedintl/core/seo", () => {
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
      // The suffix is encoded too: it must not close an attribute or open a tag.
      expect(routes.withLocale.unsafe('/about?q="><img src=x onerror=alert(1)>', "fr")).toBe(
        "/fr/a-propos?q=%22%3E%3Cimg%20src=x%20onerror=alert(1)%3E",
      );
      expect(routes.withLocale.unsafe('#"><svg onload=alert(1)>', "fr")).toBe(
        "#%22%3E%3Csvg%20onload=alert(1)%3E",
      );
      expect(routes.withLocale.unsafe(" \t?a='b'&c={d}`e`#ü\u0000\uD800", "fr")).toBe(
        "?a=%27b%27&c=%7Bd%7D%60e%60#%C3%BC%EF%BF%BD",
      );
      expect(routes.withLocale.unsafe("/about?a=%20b&c=d#x", "fr")).toBe(
        "/fr/a-propos?a=%20b&c=d#x",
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
        localeSource: "prefix",
      });
      expect(routes.match("/fr/articles/hello-v1")).toEqual({
        locale: "fr",
        pathname: "/blog/hello-v1",
        routeKey: "/blog/[slug]",
        params: { slug: "hello-v1" },
        localeSource: "prefix",
      });
      expect(routes.match("/about")).toEqual({
        locale: "en",
        pathname: "/about",
        routeKey: "/about",
        params: {},
        localeSource: "none",
      });
      // A pathname only one locale uses names that locale; one several share names none.
      expect(routes.match("/a-propos")).toMatchObject({ locale: "fr", localeSource: "pathname" });
      expect(routes.match("/articles/x")).toMatchObject({ locale: "fr", localeSource: "pathname" });
      expect(routes.match("/blog/x")).toMatchObject({ locale: "en", localeSource: "none" });
    });

    it("tells a shared localized pathname from a locale's own one", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "de", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "as-needed",
        pathnames: {
          "/about": "/ueber",
          "/shop": { en: "/store", de: "/laden", fr: "/laden" },
        },
      });
      expect(routes.match("/ueber")).toMatchObject({ pathname: "/about", localeSource: "none" });
      expect(routes.match("/store")).toMatchObject({ locale: "en", localeSource: "pathname" });
      expect(routes.match("/laden")).toMatchObject({ pathname: "/shop", localeSource: "none" });
    });

    it("ends URLs with a slash when trailingSlash is set, and matches both forms", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "de"] as const,
        defaultLocale: "en",
        prefixMode: "as-needed",
        trailingSlash: true,
        pathnames: { "/": "/", "/checkout": { en: "/checkout", de: "/kasse" } },
      });
      expect(routes.trailingSlash).toBe(true);
      expect(routes.withLocale("/", "en")).toBe("/");
      expect(routes.withLocale("/", "de")).toBe("/de/");
      expect(routes.withLocale("/checkout", "de")).toBe("/de/kasse/");
      expect(routes.withLocale.unsafe("/checkout?x=1#y", "en")).toBe("/checkout/?x=1#y");
      expect(routes.withLocale.unsafe("/de/kasse/", "de")).toBe("/de/kasse/");
      expect(routes.match("/de/kasse/")).toMatchObject({ locale: "de", pathname: "/checkout" });
      expect(routes.withoutLocale("/de/kasse/")).toBe("/checkout");
      expect(defineLocalizedRoutes({ ...routes, trailingSlash: false }).withLocale("/", "de")).toBe(
        "/de",
      );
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
        localeSource: "prefix",
      });
      // Not a page URL in "always" mode: nothing in it names a locale.
      expect(routes.match("/pricing")).toMatchObject({ locale: "en", localeSource: "none" });
      expect(routes.match("/tarifs")).toMatchObject({
        locale: "fr",
        pathname: "/pricing",
        localeSource: "pathname",
      });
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
        localeSource: "pathname",
      });
      expect(routes.match("/")).toEqual({
        locale: "en",
        pathname: "/",
        routeKey: "/",
        params: {},
        localeSource: "none",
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
        alternateLocale: ["en_US", "ja_JP"],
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
        locale: "ja_JP",
        alternateLocale: ["fr_FR"],
      });
    });
  });

  describe("getSeoMetadata URLs", () => {
    it("emits no hreflang for locales that share one URL (prefixMode 'never')", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "de", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "never",
        pathnames: {
          "/about": "/about",
          "/checkout": { en: "/checkout", de: "/kasse", fr: "/kasse" },
        },
      });
      const shared = getSeoMetadata({
        origin: "https://x.test",
        locale: "de",
        pathname: "/about",
        routes,
      });
      expect(shared.canonical).toBe("https://x.test/about");
      expect(shared.alternates).toEqual([]);
      expect(shared.languages).toEqual({});
      // de and fr share `/kasse`; en's own URL keeps its alternate and x-default.
      const partly = getSeoMetadata({
        origin: "https://x.test",
        locale: "en",
        pathname: "/checkout",
        routes,
      });
      expect(partly.languages).toEqual({
        en: "https://x.test/checkout",
        "x-default": "https://x.test/checkout",
      });
    });

    it("keeps the origin's path as a base path, with or without trailing slashes", () => {
      const config = {
        locales: ["en", "de"] as const,
        defaultLocale: "en" as const,
        prefixMode: "as-needed" as const,
        pathnames: { "/": "/", "/checkout": { en: "/checkout", de: "/kasse" } },
      };
      const routes = defineLocalizedRoutes(config);
      const home = getSeoMetadata({
        origin: "https://x.test/shop/",
        locale: "de",
        pathname: "/",
        routes,
      });
      expect(home.canonical).toBe("https://x.test/shop/de");
      expect(home.languages).toEqual({
        en: "https://x.test/shop",
        de: "https://x.test/shop/de",
        "x-default": "https://x.test/shop",
      });
      const slashed = defineLocalizedRoutes({ ...config, trailingSlash: true });
      const checkout = getSeoMetadata({
        origin: "https://x.test/shop",
        locale: "de",
        pathname: "/checkout",
        routes: slashed,
      });
      expect(checkout.canonical).toBe("https://x.test/shop/de/kasse/");
      const home2 = getSeoMetadata({
        origin: "https://x.test/shop",
        locale: "en",
        pathname: "/",
        routes: slashed,
      });
      expect(home2.canonical).toBe("https://x.test/shop/");
      const [entry] = getSitemapEntries({
        origin: "https://x.test/shop",
        routes: slashed,
        paths: ["/checkout"],
      });
      expect(entry?.url).toBe("https://x.test/shop/checkout/");
      expect(entry?.alternates.languages["de"]).toBe("https://x.test/shop/de/kasse/");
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
        alternates: {
          languages: {
            en: "https://example.com/",
            fr: "https://example.com/fr",
            "x-default": "https://example.com/",
          },
        },
      });

      const blogFr = entries.find((e) => e.url === "https://example.com/fr/articles/launch");
      expect(blogFr?.alternates.languages).toEqual({
        en: "https://example.com/blog/launch",
        fr: "https://example.com/fr/articles/launch",
        "x-default": "https://example.com/blog/launch",
      });

      const frOnly = entries.find((e) => e.url === "https://example.com/fr/seulement-fr");
      expect(frOnly?.alternates.languages).toEqual({ fr: "https://example.com/fr/seulement-fr" });
    });

    it("passes lastModified, changeFrequency and priority through, per page or for all", () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        prefixMode: "as-needed",
        pathnames: { "/": "/", "/blog/[slug]": { en: "/blog/[slug]", fr: "/articles/[slug]" } },
      });
      const lastModified = new Date("2026-01-02T00:00:00Z");
      const entries = getSitemapEntries({
        origin: "https://example.com",
        routes,
        dynamicParams: { "/blog/[slug]": [{ slug: "a" }] },
        lastModified,
        changeFrequency: (page) => (page.routeKey === "/" ? "daily" : undefined),
        priority: (page) => (page.locale === "en" ? 1 : 0.5),
      });
      expect(
        entries.map(({ url, changeFrequency, priority }) => [url, changeFrequency, priority]),
      ).toEqual([
        ["https://example.com/", "daily", 1],
        ["https://example.com/fr", "daily", 0.5],
        ["https://example.com/blog/a", undefined, 1],
        ["https://example.com/fr/articles/a", undefined, 0.5],
      ]);
      expect(entries.every((entry) => entry.lastModified === lastModified)).toBe(true);
      expect(Object.hasOwn(entries[2] ?? {}, "changeFrequency")).toBe(false);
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
      // `/` is every locale's URL: no hreflang can tell them apart, so none is emitted.
      expect(entries[0]?.alternates.languages).toEqual({});
      expect(entries[1]?.alternates.languages).toEqual({
        en: "https://example.com/about",
        fr: "https://example.com/a-propos",
        "x-default": "https://example.com/about",
      });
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
    expect(meta.openGraph.alternateLocale).toEqual(["en_US"]);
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

describe("getLocaleName", () => {
  it("names a locale in its own language, capitalized as a menu entry", () => {
    expect(getLocaleName("th")).toBe("ไทย");
    expect(getLocaleName("de")).toBe("Deutsch");
    expect(getLocaleName("fr")).toBe("Français");
    expect(getLocaleName("ru")).toBe("Русский");
    expect(getLocaleName("ja")).toBe("日本語");
    expect(getLocaleName("zh-Hant")).toBe("繁體中文");
  });

  it("names Indonesian and Malay as users read them, only in their own language", () => {
    expect(getLocaleName("id")).toBe("Bahasa Indonesia");
    expect(getLocaleName("ms")).toBe("Bahasa Melayu");
    expect(getLocaleName("id", "id-ID")).toBe("Bahasa Indonesia");
    expect(getLocaleName("id-ID")).toBe("Bahasa Indonesia (Indonesia)");
    expect(getLocaleName("ms-MY")).toBe("Bahasa Melayu (Malaysia)");
    expect(getLocaleName("in")).toBe("Bahasa Indonesia");
    expect(getLocaleName("in-ID")).toBe("Bahasa Indonesia (Indonesia)");
    expect(getLocaleName("id-ID", "en")).toBe("Indonesian (Indonesia)");
    expect(getLocaleName("id", "en")).toBe("Indonesian");
    expect(getLocaleName("ms", "en")).toBe("Malay");
  });

  it("names it in another language, and returns undefined for a tag it cannot name", () => {
    expect(getLocaleName("ja", "en")).toBe("Japanese");
    expect(getLocaleName("th", "de")).toBe("Thailändisch");
    expect(getLocaleName("not a tag")).toBeUndefined();
    expect(getLocaleName("qaa")).toBeUndefined();
  });
});
