import { isObj, isSafeTree } from "@typedintl/shared";
import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";

const parsed = (text: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(text);
  if (!isObj(value)) throw new Error("not an object");
  return value;
};

describe("isSafeTree", () => {
  it("rejects unsafe keys at any depth and ignores arrays", () => {
    expect(isSafeTree({ a: { b: "x" }, list: [{ __proto__: 1 }] })).toBe(true);
    expect(isSafeTree(parsed('{"a":{"__proto__":{"x":1}}}'))).toBe(false);
    expect(isSafeTree({ a: { constructor: "x" } })).toBe(false);
    expect(isSafeTree({ prototype: "x" })).toBe(false);
  });
});

describe("loading a catalog into an empty slot", () => {
  it("stores a safe catalog without copying it and translates from it", async () => {
    const de = { hi: "Hallo", nested: { title: "Titel" } };
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi", nested: { title: "Title" } }, de: undefined },
      load: () => de,
    });
    await intl.setLocale("de");
    expect(intl.t("hi")).toBe("Hallo");
    expect(intl.t("nested.title")).toBe("Titel");
    expect(de).toEqual({ hi: "Hallo", nested: { title: "Titel" } });
  });

  it("still copies, without the unsafe keys, a catalog that has them", async () => {
    const de = parsed(
      '{"hi":"Hallo","__proto__":{"polluted":"yes"},"x":{"constructor":"c","ok":"OK"}}',
    );
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi", x: { ok: "ok" } }, de: undefined },
      load: () => de,
    });
    await intl.setLocale("de");
    expect(intl.t("hi")).toBe("Hallo");
    expect(intl.t("x.ok")).toBe("OK");
    // Not a key of the catalog type: called untyped, as fast-paths.test.ts does.
    expect(Reflect.apply(intl.t, undefined, ["x.constructor"])).toBe("x.constructor");
    const probe: Record<string, unknown> = {};
    expect(probe["polluted"]).toBeUndefined();
  });

  it("merges a namespace into a loaded locale without touching either input", async () => {
    const base = { home: { title: "Start" } };
    const settings = { title: "Einstellungen" };
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { home: { title: "Home" }, settings: { title: "Settings" } }, de: undefined },
      load: (_locale, namespace) => (namespace === "settings" ? settings : base),
    });
    await intl.setLocale("de");
    await intl.loadNamespace("settings");
    expect(intl.t("home.title")).toBe("Start");
    expect(intl.t("settings.title")).toBe("Einstellungen");
    expect(base).toEqual({ home: { title: "Start" } });
  });
});
