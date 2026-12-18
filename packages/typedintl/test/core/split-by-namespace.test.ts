import { describe, expect, it } from "vitest";
import { defineI18n, lazyMessages } from "../../src/core/index.js";
import { splitCatalog, splitCatalogByNamespace, splitNamespaces } from "../../src/split/index.js";

type Contract = {
  readonly pages: { readonly home: { readonly title: string; readonly hello: string } };
  readonly common: { readonly ok: string; readonly cancel: string };
};

/** A module as a bundler returns it, recording each load. */
const moduleOf = (calls: string[], name: string, catalog: object) => (): Promise<unknown> => {
  calls.push(name);
  return Promise.resolve({ default: catalog, [Symbol.toStringTag]: "Module" });
};

function app(freeze?: boolean) {
  const calls: string[] = [];
  const en = splitCatalogByNamespace(
    "en",
    [
      ["pages.home", moduleOf(calls, "en:pages.home", { title: "Home", hello: "Hi {name}" })],
      ["common", moduleOf(calls, "en:common", { ok: "OK", cancel: "Cancel" })],
      // A second module of one namespace (another package's) merges after the first.
      ["common", moduleOf(calls, "en:common#2", { cancel: "Dismiss" })],
    ],
    { freeze },
  );
  const th = splitCatalogByNamespace("th", [
    ["pages.home", moduleOf(calls, "th:pages.home", { title: "หน้าแรก" })],
  ]);
  const i18n = defineI18n({
    locales: ["en", "th"],
    messages: lazyMessages<Contract>(),
    load: splitNamespaces({
      en: () => Promise.resolve({ default: en }),
      th: () => Promise.resolve({ default: th }),
    }),
  });
  return { calls, i18n };
}

describe("splitCatalogByNamespace", () => {
  it("loads only the named namespaces and their fallbacks, as splitCatalog does", async () => {
    const { calls, i18n } = app();
    const th = await i18n.preload("th", { namespaces: ["pages.home"] });
    expect(calls.toSorted()).toEqual(["en:pages.home", "th:pages.home"]);
    expect(th.t("pages.home.title")).toBe("หน้าแรก");
    expect(th.t("pages.home.hello", { name: "Ada" })).toBe("Hi Ada");
  });

  it("modules of one namespace merge in order", async () => {
    const { calls, i18n } = app();
    const en = await i18n.preload("en", { namespaces: ["common"] });
    expect(calls).toEqual(["en:common", "en:common#2"]);
    expect(en.t("common.ok")).toBe("OK");
    expect(en.t("common.cancel")).toBe("Dismiss");
  });
});

describe("freeze", () => {
  it("deep-freezes what each module exports when it loads, and messages still format", async () => {
    const catalog = { title: "Home", hello: "Hi {name}", list: [{ label: "x" }] };
    const loaded = { default: catalog, other: { nested: {} } };
    const index = splitCatalogByNamespace("en", [["pages.home", () => Promise.resolve(loaded)]], {
      freeze: true,
    });
    const i18n = defineI18n({
      locales: ["en"],
      messages: lazyMessages<Contract>(),
      load: splitNamespaces({ en: () => Promise.resolve({ default: index }) }),
    });
    expect(Object.isFrozen(catalog)).toBe(false);
    const en = await i18n.preload("en", { namespaces: ["pages.home"] });
    expect(en.t("pages.home.hello", { name: "Ada" })).toBe("Hi Ada");
    for (const object of [catalog, catalog.list, catalog.list[0], loaded.other.nested]) {
      expect(Object.isFrozen(object)).toBe(true);
    }
    // The module object itself is not frozen: a module namespace's exports are live bindings.
    expect(Object.isFrozen(loaded)).toBe(false);
  });

  it("freezes a real module's exports without touching its namespace object", async () => {
    const modules = {
      "./fixtures/split-freeze/en.ts": () => import("../fixtures/split-freeze/en.js"),
    };
    const catalog = splitCatalog(modules, {
      pattern: "fixtures/{namespace}/{locale}.ts",
      freeze: true,
    });
    const i18n = defineI18n({
      locales: ["en"],
      messages: lazyMessages<{ readonly "split-freeze": { readonly title: string } }>(),
      load: splitNamespaces({ en: () => Promise.resolve({ default: catalog }) }),
    });
    const en = await i18n.preload("en", { namespaces: ["split-freeze"] });
    expect(en.t("split-freeze.title")).toBe("Home");
    const mod = await import("../fixtures/split-freeze/en.js");
    expect(Object.isFrozen(mod.default.nested.items[0])).toBe(true);
    expect(Object.isFrozen(mod.extra)).toBe(true);
    expect(() => {
      (mod.default.nested as { items: unknown[] }).items.push({ label: "Two" });
    }).toThrow(TypeError);
  });

  it("is off by default, and leaves class instances alone", async () => {
    class Box {
      value = 1;
    }
    const catalog = { title: "Home", box: new Box() };
    const index = splitCatalogByNamespace("en", [
      ["pages.home", () => Promise.resolve({ default: catalog })],
    ]);
    const frozen = splitCatalogByNamespace(
      "en",
      [["pages.home", () => Promise.resolve({ default: { title: "x", box: catalog.box } })]],
      { freeze: true },
    );
    for (const source of [index, frozen]) {
      const i18n = defineI18n({
        locales: ["en"],
        messages: lazyMessages<Contract>(),
        load: splitNamespaces({ en: () => Promise.resolve({ default: source }) }),
      });
      // oxlint-disable-next-line no-await-in-loop -- Two sources, in order.
      await i18n.preload("en", { namespaces: ["pages.home"] });
    }
    expect(Object.isFrozen(catalog)).toBe(false);
    expect(Object.isFrozen(catalog.box)).toBe(false);
  });
});
