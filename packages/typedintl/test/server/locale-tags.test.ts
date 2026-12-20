import { describe, expect, it } from "vitest";
import {
  canonicalizeLocale,
  detectLocale,
  isValidLocale,
  matchLocale,
  parseAcceptLanguage,
  resolveLocaleRoute,
} from "../../src/server/index.js";

// What a client, a header or a stored preference sends, against twelve product languages. `_` is a
// separator in a Unicode locale identifier (UTS #35, `sep = [-_]`): POSIX, Java and Android write
// `en_US`. Every other case follows BCP 47 and RFC 4647 lookup.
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

describe("canonicalizeLocale and matchLocale with tags from outside", () => {
  it.each([
    ["th_TH", "th-TH", "th"],
    ["en_US", "en-US", "en"],
    ["FR_ca", "fr-CA", "fr"],
    ["ZH_CN", "zh-CN", "zh-CN"],
    [" de_DE_1996 ", "de-DE-1996", "de"],
  ])("reads %j as %j and matches %j", (input, canonical, matched) => {
    expect(canonicalizeLocale(input)).toBe(canonical);
    expect(matchLocale([input], locales, "en")).toBe(matched);
  });

  it.each([
    // RFC 4647 §3.4 lookup drops the trailing private-use subtag: `en-x-foo` falls back to `en`.
    ["en-x-foo", "en"],
    // A Simplified-script tag reads as Simplified Chinese whatever the region.
    ["zh-Hans-TW", "zh-CN"],
    // ISO 639-2 codes with an ISO 639-1 code: CLDR aliases them (`Intl.getCanonicalLocales`).
    ["tha", "th"],
    ["eng", "en"],
    // Traditional Chinese never reads as Simplified.
    ["zh-TW", undefined],
    ["zh-Hant", undefined],
    ["zh-HK", undefined],
    // Not a tag.
    ["en--US", undefined],
    ["th-", undefined],
    ["_en", undefined],
    ["en_", undefined],
    ["en__US", undefined],
    ["en-US;q=0.9", undefined],
    ["*", undefined],
  ])("matches %j to %j", (input, matched) => {
    expect(matchLocale([input], locales, "en")).toBe(matched);
  });

  it("reads an underscore tag in a cookie, a preference and Accept-Language", () => {
    const config = { locales, defaultLocale: "en" } as const;
    expect(
      detectLocale(new Request("http://x/", { headers: { cookie: "locale=th_TH" } }), config),
    ).toBe("th");
    expect(detectLocale(new Request("http://x/"), { ...config, preferred: "FR_ca" })).toBe("fr");
    expect(parseAcceptLanguage("ja_JP, en;q=0.5")).toEqual([
      { locale: "ja-JP", quality: 1 },
      { locale: "en", quality: 0.5 },
    ]);
  });

  it("keeps isValidLocale and path segments strict: `_` is not BCP 47", () => {
    expect(isValidLocale("en_US")).toBe(false);
    expect(isValidLocale("en-US")).toBe(true);
    const route = resolveLocaleRoute(new Request("http://x/en_US/courses"), {
      locales: ["en", "en-US"],
      defaultLocale: "en",
    });
    expect(route.source).toBe("default");
    expect(route.pathname).toBe("/en_US/courses");
  });
});
