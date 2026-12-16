import { describe, expect, it } from "vitest";
import { coveredByExactCases, localePluralCategories } from "../../src/check/plural-categories.js";

describe("localePluralCategories", () => {
  it("finds the categories that match a finite set of whole numbers", () => {
    expect(localePluralCategories("en", "cardinal").exact.get("one")).toEqual([1]);
    expect(localePluralCategories("ar", "cardinal").exact.get("zero")).toEqual([0]);
    expect(localePluralCategories("ar", "cardinal").exact.get("two")).toEqual([2]);
    expect(localePluralCategories("it", "ordinal").exact.get("many")).toEqual([8, 11, 80, 800]);
  });

  it("leaves out categories with fractions or repeating numbers", () => {
    // French `one` takes 0, 1 and 1.5; Russian `one` 1, 21, 31, …; Arabic `few` 3-10, 103-110.
    expect(localePluralCategories("fr", "cardinal").exact.has("one")).toBe(false);
    expect(localePluralCategories("ru", "cardinal").exact.has("one")).toBe(false);
    expect(localePluralCategories("ar", "cardinal").exact.has("few")).toBe(false);
    expect(localePluralCategories("en", "ordinal").exact.has("one")).toBe(false);
    expect(localePluralCategories("en", "cardinal").exact.has("other")).toBe(false);
  });

  it("is computed once per locale and type", () => {
    expect(localePluralCategories("de", "cardinal")).toBe(localePluralCategories("de", "cardinal"));
  });

  it("needs every number of the category to have its exact case, after the offset", () => {
    const en = localePluralCategories("en", "cardinal");
    expect(coveredByExactCases(en, "one", new Set(["=1", "other"]), 0)).toBe(true);
    expect(coveredByExactCases(en, "one", new Set(["=1", "other"]), 1)).toBe(false);
    expect(coveredByExactCases(en, "one", new Set(["=0", "=2", "other"]), 1)).toBe(true);
    expect(coveredByExactCases(en, "other", new Set(["=1"]), 0)).toBe(false);
    const italian = localePluralCategories("it", "ordinal");
    expect(coveredByExactCases(italian, "many", new Set(["=8", "=11", "=80"]), 0)).toBe(false);
  });
});
