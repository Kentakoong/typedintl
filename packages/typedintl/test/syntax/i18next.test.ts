import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { createTestIntl } from "../../src/testing/index.js";

describe("@typedintl/core/syntax/i18next", () => {
  it("interpolates {{var}} placeholders including whitespace, zero, empty string, and repeats", () => {
    const syntax = i18nextSyntax;
    expect(syntax.id).toBe("i18next");
    expect(syntax.format("Hello {{name}}!", { name: "Ada" }, "en")).toBe("Hello Ada!");
    expect(syntax.format("Hello {{ name }} #{{ count }}", { name: "Grace", count: 0 }, "en")).toBe(
      "Hello Grace #0",
    );
    expect(syntax.format("{{x}} + {{x}} = '{{empty}}'", { x: 2, empty: "" }, "en")).toBe(
      "2 + 2 = ''",
    );
    expect(syntax.format("Hello {{name}}, {single}, {{   }}", {}, "en")).toBe(
      "Hello {{name}}, {single}, {{   }}",
    );
    expect(syntax.format("Plain text", undefined, "en")).toBe("Plain text");
  });

  it("resolves English plurals including optional _zero and _other fallback", () => {
    const en = {
      items_zero: "No items",
      items_one: "{{count}} item",
      items_other: "{{count}} items",
      cats_one: "One cat",
      cats_other: "{{count}} cats",
      plain: "Static {{count}}",
    };

    const intl = createTestIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: i18nextSyntax,
    });

    const tDyn = intl.t as (key: string, params?: Record<string, unknown>) => string;
    expect(tDyn("items", { count: 0 })).toBe("No items");
    expect(tDyn("items", { count: 1 })).toBe("1 item");
    expect(tDyn("items", { count: 5 })).toBe("5 items");

    // Without _zero, count: 0 falls back to CLDR category ("other")
    expect(tDyn("cats", { count: 0 })).toBe("0 cats");
    expect(tDyn("cats", { count: 1 })).toBe("One cat");

    // Non-pluralized key with count falls back to original key
    expect(tDyn("plain", { count: 3 })).toBe("Static 3");
    // Missing count does not pluralize
    expect(tDyn("plain", { count: "many" })).toBe("Static many");
  });

  it("resolves plurals across en, th, ar, and ru locales", () => {
    const locales = {
      en: {
        nested: {
          msg_one: "{{count}} message",
          msg_other: "{{count}} messages",
        },
      },
      th: {
        nested: {
          msg_other: "{{count}} ข้อความ",
        },
      },
      ar: {
        nested: {
          msg_zero: "لا رسائل",
          msg_one: "رسالة واحدة",
          msg_two: "رسالتان",
          msg_few: "{{count}} رسائل",
          msg_many: "{{count}} رسالة",
          msg_other: "{{count}} رسالة أخرى",
        },
      },
      ru: {
        nested: {
          msg_one: "{{count}} сообщение",
          msg_few: "{{count}} сообщения",
          msg_many: "{{count}} сообщений",
          msg_other: "{{count}} сообщения (др.)",
        },
      },
    };

    const intl = createIntl({
      defaultLocale: "en",
      locales,
      syntax: i18nextSyntax,
    });
    const tDyn = intl.t as (key: string, params?: Record<string, unknown>) => string;

    expect(tDyn("nested.msg", { count: 1 })).toBe("1 message");
    expect(tDyn("nested.msg", { count: 2 })).toBe("2 messages");

    return intl
      .setLocale("th")
      .then(() => {
        expect(tDyn("nested.msg", { count: 0 })).toBe("0 ข้อความ");
        expect(tDyn("nested.msg", { count: 1 })).toBe("1 ข้อความ");
        return intl.setLocale("ar");
      })
      .then(() => {
        expect(tDyn("nested.msg", { count: 0 })).toBe("لا رسائل");
        expect(tDyn("nested.msg", { count: 1 })).toBe("رسالة واحدة");
        expect(tDyn("nested.msg", { count: 2 })).toBe("رسالتان");
        expect(tDyn("nested.msg", { count: 3 })).toBe("3 رسائل");
        expect(tDyn("nested.msg", { count: 11 })).toBe("11 رسالة");
        expect(tDyn("nested.msg", { count: 100 })).toBe("100 رسالة أخرى");
        return intl.setLocale("ru");
      })
      .then(() => {
        expect(tDyn("nested.msg", { count: 1 })).toBe("1 сообщение");
        expect(tDyn("nested.msg", { count: 2 })).toBe("2 сообщения");
        expect(tDyn("nested.msg", { count: 5 })).toBe("5 сообщений");
        expect(tDyn("nested.msg", { count: 1.5 })).toBe("1.5 сообщения (др.)");
        return undefined;
      });
  });

  it("caches Intl.PluralRules instances per locale and falls back to _other", () => {
    const spy = vi.spyOn(Intl, "PluralRules");
    const syntax = i18nextSyntax;
    const target = "k_other";
    const has = (k: string) => k === target;

    // PluralRules are cached module-wide (shared with the ICU adapter), so use locales no earlier
    // test in this file has touched.
    expect(syntax.resolveKey?.("k", "uk", { count: 2 }, has)).toBe("k_other");
    expect(syntax.resolveKey?.("k", "uk", { count: 5 }, has)).toBe("k_other");
    expect(i18nextSyntax.resolveKey?.("k", "uk", { count: 3 }, has)).toBe("k_other");
    expect(syntax.resolveKey?.("k", "sv", { count: 1 }, has)).toBe("k_other");
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("supports fallbackLocale when active locale lacks plural key", () => {
    const intl = createTestIntl({
      defaultLocale: "th",
      fallbackLocale: "en",
      locales: {
        th: {},
        en: { items_one: "1 item", items_other: "{{count}} items" },
      },
      syntax: i18nextSyntax,
    });
    const tDyn = intl.t as (key: string, params?: Record<string, unknown>) => string;
    expect(tDyn("items", { count: 2 })).toBe("2 items");
    expect(intl.missing).toEqual([{ locale: "th", key: "items", fallbackLocale: "en" }]);
  });

  it("has() finds plural base keys like t() does", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: { item_one: "{{count}} item", item_other: "{{count}} items", plain: "Plain" },
        th: { item_other: "{{count}} ชิ้น" },
      },
      syntax: i18nextSyntax,
    });
    expect(intl.has("item")).toBe(true);
    expect(intl.has("item", "th")).toBe(true);
    expect(intl.has("plain")).toBe(true);
    expect(intl.has("nope")).toBe(false);
    expect(intl.has("plain_one")).toBe(false);
  });

  it("names a formatted placeholder by the text before its comma and formats it", () => {
    const syntax = i18nextSyntax;
    const date = new Date(Date.UTC(2026, 0, 2, 3, 4));
    expect(syntax.format("{{count, number}} pts", { count: 1234.5 }, "en")).toBe("1,234.5 pts");
    expect(syntax.format("{{ n , number(minimumFractionDigits: 2) }}", { n: 3 }, "de")).toBe(
      "3,00",
    );
    expect(syntax.format("{{price, currency(EUR)}}", { price: 9.5 }, "en")).toBe("€9.50");
    expect(syntax.format("{{price, currency(currency: USD)}}", { price: 9.5 }, "en")).toBe("$9.50");
    expect(syntax.format("{{price, currency}}", { price: 9.5 }, "en")).toBe("9.5");
    expect(
      syntax.format("{{d, datetime(dateStyle: medium)}}", { d: date }, "en", { timeZone: "UTC" }),
    ).toBe("Jan 2, 2026");
    expect(
      syntax.format("{{d, datetime(timeStyle: short)}}", { d: date }, "en", {
        timeZone: "Asia/Bangkok",
      }),
    ).toBe("10:04 AM");
    // Unknown formats and unformattable values stay as they are.
    expect(syntax.format("{{x, uppercase}} {{y, number}}", { x: "a", y: "b" }, "en")).toBe("a b");
    expect(syntax.format("{{missing, number}}", { other: 1 }, "en")).toBe("{{missing, number}}");
  });

  it("reports an invalid format option as a format error and falls back", () => {
    const intl = createTestIntl({
      defaultLocale: "en",
      locales: { en: { price: "{{p, currency(NOPE!)}}" } },
      syntax: i18nextSyntax,
    });
    expect(intl.t("price", { p: 1 })).toBe("price");
    expect(intl.missing[0]?.reason).toBe("format-error");
  });

  it("selects _ordinal_ keys with ordinal: true", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          place_ordinal_one: "{{count}}st",
          place_ordinal_two: "{{count}}nd",
          place_ordinal_few: "{{count}}rd",
          place_ordinal_other: "{{count}}th",
        },
        th: { place_ordinal_other: "ที่ {{count}}" },
      },
      syntax: i18nextSyntax,
    });
    expect([1, 2, 3, 4, 11, 22].map((count) => intl.t("place", { count, ordinal: true }))).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "22nd",
    ]);
    expect(intl.has("place")).toBe(true);
    void intl.setLocale("th");
    expect(intl.t("place", { count: 2, ordinal: true })).toBe("ที่ 2");
  });

  it("formats datetime placeholders in the instance's timeZone", () => {
    const en = { at: "{{d, datetime(timeStyle: short)}}" } as const;
    const d = new Date(Date.UTC(2026, 0, 2, 3, 4));
    const utc = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: i18nextSyntax,
      timeZone: "UTC",
    });
    const tokyo = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: i18nextSyntax,
      timeZone: "Asia/Tokyo",
    });
    expect(utc.t("at", { d })).toBe("3:04 AM");
    expect(tokyo.t("at", { d })).toBe("12:04 PM");
  });
});
