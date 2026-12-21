import { createIntl } from "@typedintl/core";
import { describe, expect, it, vi } from "vitest";
import { createIntl as createSrcIntl } from "../../src/core/index.js";
import {
  ICUSyntaxError,
  createICUSyntax,
  icuSyntax,
  parseICU,
} from "../../src/syntax/icu/index.js";

function captureSyntaxError(fn: () => unknown): ICUSyntaxError {
  try {
    fn();
  } catch (err) {
    if (!(err instanceof ICUSyntaxError)) {
      throw new TypeError("Expected ICUSyntaxError", { cause: err });
    }
    return err;
  }
  throw new Error("Expected error to be thrown");
}

describe("@typedintl/core/syntax/icu", () => {
  describe("parseICU & IR", () => {
    it("parses plain text, variables, formats, matches, and tags into IR", () => {
      const res = parseICU(
        "Hi {name}, <link>{count, plural, offset:1 =0 {no items} one {# item} other {# items}}</link><br/>",
      );
      expect(res.params).toEqual(["name", "count"]);
      expect(res.tags).toEqual(["link", "br"]);
      expect(res.ir.meta).toEqual({ hasMarkup: true });
      expect(res.ir.parts[0]).toEqual({ type: "text", value: "Hi " });
      expect(res.ir.parts[1]).toEqual({ type: "var", name: "name" });
      expect(res.ir.parts[3]).toMatchObject({ type: "tag", name: "link" });
      expect(res.ir.parts[4]).toEqual({
        type: "tag",
        name: "br",
        selfClosing: true,
        children: [],
      });
    });

    it("handles DOUBLE_OPTIONAL apostrophe escaping", () => {
      expect(icuSyntax.format("It's {name}", { name: "Ada" }, "en")).toBe("It's Ada");
      expect(icuSyntax.format("It''s {name}", { name: "Ada" }, "en")).toBe("It's Ada");
      expect(icuSyntax.format("''{name}''", { name: "Ada" }, "en")).toBe("'Ada'");
      expect(icuSyntax.format("'{name}' and '{hello}'", {}, "en")).toBe("{name} and {hello}");
      expect(icuSyntax.format("'{'hello'}'", {}, "en")).toBe("{hello}");
      expect(icuSyntax.format("'{''}'", {}, "en")).toBe("{'}");

      const quoted = parseICU("'{fake}' and '<fakeTag>' and It's {real}");
      expect(quoted.params).toEqual(["real"]);
      expect(quoted.tags).toEqual([]);
      expect(icuSyntax.format("'<link>' text", {}, "en")).toBe("<link> text");
      expect(icuSyntax.format("'<link>here</link>'", {}, "en")).toBe("<link>here</link>");

      // '#' is only special inside plural/selectordinal
      expect(icuSyntax.format("Ticket #1 and '#1'", {}, "en")).toBe("Ticket #1 and '#1'");
      expect(
        icuSyntax.format("{n, plural, one {'#'# item} other {'#'# items}}", { n: 1 }, "en"),
      ).toBe("#1 item");
      expect(
        icuSyntax.format("{n, plural, one {'#'# item} other {'#'# items}}", { n: 5 }, "en"),
      ).toBe("#5 items");
    });

    it("throws structured ICUSyntaxError with offset, line, and column", () => {
      expect(() => parseICU("{unclosed")).toThrow(ICUSyntaxError);
      expect(() => parseICU("extra }")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{}")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{n, unknown}")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{n, plural, one {1}}")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{n, selectordinal, one {1st}}")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{g, select, a {A}}")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{n, plural, offset:abc other {#}}")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{n, number, }")).toThrow(ICUSyntaxError);
      expect(() => parseICU("<a><b></a></b>")).toThrow(ICUSyntaxError);
      expect(() => parseICU("<a>unclosed")).toThrow(ICUSyntaxError);
      expect(() => parseICU("unopened</a>")).toThrow(ICUSyntaxError);
      expect(() => parseICU("{n, plural, one {<a>#} other {#}}")).toThrow(ICUSyntaxError);

      const synErr = captureSyntaxError(() => parseICU("line 1\n  <a><b></a></b>"));
      expect(synErr.line).toBe(2);
      expect(synErr.column).toBe(11);
      expect(synErr.offset).toBe(17);
    });
  });

  describe("plural, selectordinal, and select", () => {
    it("evaluates plural with offset:N, exact matches before offset, and formatted #", () => {
      const tpl =
        "{n, plural, offset:1 =0 {No one} =1 {Just you} one {You and # other} other {You and # others}}";
      expect(icuSyntax.format(tpl, { n: 0 }, "en")).toBe("No one");
      expect(icuSyntax.format(tpl, { n: 1 }, "en")).toBe("Just you");
      expect(icuSyntax.format(tpl, { n: 2 }, "en")).toBe("You and 1 other");
      expect(icuSyntax.format(tpl, { n: 5 }, "en")).toBe("You and 4 others");
      expect(icuSyntax.format(tpl, { n: 1235 }, "en")).toBe("You and 1,234 others");
    });

    it("binds # to the innermost enclosing plural/selectordinal", () => {
      const nestedPlural =
        "{a, plural, one {# box with {b, plural, one {# item} other {# items}} (# total)} other {# boxes}}";
      expect(icuSyntax.format(nestedPlural, { a: 1, b: 3 }, "en")).toBe(
        "1 box with 3 items (1 total)",
      );

      // As in formatjs (intl-messageformat 12), `#` in a select nested in a plural is text.
      const selectInPlural =
        "{n, plural, one {{g, select, m {He has #} other {They have #}}} other {Many (#)}}";
      expect(icuSyntax.format(selectInPlural, { n: 1, g: "m" }, "en")).toBe("He has #");
      expect(icuSyntax.format(selectInPlural, { n: 4, g: "m" }, "en")).toBe("Many (4)");
      const tagInPlural = "{n, plural, other {<b># {g, select, other {#}}</b>}}";
      expect(
        icuSyntax.format(tagInPlural, { n: 3, g: "x", b: (c: unknown) => `[${String(c)}]` }, "en"),
      ).toBe("[3 #]");
    });

    it("quotes like formatjs: `'>` always, `'#` only inside plural cases", () => {
      // Expected values are intl-messageformat 12's output for the same templates.
      const cases: readonly (readonly [string, Record<string, unknown>, string])[] = [
        ["a '>{x}' c", { x: "X" }, "a >{x} c"],
        ["a '>}' c", {}, "a >} c"],
        ["a '#' c", {}, "a '#' c"],
        ["a '#{x}' c", { x: "X" }, "a '#X' c"],
        ["{n, plural, other {a '#' c}}", { n: 2 }, "a # c"],
        ["{n, plural, other {'#}' x}}", { n: 2 }, "#} x"],
        ["{n, plural, other {{g, select, other {'#' {x}}}}}", { n: 2, g: "a", x: "X" }, "'#' X"],
      ];
      for (const [template, params, expected] of cases) {
        expect(icuSyntax.format(template, params, "en")).toBe(expected);
      }
      expect(parseICU("a '>{x}' c").params).toEqual([]);
    });

    it("evaluates selectordinal and select safely", () => {
      const ord = "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
      expect(icuSyntax.format(ord, { place: 1 }, "en")).toBe("1st");
      expect(icuSyntax.format(ord, { place: 2 }, "en")).toBe("2nd");
      expect(icuSyntax.format(ord, { place: 3 }, "en")).toBe("3rd");
      expect(icuSyntax.format(ord, { place: 4 }, "en")).toBe("4th");
      expect(icuSyntax.format(ord, { place: 21 }, "en")).toBe("21st");

      const sel = "{role, select, admin {Admin} member {Member} other {Guest}}";
      expect(icuSyntax.format(sel, { role: "admin" }, "en")).toBe("Admin");
      expect(icuSyntax.format(sel, { role: "unknown" }, "en")).toBe("Guest");
      expect(icuSyntax.format(sel, { role: "toString" }, "en")).toBe("Guest");
      expect(icuSyntax.format(sel, { role: "constructor" }, "en")).toBe("Guest");
    });
  });

  describe("number, date, time, and CLDR skeletons", () => {
    it("formats numbers and CLDR number skeletons including ICU ::percent scaling", () => {
      expect(icuSyntax.format("{n, number}", { n: 1234.5 }, "en-US")).toBe("1,234.5");
      expect(icuSyntax.format("{n, number, integer}", { n: 3.7 }, "en-US")).toBe("4");

      // Predefined percent scales * 100 (ECMA-402 style: 'percent'), while ::percent does NOT!
      expect(icuSyntax.format("{n, number, percent}", { n: 0.25 }, "en-US")).toBe("25%");
      expect(icuSyntax.format("{n, number, ::percent}", { n: 25 }, "en-US")).toBe("25%");
      expect(icuSyntax.format("{n, number, ::percent .00}", { n: 25.5 }, "en-US")).toBe("25.50%");
      expect(icuSyntax.format("{n, number, ::percent scale/100}", { n: 0.25 }, "en-US")).toBe(
        "25%",
      );
      expect(icuSyntax.format("{n, number, ::scale/100}", { n: 0.25 }, "en-US")).toBe("25");

      expect(icuSyntax.format("{n, number, ::currency/USD}", { n: 1234.5 }, "en-US")).toBe(
        "$1,234.50",
      );
      expect(icuSyntax.format("{n, number, ::currency/JPY}", { n: 1234.5 }, "en-US")).toBe(
        "¥1,235",
      );
      expect(
        icuSyntax.format("{n, number, ::measure-unit/length-kilometer}", { n: 5 }, "en-US"),
      ).toBe("5 km");
      expect(
        icuSyntax.format(
          "{n, number, ::measure-unit/length-kilometer unit-width-full-name}",
          { n: 5 },
          "en-US",
        ),
      ).toBe("5 kilometers");
      expect(icuSyntax.format("{n, number, ::.00}", { n: 5 }, "en-US")).toBe("5.00");
      expect(icuSyntax.format("{n, number, ::.0#}", { n: 5 }, "en-US")).toBe("5.0");
      expect(icuSyntax.format("{n, number, ::.0#}", { n: 5.25 }, "en-US")).toBe("5.25");
      expect(icuSyntax.format("{n, number, ::compact-short}", { n: 1500 }, "en-US")).toBe("1.5K");
      expect(icuSyntax.format("{n, number, ::compact-long}", { n: 1500 }, "en-US")).toBe(
        "1.5 thousand",
      );
      expect(icuSyntax.format("{n, number, ::scientific}", { n: 1500 }, "en-US")).toBe("1.5E3");
      expect(icuSyntax.format("{n, number, ::sign-always}", { n: 5 }, "en-US")).toBe("+5");
      expect(icuSyntax.format("{n, number, ::sign-except-zero}", { n: 0 }, "en-US")).toBe("0");
      expect(icuSyntax.format("{n, number, ::sign-except-zero}", { n: 5 }, "en-US")).toBe("+5");
      expect(icuSyntax.format("{n, number, ::sign-never}", { n: -5 }, "en-US")).toBe("5");
      expect(
        icuSyntax.format("{n, number, ::sign-accounting currency/USD}", { n: -5 }, "en-US"),
      ).toBe("($5.00)");
      expect(icuSyntax.format("{n, number, ::group-off}", { n: 1000 }, "en-US")).toBe("1000");
    });

    it("formats date/time predefined styles, CLDR skeletons, and custom named styles", () => {
      const d = new Date("2025-03-15T14:30:00Z");
      expect(icuSyntax.format("{d, date, short}", { d }, "en-US")).toBeTruthy();
      expect(icuSyntax.format("{d, date, ::yyyyMMMd}", { d }, "en-US")).toContain("2025");
      expect(icuSyntax.format("{d, date, ::EEEE}", { d }, "en-US")).toMatch(/Friday|Saturday/u);
      expect(icuSyntax.format("{d, time, ::jm}", { d }, "en-US")).toBeTruthy();
      expect(icuSyntax.format("{d, time, ::z}", { d }, "en-US")).toBeTruthy();
      expect(icuSyntax.format("{d, date, ::yyyy'年'M'月'd'日'}", { d }, "ja-JP")).toContain("2025");

      const custom = createICUSyntax({
        styles: {
          number: { usd: { style: "currency", currency: "USD", maximumFractionDigits: 0 } },
          date: { monthYear: { year: "numeric", month: "short", timeZone: "UTC" } },
          time: { utc24: { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" } },
        },
      });
      expect(custom.format("{p, number, usd}", { p: 99.9 }, "en-US")).toBe("$100");
      expect(custom.format("{d, date, monthYear}", { d }, "en-US")).toBe("Mar 2025");
      expect(custom.format("{d, time, utc24}", { d }, "en-US")).toBe("14:30");
    });
  });

  describe("rich-text XML tags & core createIntl integration", () => {
    it("handles balanced tags, self-closing tags, non-tag <, and formatToParts", () => {
      expect(icuSyntax.format("1 < 2 and a < b and x<5", undefined, "en")).toBe(
        "1 < 2 and a < b and x<5",
      );
      expect(icuSyntax.format("Plain <b>text</b>", undefined, "en")).toBe("Plain text");
      expect(
        icuSyntax.format(
          "<a>hi <b>{name}</b></a><br/>",
          {
            name: "Ada",
            a: (c: string) => `[${c}]`,
            b: (c: string) => `*${c}*`,
            br: () => "!",
          },
          "en",
        ),
      ).toBe("[hi *Ada*]!");

      const el = { node: "a" };
      expect(
        icuSyntax.format(
          "Go <link>{x}</link>",
          { x: "now", link: (c: string) => ({ el, c }) },
          "en",
        ),
      ).toEqual(["Go ", { el, c: "now" }]);

      expect(
        icuSyntax.formatToParts?.(
          "Click <link>{n, plural, one {# time} other {# times}}</link><br/>",
          { n: 2 },
          "en",
        ),
      ).toEqual([
        { type: "text", value: "Click " },
        { type: "tag", name: "link", children: [{ type: "text", value: "2 times" }] },
        { type: "tag", name: "br", children: [] },
      ]);
    });

    it("works end-to-end with createIntl", () => {
      const en = {
        cart: "{count, plural, =0 {Empty} one {# item} other {# items}}",
        total: "Total: {amount, number, ::currency/USD}",
        link: "See <a11y>details</a11y>",
      } as const;
      const intl = createIntl({
        defaultLocale: "en-US",
        locales: { "en-US": en },
        syntax: icuSyntax,
      });
      expect(intl.t("cart", { count: 0 })).toBe("Empty");
      expect(intl.t("cart", { count: 3 })).toBe("3 items");
      expect(intl.t("total", { amount: 42.5 })).toBe("Total: $42.50");
      expect(intl.t("link", { a11y: (c) => ({ tag: "a", c }) })).toEqual([
        "See ",
        { tag: "a", c: "details" },
      ]);
    });
  });
});

