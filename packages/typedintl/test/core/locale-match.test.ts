import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as browser from "../../src/core/index.js";
import * as server from "../../src/server/index.js";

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

describe("matchLocale and canonicalizeLocale from @typedintl/core", () => {
  it("are the functions /server exports", () => {
    expect(browser.matchLocale).toBe(server.matchLocale);
    expect(browser.canonicalizeLocale).toBe(server.canonicalizeLocale);
  });

  it.each(fixture.cases.map(({ input, expected }) => [input, expected] as const))(
    "match strict %j as /server does",
    (input, expected) => {
      const strict = { strict: true } as const;
      expect(
        browser.matchLocale([input], fixture.locales, fixture.defaultLocale, strict) ?? null,
      ).toBe(expected);
      expect(browser.matchLocale([input], fixture.locales, fixture.defaultLocale, strict)).toBe(
        server.matchLocale([input], fixture.locales, fixture.defaultLocale, strict),
      );
      expect(browser.canonicalizeLocale(input, strict)).toBe(
        server.canonicalizeLocale(input, strict),
      );
    },
  );

  it("negotiates a header the lenient way", () => {
    expect(browser.matchLocale(["de-CH", "fr"], ["en", "de"], "en")).toBe("de");
  });
});
