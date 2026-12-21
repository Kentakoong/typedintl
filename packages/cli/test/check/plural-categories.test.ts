import { describe, expect, it } from "vitest";
import {
  baselineCategories,
  baselineLanguages,
  coveredByExactCases,
  localePluralCategories,
  probePluralRules,
} from "../../src/check/plural-categories.js";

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

const rules = (categories: string[], select: (n: number) => string) => ({
  resolvedOptions: () => ({ pluralCategories: categories }),
  select,
});
const one = (n: number): string => (n === 1 ? "one" : "other");

describe("probePluralRules against the frozen baseline", () => {
  it("requires the categories the runtime and the baseline share, and accepts either's", () => {
    // Vietnamese had only `other` in the baseline; newer data adds `one`.
    const vi = probePluralRules(rules(["one", "other"], one), "vi-VN", "cardinal");
    expect(vi.required).toEqual(["other"]);
    expect(vi.accepted).toEqual(["one", "other"]);
    // Galician: `one, other` in the baseline, `many` added by newer data.
    const gl = probePluralRules(rules(["one", "many", "other"], one), "gl", "cardinal");
    expect(gl.required).toEqual(["one", "other"]);
    expect(gl.accepted).toEqual(["one", "many", "other"]);
    // A runtime with no more than the baseline gives the baseline.
    const older = probePluralRules(
      rules(["other"], () => "other"),
      "vi",
      "cardinal",
    );
    expect(older.required).toEqual(["other"]);
    expect(older.accepted).toEqual(["other"]);
  });

  it("accepts a baseline category the runtime dropped, and does not demand it", () => {
    // Ordinal Spanish `other` only in the baseline; a runtime with `few` too is accepted either way.
    const en = probePluralRules(rules(["one", "other"], one), "en", "ordinal");
    expect(en.required).toEqual(["one", "other"]);
    expect(en.accepted).toEqual(["one", "other", "two", "few"]);
  });

  it("requires `one` besides `other` for a language the baseline lacks", () => {
    const unknown = probePluralRules(rules(["one", "many", "other"], one), "zzz", "cardinal");
    expect(unknown.required).toEqual(["one", "other"]);
    expect(unknown.accepted).toEqual(["one", "many", "other"]);
    const other = probePluralRules(
      rules(["other"], () => "other"),
      "zzz",
      "cardinal",
    );
    expect(other.required).toEqual(["other"]);
  });

  it("keeps a language with only `other` in the baseline requiring `other`", () => {
    const ja = probePluralRules(rules(["one", "other"], one), "ja", "cardinal");
    expect(ja.required).toEqual(["other"]);
  });
});

describe("the frozen baseline", () => {
  it("is in the running Node's data: a runtime may add categories, never drop one", () => {
    const dropped: string[] = [];
    for (const language of baselineLanguages()) {
      for (const type of ["cardinal", "ordinal"] as const) {
        const base = baselineCategories(language, type) ?? [];
        const runtime: readonly string[] = new Intl.PluralRules(language, {
          type,
        }).resolvedOptions().pluralCategories;
        for (const category of base) {
          if (!runtime.includes(category)) dropped.push(`${type}:${language}:${category}`);
        }
      }
    }
    expect(dropped).toEqual([]);
  });

  it("holds the categories Node 22 reports for a few well-known languages", () => {
    expect(baselineCategories("en", "ordinal")).toEqual(["one", "two", "few", "other"]);
    expect(baselineCategories("ar", "cardinal")).toEqual([
      "zero",
      "one",
      "two",
      "few",
      "many",
      "other",
    ]);
    expect(baselineCategories("gl", "cardinal")).toEqual(["one", "other"]);
    expect(baselineCategories("ja", "ordinal")).toEqual(["other"]);
    expect(baselineCategories("zzz", "cardinal")).toBeUndefined();
  });
});
