import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { selectPlural } from "../../src/intl/index.js";
import { createNumberMemo, memoGet, memoSet } from "../../src/intl/plural.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";

/** Small counts (memoized), their edges, and values that must bypass the memo. */
const VALUES = [
  ...Array.from({ length: 1100 }, (_, index) => index),
  -0,
  -1,
  -2,
  0.5,
  1.5,
  2.25,
  1023.5,
  1e21,
  12_345,
  Number.NaN,
  Number.POSITIVE_INFINITY,
];
const LOCALES = ["en", "fr", "ar", "ru", "pl", "cy", "ja"];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("selectPlural", () => {
  it("matches Intl.PluralRules#select for cardinal and ordinal rules", () => {
    for (const locale of LOCALES) {
      for (const type of ["cardinal", "ordinal"] as const) {
        const rules = new Intl.PluralRules(locale, { type });
        // Twice: the second pass reads the memo.
        for (let pass = 0; pass < 2; pass++) {
          for (const value of VALUES) {
            expect(selectPlural(locale, value, type)).toBe(rules.select(value));
          }
        }
      }
    }
  });

  it("defaults to cardinal rules", () => {
    expect(selectPlural("en", 2)).toBe("other");
    expect(selectPlural("en", 2, "ordinal")).toBe("two");
  });

  it("calls select once per locale, type and count", () => {
    const select = vi.spyOn(Intl.PluralRules.prototype, "select");
    for (let round = 0; round < 50; round++) {
      selectPlural("en-GB", 3);
      selectPlural("en-GB", 3, "ordinal");
      // Large counts and fractions are memoized too (in the Map past the dense range).
      selectPlural("en-GB", 1_000_000);
      selectPlural("en-GB", 1.5);
    }
    expect(select).toHaveBeenCalledTimes(4);
    // `-0` is never memoized (a Map key `-0` is `0`, and `Intl.NumberFormat` formats it as "-0").
    selectPlural("en-GB", -0);
    selectPlural("en-GB", -0);
    expect(select).toHaveBeenCalledTimes(6);
  });

  it("bounds the sparse memo at 4096 numbers by default, keeping the dense range", () => {
    const memo = createNumberMemo();
    expect(memo.limit).toBe(4096);
    for (let value = 0; value < 20_000; value++) memoSet(memo, value + 0.5, String(value));
    for (let value = 0; value < 1024; value++) memoSet(memo, value, String(value));
    expect(memo.sparse.size).toBeLessThanOrEqual(4096);
    expect(memo.dense).toHaveLength(1024);
    expect(memoGet(memo, 19_999.5)).toBe("19999");
    expect(memoGet(memo, 7)).toBe("7");
  });

  it("reads a locale tag Intl cannot read as English, like the getters", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(selectPlural("en_US", 1)).toBe("one");
      expect(selectPlural("en_US", 2)).toBe("other");
      expect(selectPlural("not a locale", 2, "ordinal")).toBe("two");
    } finally {
      warn.mockRestore();
    }
  });
});

const format = (
  syntax: ReturnType<typeof createICUSyntax>,
  template: string,
  params: Record<string, unknown>,
  locale: string,
): unknown => syntax.format(template, params, locale);

const EXACT: Readonly<Record<number, string>> = { 0: "none", 1: "only you", 1500: "exactly 1500" };

