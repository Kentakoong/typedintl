import { describe, expect, it } from "vitest";
import { createIntl, messagesOf } from "../../src/core/index.js";

const en = {
  plain: "Welcome",
  greeting: "Hello {name}!",
  rich: "Read <b>terms</b>",
  status: { ok: "OK", "404": "Not found {path}" },
  nested: { deep: { title: "Deep {x}" } },
  // oxlint-disable-next-line unicorn/no-thenable -- A message keyed `then` is the case under test
  then: "Then",
  only: { en: "English" },
} as const;

describe("messagesOf", () => {
  const events: unknown[] = [];
  const intl = createIntl({
    defaultLocale: "en",
    locale: "de",
    locales: { en, de: { plain: "Willkommen", nested: { deep: { title: "Tief {x}" } } } },
    onMissing: (event) => {
      events.push(event);
    },
  });
  const m = messagesOf(intl.t);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Probing paths outside the catalog type
  const loose = m as unknown as Record<string, (...args: unknown[]) => unknown>;

  it("formats like t(), with the same fallbacks and reports", () => {
    expect(m.plain()).toBe("Willkommen");
    expect(m.nested.deep.title({ x: "1" })).toBe("Tief 1");
    events.length = 0;
    expect(m.greeting({ name: "Ada" })).toBe("Hello Ada!");
    expect(events).toEqual([{ locale: "de", key: "greeting", fallbackLocale: "en" }]);
    expect(m.rich({ b: (children) => `*${children}*` })).toBe("Read *terms*");
    expect(loose["missing"]?.()).toBe("missing");
  });

  it("calls flat string maps like t.match", () => {
    expect(m.status("ok")).toBe(intl.t.match("status", "ok"));
    expect(m.status("404", { path: "/x" })).toBe("Not found /x");
    expect(m.status.ok()).toBe("OK");
  });

  it("follows the active locale and scopes", async () => {
    await intl.setLocale("en");
    expect(m.plain()).toBe("Welcome");
    expect(messagesOf(intl.t.scope("nested")).deep.title({ x: "2" })).toBe("Deep 2");
    await intl.setLocale("de");
  });

  it("is never a thenable and ignores symbol keys", async () => {
    expect(Reflect.get(m, "then")).toBeUndefined();
    expect(Reflect.get(m.nested, "then")).toBeUndefined();
    expect(Reflect.get(m, Symbol.iterator)).toBeUndefined();
    // Resolving a promise with the view must not call it as a thenable.
    await expect(Promise.resolve(m)).resolves.toBe(m);
    expect(intl.t("then")).toBe("Then");
  });

  it("reuses nodes per path", () => {
    expect(m.nested).toBe(m.nested);
    expect(m.nested.deep).toBe(m.nested.deep);
  });

  it("never reaches the prototype chain", () => {
    expect(loose["__proto__"]?.()).toBe("__proto__");
    expect(loose["constructor"]?.()).toBe("constructor");
    expect(loose["toString"]).toBeUndefined();
  });

  it('is never converted to a key string such as "plain.toString"', () => {
    for (const node of [m, m.plain, m.nested.deep]) {
      expect(Reflect.get(node, "toString")).toBeUndefined();
      expect(Reflect.get(node, "valueOf")).toBeUndefined();
      expect(Reflect.get(node, Symbol.toPrimitive)).toBeUndefined();
    }
    expect(() => String(m.plain)).toThrow(TypeError);
    expect(() => String(m.nested.deep)).toThrow(TypeError);
    expect(m.plain()).toBe("Willkommen");
  });
});
