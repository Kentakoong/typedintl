import { describe, expect, it } from "vitest";
import { createICUSyntax } from "../../src/syntax/icu/index.js";

const icu = createICUSyntax();
const BIG = 12_345_678_901_234_567_892n;
const digits = (value: bigint, locale: string): string =>
  new Intl.NumberFormat(locale).format(value);
const format = (template: string, params: Record<string, unknown>, locale = "en"): unknown =>
  icu.format(template, params, locale);

describe("ICU bigint params", () => {
  it("formats {n} and {n, number…} exactly", () => {
    expect(format("{n}", { n: BIG })).toBe("12,345,678,901,234,567,892");
    expect(format("{n, number}", { n: BIG })).toBe("12,345,678,901,234,567,892");
    expect(format("{n, number, ::currency/USD}", { n: BIG })).toBe(
      "$12,345,678,901,234,567,892.00",
    );
    expect(format("{n, number, percent}", { n: 5n })).toBe("500%");
    expect(format("{n, number, ::percent}", { n: 5n })).toBe("5%");
    // A scaling skeleton falls back to a number (scaled exactly only within the safe range).
    expect(format("{n, number, ::scale/100}", { n: 5n })).toBe("500");
    expect(format("{n}", { n: 7n }, "ar-EG")).toBe("٧");
  });

  it("keeps # and =n exact and picks the category from the trailing digits", () => {
    const items = "{n, plural, =5 {exact} one {# one} few {# few} other {# other}}";
    expect(format(items, { n: 5n }, "ru")).toBe("exact");
    expect(format(items, { n: BIG }, "ru")).toBe(`${digits(BIG, "ru")} few`);
    expect(format(items, { n: BIG + 9n }, "ru")).toBe(`${digits(BIG + 9n, "ru")} one`);
    expect(format(items, { n: 2n }, "en")).toBe("2 other");
    expect(format("{n, plural, offset:1 other {# more}}", { n: BIG }, "en")).toBe(
      "12,345,678,901,234,567,891 more",
    );
    // French "many" is for whole millions, which only the last six digits (and size) decide.
    const fr = "{n, plural, one {# un} many {# many} other {# autre}}";
    expect(format(fr, { n: 3_000_000_000_000_000_000n }, "fr")).toBe(
      `${digits(3_000_000_000_000_000_000n, "fr")} many`,
    );
    expect(format("{n, selectordinal, two {#nd} other {#th}}", { n: BIG }, "en")).toBe(
      "12,345,678,901,234,567,892nd",
    );
  });
});
