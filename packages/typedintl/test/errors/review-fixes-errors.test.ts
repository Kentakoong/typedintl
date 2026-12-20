import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createIntl, simpleSyntax } from "../../src/core/index.js";
import * as Errors from "../../src/errors/index.js";
import * as Forms from "../../src/forms/index.js";
import { createI18nextSyntax, i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const { createErrorResolver, structuredCodeAdapter } = Errors;
const { applyRHFApiErrors, encodeError, formatError } = Forms;

describe("wire params keep their types", () => {
  it("does not render string ids as grouped numbers; ICU plurals accept numeric strings", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          errors: {
            order: { missing: "Order {orderId} not found" },
            cart: { items: "{count, plural, one {# item} other {# items}} left" },
          },
        },
      },
      syntax: icuSyntax,
    });
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    expect(
      resolver.resolve({ code: "order.missing", params: { orderId: "1234567" } }).message,
    ).toBe("Order 1234567 not found");
    expect(resolver.resolve({ code: "cart.items", params: { count: "2" } }).message).toBe(
      "2 items left",
    );
    expect(icuSyntax.format("{n, number}", { n: "1500" }, "en")).toBe("1,500");
    expect(Errors.bytes("1536", "en", {})).toBe("1.5 kB");
  });
});

describe("simple syntax keeps unclosed tags in place", () => {
  it("formats stray and unclosed tags as literal text in order", () => {
    expect(simpleSyntax.format("x <br> y", {}, "en")).toBe("x <br> y");
    expect(simpleSyntax.format("<b>hello", {}, "en")).toBe("<b>hello");
    expect(simpleSyntax.format("a <i>b <b>c</i> d", {}, "en")).toBe("a <i>b <b>c</i> d");
    expect(
      simpleSyntax.format("<b>{x}</b> <i>y", { x: 1, b: (c: unknown) => `[${String(c)}]` }, "en"),
    ).toBe("[1] <i>y");
    expect(simpleSyntax.formatToParts?.("x <br> y", {}, "en")).toEqual([
      { type: "text", value: "x " },
      { type: "text", value: "<br>" },
      { type: "text", value: " y" },
    ]);
  });
});

describe("i18next with non-BCP 47 locale keys", () => {
  it("never throws from t() when Intl.PluralRules rejects the locale", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => {
      warn.mockRestore();
    });
    const missing: unknown[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: { item_one: "{{count}} item", item_other: "{{count}} items" },
        en_US: { item_one: "{{count}} thing", item_other: "{{count}} things" },
      },
      syntax: i18nextSyntax,
      onMissing: (event) => {
        missing.push(event.reason);
      },
    });
    void intl.setLocale("en_US");
    expect(() => intl.t("item", { count: 2 })).not.toThrow();
    // Plural rules read the malformed tag as English, so its own catalog renders.
    expect(intl.t("item", { count: 2 })).toBe("2 things");
    expect(missing).not.toContain("format-error");
    // `i18nextSyntax` is the shared adapter; `createI18nextSyntax` makes one with its own cache.
    const own = createI18nextSyntax({ cacheSize: 0 });
    expect(own).not.toBe(i18nextSyntax);
    expect(own.id).toBe("i18next");
    expect(own.format("{{n, number}}", { n: 1234.5 }, "en")).toBe("1,234.5");
  });
});

describe("forms namespace", () => {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { errors: { auth: { taken: "Already taken" } }, plain: { code: "Plain" } } },
  });

  it("applyRHFApiErrors / formatError try errors.<code> then <code>", () => {
    const calls: unknown[][] = [];
    applyRHFApiErrors(
      (...args: unknown[]) => {
        calls.push(args);
      },
      { fields: [{ path: "email", code: "auth.taken" }] },
      { t: intl.t, has: intl.has },
    );
    expect(calls[0]).toEqual(["email", { type: "auth.taken", message: "Already taken" }]);
    // TanStack stores the raw record; formatting happens at display time.
    expect(formatError({ code: "auth.taken" }, intl.t, { has: intl.has })).toBe("Already taken");
    expect(formatError({ code: "plain.code" }, intl.t)).toBe("Plain");
    expect(formatError({ code: "auth.taken" }, intl.t, { namespace: "" })).toBe("auth.taken");
  });

  it("exports one name per function, and path helpers from forms and errors", () => {
    expect(Object.keys(Forms)).not.toContain("typedIntlError");
    expect(Object.keys(Forms)).not.toContain("applyApiErrorsRHF");
    expect(Object.keys(Forms)).not.toContain("applyApiErrors");
    for (const mod of [Forms, Errors]) {
      expect(mod.formatPath(["a", 0, "b"], "bracket")).toBe("a[0].b");
      expect(mod.toDotPath(["a", 0])).toBe("a.0");
      expect(mod.toBracketPath(["a", 0])).toBe("a[0]");
    }
  });

  it("encodeError drops own __proto__ keys instead of swapping the prototype", () => {
    const params: unknown = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON-parsed params from the wire
    const encoded = encodeError({ code: "x", params: params as Record<string, unknown> });
    expect(encoded.endsWith('["x",{"ok":1}]')).toBe(true);
  });
});
