// oxlint-disable unicorn/no-thenable -- Catalog keys named `then` are the case under test
import { describe, expect, it } from "vitest";
import { createIntl, defaultWords, defineI18n, defineMessages } from "../../src/core/index.js";
import { loadWithWords, namespaces } from "../../src/namespace/index.js";
import { namespaceModules } from "../helpers/namespaces.js";

/** Settles `promise`, or reports that it never did (a thenable that never calls back). */
const settle = (promise: Promise<unknown>): Promise<unknown> =>
  Promise.race([
    promise,
    new Promise((resolve) => {
      setTimeout(() => {
        resolve("never settled");
      }, 50);
    }),
  ]);

// A catalog key named `then` holds a string or an object, never a function: a promise adopts a
// value only when its `then` is callable, so loaded catalogs and namespaces are not thenables.
describe("a catalog key named then", () => {
  it("loads through `load`, as a plain catalog and as a module", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { then: "Then" }, th: undefined, de: undefined },
      load: (locale) =>
        Promise.resolve(
          locale === "th"
            ? { then: "แล้ว", nested: { then: "ต่อ" } }
            : // A JSON module with named exports per key (as Vite serves one).
              { default: { then: "Dann" }, then: "Dann", [Symbol.toStringTag]: "Module" },
        ),
    });
    await expect(settle(intl.setLocale("th"))).resolves.toBeUndefined();
    expect(intl.t("then")).toBe("แล้ว");
    await expect(settle(intl.setLocale("de"))).resolves.toBeUndefined();
    expect(intl.t("then")).toBe("Dann");
  });

  it("loads as a namespace, and resolves the namespace's translator", async () => {
    const modules = namespaceModules();
    const steps = modules.namespace("steps", {
      en: { then: "Then", next: { then: "And then" } },
      th: { then: "แล้ว", next: { then: "แล้วก็" } },
    });
    const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
    const view = await settle(i18n.preload("th", { namespaces: [steps] }));
    expect(view).not.toBe("never settled");
    const t = await settle(i18n.intl.loadNamespace(steps, "th"));
    expect(typeof t).toBe("function");
    expect(i18n.forLocale("th").t.scope(steps)("next.then")).toBe("แล้วก็");
    await expect(settle(loadWithWords(() => Promise.resolve({ default: steps })))).resolves.toEqual(
      {
        default: steps,
      },
    );
  });

  it("keeps a handle and its words out of promise adoption", async () => {
    const handle = defineMessages({ then: "Then", nested: { then: "Next" } });
    await expect(settle(Promise.resolve(handle))).resolves.toBe(handle);
    const words = defaultWords(handle);
    await expect(settle(Promise.resolve(words))).resolves.toBe(words);
  });

  // `t.map(key, cb)` hands the callback one formatter per field: a field named `then` made the
  // item a thenable, so resolving a promise with it (an async callback returning it) never settled.
  it("is left out of `t.map` items, so an item is never a thenable", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { steps: [{ title: "First", then: "Next" }] } },
    });
    const items = await settle(Promise.all(intl.t.map("steps", (item) => Promise.resolve(item))));
    expect(items).not.toBe("never settled");
    const [item] = intl.t.map("steps", (entry) => entry);
    expect(Reflect.get(item ?? {}, "then")).toBeUndefined();
    expect(item?.title()).toBe("First");
    expect(Reflect.apply(intl.t, undefined, ["steps.0.then"])).toBe("Next");
  });
});
