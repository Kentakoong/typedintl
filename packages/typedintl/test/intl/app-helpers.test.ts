import { describe, expect, it } from "vitest";
import {
  compactWhenAbbreviated,
  enDash,
  getDisplayName,
  getNumberFormat,
  joinRange,
} from "../../src/intl/index.js";

describe("getDisplayName", () => {
  it("names a region, language, currency and script", () => {
    expect(getDisplayName("en", "region", "TH")).toBe("Thailand");
    expect(getDisplayName("en", "language", "th")).toBe("Thai");
    expect(getDisplayName("en", "currency", "THB")).toBe("Thai Baht");
    expect(getDisplayName("en", "script", "Latn")).toBe("Latin");
  });

  it("names in the reader's language, from a locale or a list", () => {
    expect(getDisplayName("de", "region", "TH")).toBe("Thailand");
    expect(getDisplayName("fr", "region", "DE")).toBe("Allemagne");
    expect(getDisplayName(["fr-CA", "fr"], "region", "DE")).toBe("Allemagne");
  });

  it("upper-cases a region code", () => {
    expect(getDisplayName("en", "region", "th")).toBe("Thailand");
  });

  it("answers English when the locale is not one the runtime knows", () => {
    expect(getDisplayName("xx-not-known", "region", "TH")).toBe("Thailand");
  });

  it("answers undefined, never the code, for an unknown code", () => {
    expect(getDisplayName("en", "region", "QQ")).toBeUndefined();
    expect(getDisplayName("en", "currency", "XQZ")).toBeUndefined();
  });

  it("answers undefined for a code that is not one of the type", () => {
    expect(getDisplayName("en", "region", "not a region")).toBeUndefined();
    expect(getDisplayName("en", "currency", "")).toBeUndefined();
  });
});

const money = (locale: string, amount: number): string =>
  getNumberFormat(locale, {
    style: "currency",
    currency: "THB",
    currencyDisplay: "code",
    ...compactWhenAbbreviated(locale, amount),
  }).format(amount);

describe("compactWhenAbbreviated", () => {
  it("abbreviates where the language does", () => {
    expect(compactWhenAbbreviated("en", 3123.45)).toEqual({
      maximumFractionDigits: 1,
      notation: "compact",
    });
    expect(money("en", 3123.45).replaceAll(/\s/gu, " ")).toBe("THB 3.1K");
  });

  it("leaves the amount in full where the language does not", () => {
    expect(compactWhenAbbreviated("en", 312.45)).toEqual({});
    expect(money("en", 312.45).replaceAll(/\s/gu, " ")).toBe("THB 312.45");
  });

  it("reads the locale's own compact form", () => {
    expect(compactWhenAbbreviated("ja", 31234)).toHaveProperty("notation", "compact");
    expect(compactWhenAbbreviated("ja", 3123)).toEqual({});
  });

  it("takes a locale list", () => {
    expect(compactWhenAbbreviated(["en-GB", "en"], 5_000_000)).toHaveProperty("notation");
  });
});

describe("enDash", () => {
  it("turns a hyphen mark into an en dash", () => {
    expect(joinRange("en", "3", "5", { separator: enDash })).toBe("3–5");
    expect(enDash("-")).toBe("–");
  });

  it("keeps a mark that is not a hyphen", () => {
    expect(enDash("～")).toBe("～");
    expect(enDash(" ~ ")).toBe(" ~ ");
    expect(joinRange("ja", "3", "5", { separator: enDash })).toBe("3～5");
  });
});