describe("ICU plural memo", () => {
  it("formats # and {n} like Intl.NumberFormat, including -0 and non-Latin digits", () => {
    const syntax = createICUSyntax();
    for (const locale of ["en", "de", "ar-EG", "hi-IN-u-nu-deva", "fr"]) {
      const number = new Intl.NumberFormat(locale);
      for (let pass = 0; pass < 2; pass++) {
        for (const value of VALUES) {
          const expected = number.format(value);
          expect(format(syntax, "{n, plural, other {#}}", { n: value }, locale)).toBe(
            Number.isNaN(value) ? "#" : expected,
          );
          expect(format(syntax, "n={n}", { n: value }, locale)).toBe(`n=${expected}`);
        }
      }
    }
  });

  it("picks exact =n cases before the plural category, with and without offset", () => {
    const syntax = createICUSyntax();
    const template =
      "{n, plural, offset:1 =0 {none} =1 {only you} =1500 {exactly 1500} one {you and # other} other {you and # others}}";
    const rules = new Intl.PluralRules("en");
    for (const value of VALUES) {
      if (Number.isNaN(value)) continue;
      const exact = EXACT[value];
      const adjusted = value - 1;
      const text = new Intl.NumberFormat("en").format(adjusted);
      const expected =
        exact ??
        (rules.select(adjusted) === "one" ? `you and ${text} other` : `you and ${text} others`);
      expect(format(syntax, template, { n: value }, "en")).toBe(expected);
    }
    expect(format(syntax, template, { n: 1500 }, "en")).toBe("exactly 1500");
  });

  it("memoizes per locale: each locale keeps its own categories and digits", () => {
    const syntax = createICUSyntax();
    const template = "{n, plural, one {one #} few {few #} many {many #} other {other #}}";
    expect(format(syntax, template, { n: 2 }, "en")).toBe("other 2");
    expect(format(syntax, template, { n: 2 }, "ru")).toBe("few 2");
    expect(format(syntax, template, { n: 2 }, "ar-EG")).toBe("other ٢");
    expect(format(syntax, template, { n: 2 }, "en")).toBe("other 2");
    expect(format(syntax, "{n, selectordinal, two {#nd} other {#th}}", { n: 2 }, "en")).toBe("2nd");
  });

  it("memoSize bounds the memo without changing output; 0 turns it off", () => {
    const template = "{n, plural, one {# item} other {# items}}";
    const rules = new Intl.PluralRules("en");
    const text = (value: number): string =>
      `${new Intl.NumberFormat("en").format(value)} ${rules.select(value) === "one" ? "item" : "items"}`;
    for (const memoSize of [0, 2, Number.POSITIVE_INFINITY]) {
      const syntax = createICUSyntax({ memoSize });
      for (let pass = 0; pass < 2; pass++) {
        for (const value of [1, 5000, 5001, 5002, 1.5, 2.5, 1e9]) {
          expect(format(syntax, template, { n: value }, "en")).toBe(text(value));
        }
      }
    }
    const select = vi.spyOn(Intl.PluralRules.prototype, "select");
    const off = createICUSyntax({ memoSize: 0 });
    // `0` turns every memo off, the dense 0-1023 range included.
    for (let round = 0; round < 5; round++) format(off, template, { n: 7 }, "en-NZ");
    expect(select).toHaveBeenCalledTimes(5);
  });

  it("calls Intl select and format once per small count", () => {
    const select = vi.spyOn(Intl.PluralRules.prototype, "select");
    // `format` is an accessor returning a bound function: count its reads.
    const numberProto: { readonly format: unknown } = Intl.NumberFormat.prototype;
    const formatNumber = vi.spyOn(numberProto, "format", "get");
    const syntax = createICUSyntax();
    for (let round = 0; round < 50; round++) {
      format(syntax, "{n, plural, one {# item} other {# items}}", { n: 7 }, "en-AU");
    }
    expect(select).toHaveBeenCalledTimes(1);
    expect(formatNumber).toHaveBeenCalledTimes(1);
  });
});

describe("t.match lookup", () => {
  const intl = createIntl({
    defaultLocale: "en",
    locales: {
      en: {
        status: { ok: "OK {who}", "404": "Not found", constructor: "Own" },
        "flat.ok": "Flat OK",
        flat: { ok: "Nested OK", no: "Nested no" },
        deep: { a: { b: { one: "Deep one", "x.y": "unused" }, "b.one": "Mixed" } },
        "deep.a": { b: { one: "Flat parent" } },
        list: ["zero", "one"],
        "dot.ted": "Joined",
        dot: { ted: "Nested joined", "ted.x": "X" },
      },
      de: { status: { ok: "Gut {who}" } },
    },
  });
  type Loose = ((key: string, params?: object) => unknown) & {
    match: (key: string, value: string | number, params?: object) => unknown;
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Probing arbitrary keys
  const t = intl.t as unknown as Loose;
  const pairs: readonly [string, string | number][] = [
    ["status", "ok"],
    ["status", 404],
    ["status", "404"],
    ["status", "missing"],
    ["status", "constructor"],
    ["status", "__proto__"],
    ["status", "toString"],
    ["flat", "ok"],
    ["flat", "no"],
    ["deep.a.b", "one"],
    ["deep.a", "b.one"],
    ["deep", "a.b.one"],
    ["list", 1],
    ["list", "01"],
    ["list", "length"],
    ["dot", "ted"],
    ["dot", "ted.x"],
    ["dot", 1.5],
    ["", "status"],
    ["nope", "ok"],
  ];

  it("returns exactly what t() returns for the joined key", () => {
    for (const locale of ["en", "de"] as const) {
      void intl.setLocale(locale);
      for (const [key, value] of pairs) {
        expect(t.match(key, value, { who: "Ada" })).toBe(t(`${key}.${value}`, { who: "Ada" }));
      }
    }
    void intl.setLocale("en");
    expect(t.match("flat", "ok")).toBe("Flat OK");
    expect(t.match("deep.a.b", "one")).toBe("Deep one");
    expect(t.match("status", 404)).toBe("Not found");
  });

  it("reports the joined key for misses and fallbacks", () => {
    const events: unknown[] = [];
    const reporting = createIntl({
      defaultLocale: "en",
      locale: "de",
      locales: { en: { a: { b: "B", c: "C" } }, de: { a: { b: "Bé" } } },
      onMissing: (event) => {
        events.push(event);
      },
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Probing arbitrary keys
    const rt = reporting.t as unknown as Loose;
    expect(rt.match("a", "b")).toBe("Bé");
    expect(rt.match("a", "c")).toBe("C");
    expect(rt.match("a", "d")).toBe("a.d");
    expect(events).toEqual([
      { locale: "de", key: "a.c", fallbackLocale: "en" },
      { locale: "de", key: "a.d" },
    ]);
  });
});
