import { describe, expect, it } from "vitest";
import {
  defineLocalizedRoutes,
  getLocaleName,
  getSeoMetadata,
  pathLocale,
} from "../../src/seo/index.js";

const locales = [
  "ar",
  "de",
  "en",
  "es",
  "fr",
  "id",
  "ja",
  "ko",
  "ru",
  "th",
  "vi",
  "zh-CN",
] as const;

describe("getSeoMetadata og:locale", () => {
  it("writes language_TERRITORY, adding a bare language's likely territory", () => {
    const routes = defineLocalizedRoutes({ locales, defaultLocale: "en", prefixMode: "always" });
    const meta = getSeoMetadata({ origin: "https://x.test", locale: "en", pathname: "/", routes });
    expect(meta.openGraph).toEqual({
      locale: "en_US",
      alternateLocale: [
        // Open Graph's (Facebook's) list names Arabic `ar_AR`.
        "ar_AR",
        "de_DE",
        "es_ES",
        "fr_FR",
        "id_ID",
        "ja_JP",
        "ko_KR",
        "ru_RU",
        "th_TH",
        "vi_VN",
        "zh_CN",
      ],
    });
  });

  it("keeps a region the locale names, and drops its script", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en-GB", "zh-Hant-TW", "es-419", "ar-EG"],
      defaultLocale: "en-GB",
      prefixMode: "always",
    });
    const meta = getSeoMetadata({
      origin: "https://x.test",
      locale: "en-GB",
      pathname: "/",
      routes,
    });
    expect(meta.openGraph).toEqual({
      locale: "en_GB",
      alternateLocale: ["zh_TW", "es_419", "ar_EG"],
    });
  });
});

describe("getLocaleName", () => {
  it("names a regional Chinese locale by its script, as readers pick it", () => {
    expect(getLocaleName("zh-CN")).toBe("简体中文");
    expect(getLocaleName("zh-TW")).toBe("繁體中文");
    expect(getLocaleName("zh-CN", "en")).toBe("Simplified Chinese");
    // A region that is not its script's own keeps the region.
    expect(getLocaleName("zh-HK")).toBe("中文（中國香港特別行政區）");
    expect(getLocaleName("zh-SG")).toBe("中文（新加坡）");
  });

  it("leaves names CLDR already has as they are", () => {
    expect(getLocaleName("en-US")).toBe("American English");
    expect(getLocaleName("pt-BR")).toBe("Português (Brasil)");
    expect(getLocaleName("sr-RS")).toBe("Српски (Србија)");
    expect(getLocaleName("id")).toBe("Indonesia");
    expect(getLocaleName("zh-Hans")).toBe("简体中文");
  });
});

describe("pathLocale", () => {
  it("reads the locale of the first segment after the base path", () => {
    expect(pathLocale("/th/courses", { locales })).toBe("th");
    expect(pathLocale("/zh-CN", { locales })).toBe("zh-CN");
    expect(pathLocale("/staff/th/courses", { locales, basePath: "/staff" })).toBe("th");
    expect(pathLocale("/staff/th", { locales, basePath: "staff/" })).toBe("th");
    expect(pathLocale("/staff", { locales, basePath: "/staff" })).toBeUndefined();
    // Outside the base path, a path names no locale.
    expect(pathLocale("/th/courses", { locales, basePath: "/staff" })).toBeUndefined();
    expect(pathLocale("/staffing/th", { locales, basePath: "/staff" })).toBeUndefined();
  });

  it("reads the segment as routing does: ignoring case, escapes of unreserved characters decoded", () => {
    expect(pathLocale("/TH/x", { locales })).toBe("th");
    expect(pathLocale("/zh-cn/x", { locales })).toBe("zh-CN");
    expect(pathLocale("/%74h/x", { locales })).toBe("th");
    expect(pathLocale("/th%2Fx", { locales })).toBeUndefined();
    expect(pathLocale("/th?x=1", { locales })).toBe("th");
    expect(pathLocale("/th#top", { locales })).toBe("th");
  });

  it("names nothing for a segment that is not exactly a locale", () => {
    for (const path of ["", "/", "/courses", "/thai", "/th-TH/x", "//th/x", "/pt"]) {
      expect({ path, locale: pathLocale(path, { locales }) }).toEqual({ path, locale: undefined });
    }
  });
});

describe("withoutLocale and withLocale", () => {
  const routes = defineLocalizedRoutes({ locales, defaultLocale: "en", prefixMode: "always" });

  it("keeps an absolute http(s) URL's origin, query and hash", () => {
    expect(routes.withoutLocale("HTTPS://example.com/th/c?x=1#h")).toBe(
      "https://example.com/c?x=1#h",
    );
    expect(routes.withoutLocale("http://localhost:3022/en/courses/123?purchase=true")).toBe(
      "http://localhost:3022/courses/123?purchase=true",
    );
    expect(routes.withoutLocale("https://example.com")).toBe("https://example.com/");
    // Any other scheme is a path, never a URL to send someone to.
    expect(routes.withoutLocale("javascript:alert(1)")).toBe("/javascript:alert(1)");
  });

  it("keeps an empty href, and a query or hash alone, as they are", () => {
    expect(routes.withoutLocale("")).toBe("");
    expect(routes.withoutLocale("?page=2")).toBe("?page=2");
    expect(routes.withoutLocale("#top")).toBe("#top");
    expect(routes.withLocale.unsafe("?page=2", "th")).toBe("?page=2");
  });

  it("collapses repeated slashes inside a path, as the locale redirect does", () => {
    expect(routes.withLocale.unsafe("/a//b", "th")).toBe("/th/a/b");
    expect(routes.withoutLocale("/th/a//b///c")).toBe("/a/b/c");
    expect(routes.match("/th//a//b").pathname).toBe("/a/b");
  });

  it("gives the canonical path, without a trailing slash", () => {
    expect(routes.withoutLocale("/th/courses/")).toBe("/courses");
    expect(routes.withoutLocale("/th/courses/?x=1")).toBe("/courses?x=1");
  });
});
