import { describe, expect, it } from "vitest";
import {
  defineLocalizedRoutes,
  getLocaleName,
  getSeoMetadata,
  pathLocale,
} from "../../src/seo/index.js";
import { decodeUnreserved, segmentLocaleIndex } from "../../src/server/detect.js";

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

describe("getSeoMetadata og:locale for und", () => {
  it("adds no territory to an undetermined language", () => {
    const und = ["und", "en", "und-Thai"] as const;
    const routes = defineLocalizedRoutes({
      locales: und,
      defaultLocale: "en",
      prefixMode: "always",
    });
    const meta = getSeoMetadata({ origin: "https://x.test", locale: "und", pathname: "/", routes });
    expect(meta.openGraph).toEqual({ locale: "und", alternateLocale: ["en_US", "und"] });
  });
});

/** A tag's own CLDR dialect name, first letter upper-cased, as `getLocaleName` gave it in 0.5.0. */
const dialect = (tag: string, inLocale = tag) => {
  const name =
    new Intl.DisplayNames([inLocale], {
      type: "language",
      fallback: "none",
      languageDisplay: "dialect",
    }).of(tag) ?? "";
  const first = String.fromCodePoint(name.codePointAt(0) ?? 0);
  return `${first.toLocaleUpperCase(inLocale)}${name.slice(first.length)}`;
};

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

  it("names only Chinese by its script: other regional tags keep their 0.5.0 names", () => {
    for (const tag of ["az-IR", "kk-CN", "uz-AF", "pa-PK", "sd-IN", "ms-ID", "sr-RS"]) {
      expect({ tag, name: getLocaleName(tag) }).toEqual({ tag, name: dialect(tag) });
      expect({ tag, name: getLocaleName(tag, "en") }).toEqual({ tag, name: dialect(tag, "en") });
    }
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

  it("reads an alias tag as routing does (/iw is he, /in is id, /tl is fil)", () => {
    const sets = [
      ["he", "en"],
      ["en-US", "en"],
      ["jbo", "sgn-BE-FR"],
      ["id", "en"],
      ["fil", "tl"],
      ["tl", "fil"],
      ["iw"],
      ["en-US", "zh-Hant"],
    ];
    const segments = [
      "iw",
      "IW",
      "he",
      "in",
      "id",
      "tl",
      "fil",
      "en-us",
      "EN-US",
      "zh-hant",
      "zh-TW",
      "en_US",
      "x",
      "%69w",
      "",
      " he",
      "root",
      "x-a",
      "en-x-foo",
      "EN-latn-us",
      "sgn-BE-FR",
      "art-lojban",
      "jbo",
    ];
    for (const set of sets) {
      for (const segment of segments) {
        const routed = set[segmentLocaleIndex(decodeUnreserved(segment), set)];
        expect({ set, segment, locale: pathLocale(`/${segment}/x`, { locales: set }) }).toEqual({
          set,
          segment,
          locale: routed,
        });
      }
    }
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

  it("reads only an input that starts with the scheme as a URL, so a redirect never leaves the site by accident", () => {
    // A browser drops the tab and reads `https:`; withoutLocale reads a path.
    for (const input of [
      "ht\ttps://evil.test/th/x",
      " https://evil.test/x",
      "\nhttps://evil.test/x",
      "https:/\tevil.test",
    ]) {
      const out = routes.withoutLocale(input);
      expect({ input, out, url: /^[a-z]+:/iu.test(out) || out.startsWith("//") }).toEqual({
        input,
        out,
        url: false,
      });
      expect(out.startsWith("/")).toBe(true);
    }
  });

  const outside = [
    "https://x.test/c",
    "HTTP://x.test/th/c?a#b",
    "mailto:a@x.test",
    "tel:+6621234567",
  ];
  const hostile = [
    ...outside,
    "javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,x",
    "//evil.test/x",
    "///evil.test",
    "/\\evil.test",
    "\\\\evil.test",
    " https://evil.test",
    "ht\ttps://evil.test",
    "\nhttps://evil.test",
  ];

  it("withLocale and withLocale.unsafe return a same-site path for every input", () => {
    const build: (path: string, locale: "th") => string = routes.withLocale;
    for (const input of hostile) {
      for (const out of [routes.withLocale.unsafe(input, "th"), build(input, "th")]) {
        expect({ input, out, path: out.startsWith("/th/") && !out.startsWith("//") }).toEqual({
          input,
          out,
          path: true,
        });
      }
    }
  });

  it("localizeHref leaves an outside link as it is, and localizes any other href", () => {
    for (const href of outside) expect(routes.localizeHref(href, "th")).toBe(href);
    // Script schemes, a scheme spelled with a control character and `//host` are paths.
    for (const input of hostile.filter((href) => !outside.includes(href))) {
      expect(routes.localizeHref(input, "th")).toBe(routes.withLocale.unsafe(input, "th"));
    }
    expect(routes.localizeHref("/courses?x=1", "th")).toBe("/th/courses?x=1");
    expect(routes.localizeHref("#top", "th")).toBe("#top");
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
