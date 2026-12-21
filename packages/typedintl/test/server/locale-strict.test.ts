import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalizeLocale, matchLocale } from "../../src/server/index.js";

interface Fixture {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly cases: readonly { readonly input: string; readonly expected: string | null }[];
}

const isFixture = (value: unknown): value is Fixture =>
  typeof value === "object" &&
  value !== null &&
  "locales" in value &&
  "defaultLocale" in value &&
  "cases" in value;

const parsed: unknown = JSON.parse(
  readFileSync(new URL("../fixtures/locale-strict.json", import.meta.url), "utf8"),
);
if (!isFixture(parsed))
  throw new TypeError("locale-strict.json has locales, defaultLocale and cases");
const fixture: Fixture = parsed;

describe("matchLocale with strict: true", () => {
  it("has vectors", () => {
    expect(fixture.cases.length).toBeGreaterThan(40);
  });

  it.each(fixture.cases.map(({ input, expected }) => [input, expected] as const))(
    "reads %j as %s",
    (input, expected) => {
      expect(
        matchLocale([input], fixture.locales, fixture.defaultLocale, { strict: true }) ?? null,
      ).toBe(expected);
    },
  );

  it("skips a tag it rejects and takes the next one", () => {
    expect(matchLocale(["tha", "de"], ["en", "th", "de"], "en", { strict: true })).toBe("de");
  });

  it.each(["sr-Latn-RS", "uz-Cyrl-UZ", "az-Cyrl-AZ", "bs-Cyrl-BA", "zh-Hant-MY", "ks-Deva-IN"])(
    "accepts %s when it is exactly a supported locale, and not when it is not",
    (tag) => {
      expect(matchLocale([tag], ["en", tag], "en", { strict: true })).toBe(tag);
      expect(
        matchLocale([tag.toLowerCase().replaceAll("-", "_")], ["en", tag], "en", { strict: true }),
      ).toBe(tag);
      expect(matchLocale([tag], ["en"], "en", { strict: true })).toBeUndefined();
    },
  );

  it("does not take an alias of a supported locale for an exact match", () => {
    expect(matchLocale(["iw"], ["en", "he"], "en", { strict: true })).toBeUndefined();
    expect(matchLocale(["tha"], ["en", "th"], "en", { strict: true })).toBeUndefined();
  });

  it("keeps the lenient reading by default", () => {
    for (const [input, expected] of [
      ["tha", "th"],
      ["eng", "en"],
      ["en-x-foo", "en"],
      ["zh-Hans-TW", "zh-CN"],
    ] as const) {
      expect(matchLocale([input], fixture.locales, fixture.defaultLocale)).toBe(expected);
      expect(matchLocale([input], fixture.locales, fixture.defaultLocale, {})).toBe(expected);
    }
  });
});

describe("canonicalizeLocale with strict: true", () => {
  it.each([
    ["tha", undefined],
    ["eng", undefined],
    ["en-x-foo", undefined],
    ["zh-Hans-TW", undefined],
    ["zh-Hans-HK", undefined],
    ["sr-Latn-RS", undefined],
    ["tl", undefined],
    ["iw", undefined],
    ["in", undefined],
    ["th_th", "th-TH"],
    ["zh-Hant-TW", "zh-Hant-TW"],
    ["en", "en"],
  ] as const)("reads %j as %s", (input, expected) => {
    expect(canonicalizeLocale(input, { strict: true })).toBe(expected);
  });

  it("keeps the lenient reading by default", () => {
    expect(canonicalizeLocale("tha")).toBe("th");
    expect(canonicalizeLocale("en-x-foo")).toBe("en-x-foo");
    expect(canonicalizeLocale("zh-Hans-TW")).toBe("zh-Hans-TW");
  });
});
