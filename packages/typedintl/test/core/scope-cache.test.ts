import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";

const en = {
  pages: {
    courses: { "[courseId]": { edit: { save: "Save {name}", title: "Edit", form: { ok: "OK" } } } },
  },
} as const;
const th = { pages: { courses: { "[courseId]": { edit: { save: "บันทึก {name}" } } } } };

/** Past the shared memo bound (`DEFAULT_CACHE_SIZE`, 4096). */
const PAST_BOUND = 4200;

describe("scoped translators", () => {
  it("are reused per namespace and still follow locale switches and loads", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en, th: undefined },
      load: () => Promise.resolve(th),
    });
    const scoped = intl.t.scope("pages.courses.[courseId].edit");
    expect(intl.t.scope("pages.courses.[courseId].edit")).toBe(scoped);
    expect(scoped.scope("form")).toBe(scoped.scope("form"));
    expect(scoped.scope("form")("ok")).toBe("OK");
    expect(scoped("save", { name: "A" })).toBe("Save A");
    await intl.setLocale("th");
    expect(scoped("save", { name: "A" })).toBe("บันทึก A");
    // Falls back per key, through the memoized joined key.
    expect(scoped("title")).toBe("Edit");
  });

  it("stay correct past the joined-key and scope memo bounds", () => {
    const keys: Record<string, string> = {};
    for (let index = 0; index < PAST_BOUND; index++) keys[`k${index}`] = `v${index}`;
    // Wide on purpose: keys and namespaces are built at runtime.
    const catalog: Record<string, unknown> = { ns: keys };
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const scoped = intl.t.scope("ns");
    const call = (key: string): unknown => Reflect.apply(scoped, undefined, [key]);
    for (let round = 0; round < 2; round++) {
      for (let index = 0; index < PAST_BOUND; index++) {
        expect(call(`k${index}`)).toBe(`v${index}`);
      }
    }
    for (let index = 0; index < PAST_BOUND; index++) intl.t.scope(`ns${index}`);
    expect(call("k7")).toBe("v7");
    expect(Reflect.apply(intl.t.scope("ns"), undefined, ["k9"])).toBe("v9");
  });
});

describe("t.has", () => {
  it("answers for keys relative to its namespace, through the fallback chain", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      fallbackLocale: "en",
      locales: { en, th: undefined },
      load: () => Promise.resolve(th),
    });
    const edit = intl.t.scope("pages.courses.[courseId].edit");
    expect(edit.has("title")).toBe(true);
    expect(edit.scope("form").has("ok")).toBe(true);
    expect(edit.has("form")).toBe(false);
    expect(edit.has("missing")).toBe(false);
    expect(intl.t.has("pages.courses.[courseId].edit.save")).toBe(true);
    await intl.setLocale("th");
    // Only English has `title`: Thai reaches it through the fallback chain, as intl.has does.
    expect(edit.has("title")).toBe(intl.has("pages.courses.[courseId].edit.title"));
    expect(edit.has("title")).toBe(true);
  });
});

/** `target`, counting every own-property probe of it. */
const counted = <TTarget extends object>(target: TTarget) => {
  const probes = { count: 0 };
  const node = new Proxy(target, {
    getOwnPropertyDescriptor: (inner, prop) => {
      probes.count++;
      return Reflect.getOwnPropertyDescriptor(inner, prop);
    },
  });
  return { node, probes };
};

describe("deep keys", () => {
  it("are walked once per catalog, root and scoped, and again after a load replaces it", async () => {
    const { node, probes } = counted({ c: { d: { title: "Deep" } } });
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { a: { b: node } } },
      load: () => Promise.resolve({ b: { c: { d: { title: "Loaded" } } } }),
    });
    const scoped = intl.t.scope("a.b.c");
    expect(intl.t("a.b.c.d.title")).toBe("Deep");
    const firstWalk = probes.count;
    expect(firstWalk).toBeGreaterThan(0);
    for (let round = 0; round < 3; round++) {
      expect(intl.t("a.b.c.d.title")).toBe("Deep");
      expect(scoped("d.title")).toBe("Deep");
      expect(scoped.has("d.title")).toBe(true);
    }
    expect(probes.count).toBe(firstWalk);
    await intl.loadNamespace("a");
    expect(intl.t("a.b.c.d.title")).toBe("Loaded");
  });

  it("stay correct past the walk memo bound, misses included", () => {
    const keys: Record<string, string> = {};
    for (let index = 0; index < PAST_BOUND; index++) keys[`k${index}`] = `v${index}`;
    const catalog: Record<string, unknown> = { ns: { inner: keys } };
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const call = (key: string): unknown => Reflect.apply(intl.t, undefined, [key]);
    for (let round = 0; round < 2; round++) {
      for (let index = 0; index < PAST_BOUND; index++) {
        expect(call(`ns.inner.k${index}`)).toBe(`v${index}`);
        expect(call(`ns.missing.k${index}`)).toBe(`ns.missing.k${index}`);
      }
    }
  });
});
