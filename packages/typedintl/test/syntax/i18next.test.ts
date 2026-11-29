import { describe, expect, it, vi } from "vitest";
import { createIntl, createTestIntl } from "../../src/core/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";

describe("typedintl/syntax/i18next", () => {
  it("interpolates {{var}} placeholders including whitespace, zero, empty string, and repeats", () => {
    const syntax = i18nextSyntax();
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
      syntax: i18nextSyntax(),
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
      syntax: i18nextSyntax(),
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
    const syntax = i18nextSyntax();
    const target = "k_other";
    const has = (k: string) => k === target;

    // PluralRules are cached module-wide (shared with the ICU adapter), so use locales no earlier
    // test in this file has touched.
    expect(syntax.resolveKey?.("k", "uk", { count: 2 }, has)).toBe("k_other");
    expect(syntax.resolveKey?.("k", "uk", { count: 5 }, has)).toBe("k_other");
    expect(i18nextSyntax().resolveKey?.("k", "uk", { count: 3 }, has)).toBe("k_other");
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
      syntax: i18nextSyntax(),
    });
    const tDyn = intl.t as (key: string, params?: Record<string, unknown>) => string;
    expect(tDyn("items", { count: 2 })).toBe("2 items");
    expect(intl.missing).toEqual([{ locale: "th", key: "items", fallbackLocale: "en" }]);
  });
});
