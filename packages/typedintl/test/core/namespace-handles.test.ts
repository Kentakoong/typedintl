import { describe, expect, it, vi } from "vitest";
import { defineI18n, defineMessages } from "../../src/core/index.js";
import { defineNamespace, namespaces } from "../../src/namespace/index.js";

describe("namespace handles", () => {
  it("a defineMessages handle (no plugin) formats its words in every locale", async () => {
    const greet = defineMessages({ hello: "Hello {name}" });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    const tDe = await i18n.intl.loadNamespace(greet, "de");
    expect(tDe("hello", { name: "Ada" })).toBe("Hello Ada");
  });

  it("a namespace scoped from a scoped translator is that namespace's own (not below the scope)", async () => {
    const page = defineMessages({ title: "Page", card: { label: "Card" } });
    const common = defineMessages({ hello: "Hello {name}" });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    await i18n.intl.loadNamespace(page);
    await i18n.intl.loadNamespace(common);
    const t = i18n.intl.t.scope(page);
    expect(t.scope(common)("hello", { name: "Ada" })).toBe("Hello Ada");
    expect(i18n.intl.t.scope(page, "card").scope(common)("hello", { name: "Ada" })).toBe(
      "Hello Ada",
    );
    expect(t.scope(common).scope(page, "card")("label")).toBe("Card");
    // A name is still relative to the scope.
    expect(t.scope("card")("label")).toBe("Card");
    expect(i18n.intl.t.scope(common).scope(common)).toBe(i18n.intl.t.scope(common));
  });

  it("warns once (in development) when another locale asks a namespace that has only its default words", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const greet = defineMessages({ hello: "Hello {name}" });
      const bye = defineMessages({ bye: "Bye" });
      const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
      await i18n.intl.loadNamespace(greet, "en");
      expect(warn).not.toHaveBeenCalled();
      await i18n.intl.loadNamespace(greet, "de");
      await i18n.intl.setLocale("de");
      await i18n.intl.loadNamespace(bye);
      expect(i18n.intl.t.scope(bye)("bye")).toBe("Bye");
      expect(warn).toHaveBeenCalledOnce();
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/only its "en" words.*"de".*plugin/su);
      // One locale: nothing else to render.
      const single = defineI18n({ load: namespaces(), locales: ["en"] });
      await single.intl.loadNamespace(greet);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it("defining the same revision again (another module graph) keeps what was loaded", async () => {
    let loads = 0;
    const loaders = {
      en: () => Promise.resolve({ default: { hi: "Hi" } }),
      de: () => {
        loads++;
        return Promise.resolve({ default: { hi: "Hallo" } });
      },
    };
    const first = defineNamespace("test:revision", loaders, "r1");
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    const t = await i18n.intl.loadNamespace(first, "de");
    expect(t("hi")).toBe("Hallo");
    // Next.js evaluates the definition once per graph: the same files, the same revision.
    const second = defineNamespace("test:revision", { ...loaders }, "r1");
    const again = await i18n.intl.loadNamespace(second, "de");
    expect(again("hi")).toBe("Hallo");
    expect(loads).toBe(1);
  });
});
