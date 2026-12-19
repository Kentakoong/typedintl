import { describe, expect, it, vi } from "vitest";
import { defaultWords, defineI18n, defineMessages, type Namespace } from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { inBrowser, namespaceModules } from "../helpers/namespaces.js";

describe("defaultWords(namespace)", () => {
  it("reads the words a handle carries (no plugin), synchronously and frozen", () => {
    const errors = defineMessages({ fatal: { title: "Something broke" } });
    const words = defaultWords(errors);
    expect(words.fatal.title).toBe("Something broke");
    expect(Object.isFrozen(words)).toBe(true);
    expect(Object.isFrozen(words.fatal)).toBe(true);
  });

  it("reads a plugin handle's words once the default locale loaded them, and says so before", async () => {
    const modules = namespaceModules();
    const errors = modules.namespace("errors", {
      en: { fatal: "Something broke" },
      th: { fatal: "มีบางอย่างผิดพลาด" },
    });
    // A browser instance: `th` is complete, so its load leaves `en` out.
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    expect(() => defaultWords(errors)).toThrow(
      `"${modules.id("errors")}" has not loaded its default locale`,
    );
    // Another locale's words are not the default's.
    await i18n.preload("th", { namespaces: [errors] });
    expect(() => defaultWords(errors)).toThrow("has not loaded");
    await i18n.preload("en", { namespaces: [errors] });
    expect(defaultWords(errors)).toEqual({ fatal: "Something broke" });
  });

  it("refuses a value that is not a namespace", () => {
    const words: unknown = { fatal: "x" };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A value outside the types, as plain JavaScript may pass
    expect(() => defaultWords(words as Namespace)).toThrow(TypeError);
  });
});

describe("loaded words are frozen in development", () => {
  it("a server's requests share loaded words that none can change", async () => {
    const modules = namespaceModules();
    const words = { title: "หน้าแรก", list: { first: "หนึ่ง" } };
    const home = modules.namespace("home", {
      en: { title: "Home", list: { first: "One" } },
      th: words,
    });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    await i18n.preload("th", { namespaces: [home] });
    expect(Object.isFrozen(words)).toBe(true);
    expect(Object.isFrozen(words.list)).toBe(true);
    expect(Reflect.set(words.list, "first", "changed")).toBe(false);
    expect(() => Object.assign(words.list, { first: "changed" })).toThrow(TypeError);
    expect(i18n.forLocale("th").t.scope(home)("list.first")).toBe("หนึ่ง");
  });

  it("production leaves them as they are (no walk per load)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const modules = namespaceModules();
      const words = { title: "หน้าแรก", list: { first: "หนึ่ง" } };
      const home = modules.namespace("home", {
        en: { title: "Home", list: { first: "One" } },
        th: words,
      });
      const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
      await i18n.preload("th", { namespaces: [home] });
      expect(Object.isFrozen(words)).toBe(false);
      expect(i18n.forLocale("th").t.scope(home)("list.first")).toBe("หนึ่ง");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
