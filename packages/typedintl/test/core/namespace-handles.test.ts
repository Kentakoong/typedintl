import { describe, expect, it } from "vitest";
import { defineI18n, defineMessages } from "../../src/core/index.js";
import { defineNamespace, namespaces } from "../../src/namespace/index.js";

describe("namespace handles", () => {
  it("a defineMessages handle (no plugin) formats its words in every locale", async () => {
    const greet = defineMessages({ hello: "Hello {name}" });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    const tDe = await i18n.intl.loadNamespace(greet, "de");
    expect(tDe("hello", { name: "Ada" })).toBe("Hello Ada");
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