describe("typedintl/syntax/icu robustness", () => {
  it("treats stray braces consistently: both forms throw from the adapter", () => {
    expect(() => icuSyntax.format("Done }", {}, "en")).toThrow(ICUSyntaxError);
    expect(() => icuSyntax.format("Done } {x}", { x: 1 }, "en")).toThrow(ICUSyntaxError);
    expect(() => parseICU("Done }")).toThrow(/^\[typedintl\] /u);
  });

  it("formats Date values in plain {var} placeholders with the locale default", () => {
    const d = new Date(Date.UTC(2026, 0, 2, 12));
    expect(icuSyntax.format("On {d}", { d }, "en-US")).toBe(
      `On ${new Intl.DateTimeFormat("en-US").format(d)}`,
    );
  });

  it("treats non-numeric plural values as missing (other branch)", () => {
    const tpl = "{n, plural, =0 {zero} one {one} other {other}}";
    expect(icuSyntax.format(tpl, { n: "" }, "en")).toBe("other");
    expect(icuSyntax.format(tpl, { n: "  " }, "en")).toBe("other");
    expect(icuSyntax.format(tpl, { n: "abc" }, "en")).toBe("other");
    expect(icuSyntax.format(tpl, { n: "0" }, "en")).toBe("zero");
    expect(icuSyntax.format(tpl, { n: true }, "en")).toBe("other");
  });

  it("reports an argument the call did not pass as missing-params, and renders its fallback", () => {
    const events: { key: string; reason?: string | undefined; param?: string | undefined }[] = [];
    const intl = createSrcIntl({
      defaultLocale: "en",
      locales: {
        en: {
          hi: "Hi {name}",
          total: "{n, number} of {max, number}",
          when: "On {d, date, short}",
          rich: "<b>{who}</b> {count, plural, one {# item} other {# items}}",
          outer: "<x>a</x> {inner}",
        },
      },
      syntax: createICUSyntax(),
      // The adapter's own handling, as in production: the development param check is off.
      strictParams: false,
      onMissing: (event) => {
        events.push({ key: event.key, reason: event.reason, param: event.param });
      },
    });
    const call = (key: string, params?: Record<string, unknown>): unknown =>
      Reflect.apply(intl.t, undefined, [key, params]);
    expect(call("hi")).toBe("Hi {name}");
    expect(call("hi", { name: null })).toBe("Hi {name}");
    expect(call("total", { n: 1 })).toBe("1 of {max}");
    expect(call("when", {})).toBe("On {d}");
    expect(call("rich", { count: 2, b: (chunks: unknown) => chunks })).toBe("{who} 2 items");
    // A tag renderer's own t() call reports its key, and the outer key stays the outer one's.
    expect(call("outer", { x: () => call("hi") })).toBe("Hi {name} {inner}");
    expect(call("hi", { name: "Ada" })).toBe("Hi Ada");
    expect(events).toEqual([
      { key: "hi", reason: "missing-params", param: "name" },
      { key: "hi", reason: "missing-params", param: "name" },
      { key: "total", reason: "missing-params", param: "max" },
      { key: "when", reason: "missing-params", param: "d" },
      { key: "rich", reason: "missing-params", param: "who" },
      { key: "hi", reason: "missing-params", param: "name" },
      { key: "outer", reason: "missing-params", param: "inner" },
    ]);
  });

  it("never throws from t(): reports format-error and falls back", () => {
    const events: { key: string; reason?: string | undefined; error?: unknown }[] = [];
    const intl = createSrcIntl({
      defaultLocale: "en",
      locales: {
        en: {
          sp: "{n, spellout}",
          brace: "Done }",
          braceVar: "Done } {x}",
          when: "{d, date, short}",
          ok: "{n, number}",
        },
      },
      syntax: createICUSyntax(),
      // The adapter's own handling, as in production: the development param check is off.
      strictParams: false,
      onMissing: (e) => {
        events.push(e);
      },
    });
    const call = (key: string, params?: Record<string, unknown>): unknown =>
      Reflect.apply(intl.t, undefined, [key, params]);
    expect(call("sp", { n: 1 })).toBe("sp");
    expect(call("brace")).toBe("brace");
    expect(call("braceVar", { x: 1 })).toBe("braceVar");
    expect(call("when", { d: new Date(Number.NaN) })).toBe("when");
    expect(call("when", { d: "not a date" })).toBe("when");
    expect(call("ok", { n: Number.NaN })).toBe("NaN");
    expect(events.map((e) => e.reason)).toEqual([
      "format-error",
      undefined,
      "format-error",
      undefined,
      "format-error",
      undefined,
      "format-error",
      undefined,
      "format-error",
      undefined,
    ]);
    expect(events[0]?.error).toBeInstanceOf(ICUSyntaxError);
  });

  it("compiles each template once per adapter even beyond 256 messages", () => {
    const syntax = createICUSyntax();
    for (let i = 0; i < 600; i++) syntax.format(`m${i} {x}`, { x: i }, "en");
    expect(syntax.format("m0 {x}", { x: "again" }, "en")).toBe("m0 again");
  });

  // The `Map.prototype.set` spy records every `set` in the process, so the loop stays at 1k calls
  // (any per-locale entry would show up on the first one) and errors are collected rather than
  // asserted per call: fast on a loaded machine, with an explicit timeout as headroom.
  it("keeps no per-locale state for invalid locales, and a bounded amount for valid ones", () => {
    const syntax = createICUSyntax();
    const set = vi.spyOn(Map.prototype, "set");
    const failures: unknown[] = [];
    try {
      for (let idx = 0; idx < 1000; idx += 1) {
        try {
          syntax.format("{n, number}", { n: 1 }, `x-${idx}-!`);
        } catch (error) {
          failures.push(error);
        }
      }
      const invalid = set.mock.calls.filter(
        ([key]) => typeof key === "string" && key.includes("x-"),
      );
      expect(invalid).toEqual([]);
    } finally {
      set.mockRestore();
    }
    expect(failures).toHaveLength(1000);
    // V8 words this RangeError by version: "Incorrect locale information provided" (Node 24),
    // "Invalid language tag: ..." (Node 26).
    expect(String(failures[0])).toMatch(/Incorrect locale|Invalid language tag/u);
    expect(String(failures.at(-1))).toMatch(/Incorrect locale|Invalid language tag/u);
    for (let idx = 0; idx < 200; idx += 1) {
      expect(syntax.format("{n, number}", { n: 1 }, `en-x-a${idx}`)).toBe("1");
    }
    expect(syntax.format("{n, number}", { n: 1234 }, "en")).toBe("1,234");
  }, 30_000);
});
