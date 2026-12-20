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

describe("scoped keys", () => {
  it("read a catalog again after a load changes it in place", async () => {
    const words: Record<string, Record<string, unknown>> = {
      a: { x: "X1", b: { y: "Y1" } },
      "a.b": { y: "Y2" },
    };
    const base: Record<string, unknown> = {};
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: base },
      load: (_locale, namespace) => Promise.resolve(words[namespace ?? ""] ?? {}),
    });
    const scoped = intl.t.scope("a");
    const call = (key: string): unknown => Reflect.apply(scoped, undefined, [key]);
    // A miss is memoized too, and forgotten by the load.
    expect(call("x")).toBe("a.x");
    await intl.loadNamespace("a");
    expect(call("x")).toBe("X1");
    expect(call("b.y")).toBe("Y1");
    // Merges into the stored locale catalog (the same object) under `a.b`.
    await intl.loadNamespace("a.b");
    expect(call("b.y")).toBe("Y2");
    expect(call("x")).toBe("X1");
  });

  it("follow locale switches across more locales than an entry remembers", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: { ns: { hi: "Hi", only: "Only en" } },
        th: { ns: { hi: "สวัสดี" } },
        de: { ns: { hi: "Hallo" } },
      },
    });
    const scoped = intl.t.scope("ns");
    const seen: unknown[] = [];
    for (let round = 0; round < 2; round++) {
      for (const locale of ["en", "th", "de"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- one locale after another, in order
        await intl.setLocale(locale);
        seen.push(scoped("hi"), scoped("only"));
      }
    }
    const once = ["Hi", "Only en", "สวัสดี", "Only en", "Hallo", "Only en"];
    expect(seen).toEqual([...once, ...once]);
  });

  it("find what the joined key finds: a flat key at the root first", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { "ns.k": "Flat", ns: { k: "Nested", "d.e": "Dotted" } } },
      missing: "empty",
    });
    const scoped = intl.t.scope("ns");
    const call = (key: string): unknown => Reflect.apply(scoped, undefined, [key]);
    const root = (key: string): unknown => Reflect.apply(intl.t, undefined, [key]);
    for (const key of ["k", "d.e"]) {
      expect(call(key)).toBe(root(`ns.${key}`));
      expect(call(key)).toBe(root(`ns.${key}`));
    }
    expect(call("k")).toBe("Flat");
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
    expect(scoped("d.title")).toBe("Deep");
    expect(scoped.has("d.title")).toBe(true);
    const firstWalks = probes.count;
    expect(firstWalks).toBeGreaterThan(0);
    for (let round = 0; round < 3; round++) {
      expect(intl.t("a.b.c.d.title")).toBe("Deep");
      expect(scoped("d.title")).toBe("Deep");
      expect(scoped.has("d.title")).toBe(true);
    }
    expect(probes.count).toBe(firstWalks);
    await intl.loadNamespace("a");
    expect(intl.t("a.b.c.d.title")).toBe("Loaded");
    expect(scoped("d.title")).toBe("Loaded");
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

describe("a scope with more keys than one memo holds", () => {
  it("keeps finding what it read while the keys cycle through up to twice the memo bound", () => {
    const keys = 6000;
    const reads = new Map<string, number>();
    const catalog = new Proxy(
      Object.fromEntries(Array.from({ length: keys }, (_, index) => [`k${index}`, `v${index}`])),
      {
        get(target, name, receiver) {
          if (typeof name === "string" && name.startsWith("k")) {
            reads.set(name, (reads.get(name) ?? 0) + 1);
          }
          return Reflect.get(target, name, receiver) as unknown;
        },
      },
    );
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const call = (index: number): unknown => Reflect.apply(intl.t, undefined, [`k${index}`]);
    for (let index = 0; index < keys; index++) expect(call(index)).toBe(`v${index}`);
    reads.clear();
    for (let round = 0; round < 3; round++) {
      for (let index = 0; index < keys; index++) expect(call(index)).toBe(`v${index}`);
    }
    // Every key was found again from its entry: dropping all entries at the bound read most of
    // them once per round.
    expect([...reads.values()].reduce((sum, count) => sum + count, 0)).toBeLessThan(keys / 2);
  });
});

/** `t.match` without the catalog's key and value types. */
const call = (
  intl: { readonly t: { readonly match: (...args: never[]) => unknown } },
  base: string,
  value: string | number,
): unknown => Reflect.apply(intl.t.match, undefined, [base, value]);

// Review finding 69-1: the t.match key cache is bounded in total, per base, and by value length.
describe("t.match keys", () => {
  const status: Record<string, string> = { active: "Active", 1: "One", 2: "Two" };
  it("stay correct for numeric values and past every cache bound", () => {
    const bases: Record<string, unknown> = {};
    for (let index = 0; index < 100; index++) bases[`b${index}`] = status;
    const intl = createIntl({ defaultLocale: "en", locales: { en: bases }, missing: "empty" });
    for (let round = 0; round < 2; round++) {
      // 100 bases x 70 values: past the per-base cap and the total bound.
      for (let base = 0; base < 100; base++) {
        for (let value = 0; value < 70; value++) call(intl, `b${base}`, `v${value}`);
        expect(call(intl, `b${base}`, 1)).toBe("One");
        expect(call(intl, `b${base}`, "2")).toBe("Two");
        expect(call(intl, `b${base}`, "active")).toBe("Active");
      }
    }
    const long = "x".repeat(300);
    const withLong = createIntl({
      defaultLocale: "en",
      locales: { en: { s: { [long]: "Long" } } },
    });
    expect(call(withLong, "s", long)).toBe("Long");
    expect(call(withLong, "s", long)).toBe("Long");
  });

  it("passes the joined key to the syntax for enum and numeric values", () => {
    const seen: string[] = [];
    const recording = {
      id: "simple" as const,
      format: (template: string) => template,
      resolveKey: (key: string) => {
        seen.push(key);
        return undefined;
      },
    };
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { s: status } },
      syntax: recording,
    });
    call(intl, "s", "active");
    call(intl, "s", "active");
    call(intl, "s", 1);
    call(intl, "s", 1);
    expect(seen).toEqual(["s.active", "s.active", "s.1", "s.1"]);
    expect(seen[0]).toBe(seen[1]);
  });
});
