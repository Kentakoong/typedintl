import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { detectLocaleDetails, matchLocale } from "../../src/server/index.js";

interface Vector {
  readonly languages: readonly string[];
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly expected: string | null;
}

const isVector = (value: unknown): value is Vector =>
  typeof value === "object" &&
  value !== null &&
  "languages" in value &&
  "locales" in value &&
  "defaultLocale" in value &&
  "expected" in value;

const parsed: unknown = JSON.parse(
  readFileSync(new URL("../fixtures/locale-negotiation.json", import.meta.url), "utf8"),
);
const listed: unknown =
  typeof parsed === "object" && parsed !== null && "vectors" in parsed ? parsed.vectors : [];
const vectors: readonly Vector[] = Array.isArray(listed)
  ? listed.filter((item) => isVector(item))
  : [];

const label = (vector: Vector): string =>
  `${vector.languages.join(",")} against ${vector.locales.join(",")} picks ${vector.expected ?? "none"}`;

/** `languages` as an `Accept-Language` header, best first by quality. */
const acceptLanguage = (languages: readonly string[]): string =>
  languages.map((tag, at) => (at === 0 ? tag : `${tag};q=${(1 - at / 10).toFixed(1)}`)).join(", ");

describe("locale negotiation golden vectors", () => {
  it("has vectors", () => {
    expect(vectors.length).toBeGreaterThan(10);
  });

  it.each(vectors.map((vector) => [label(vector), vector] as const))(
    "matchLocale: %s",
    (_, { languages, locales, defaultLocale, expected }) => {
      expect(matchLocale(languages, locales, defaultLocale) ?? null).toBe(expected);
    },
  );

  it.each(vectors.map((vector) => [label(vector), vector] as const))(
    "Accept-Language: %s",
    (_, { languages, locales, defaultLocale, expected }) => {
      const request = new Request("https://example.com/", {
        headers: { "accept-language": acceptLanguage(languages) },
      });
      expect(detectLocaleDetails(request, { locales, defaultLocale })).toEqual(
        expected === null
          ? { locale: defaultLocale, source: "default" }
          : { locale: expected, source: "accept-language" },
      );
    },
  );

  describe("the browser's ready()", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each(vectors.map((vector) => [label(vector), vector] as const))(
      "%s",
      async (_, { languages, locales, defaultLocale, expected }) => {
        vi.stubGlobal("window", {});
        vi.stubGlobal("document", { documentElement: { lang: "" }, cookie: "" });
        vi.stubGlobal("navigator", { languages, language: languages[0] });
        const i18n = defineI18n({
          locales,
          defaultLocale,
          messages: {},
          load: () => Promise.resolve({}),
          persist: false,
        });
        await i18n.ready();
        expect(i18n.intl.getLocale()).toBe(expected ?? defaultLocale);
      },
    );
  });

  it("reads Traditional Chinese for the zh a browser adds after zh-TW", () => {
    const request = new Request("https://example.com/", {
      headers: { "accept-language": "zh-TW,zh;q=0.9,en;q=0.8" },
    });
    const config = { locales: ["en", "th", "ja", "zh-CN", "ar"], defaultLocale: "en" } as const;
    expect(detectLocaleDetails(request, config).locale).toBe("en");
    expect(
      detectLocaleDetails(request, { ...config, locales: [...config.locales, "zh-TW"] }).locale,
    ).toBe("zh-TW");
  });
});
