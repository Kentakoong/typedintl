import { isObj } from "@typedintl/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntl, trustedCatalog } from "../../src/core/index.js";

const parsed = (text: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(text);
  if (!isObj(value)) throw new Error("not an object");
  return value;
};

/** `catalog` behind a proxy that counts how often its keys are listed (the key scan lists them). */
function counted(catalog: Record<string, unknown>): {
  readonly proxy: Record<string, unknown>;
  readonly listings: () => number;
} {
  let listings = 0;
  const proxy = new Proxy(catalog, {
    ownKeys(target) {
      listings += 1;
      return Reflect.ownKeys(target);
    },
  });
  return { proxy, listings: () => listings };
}

const POISONED =
  '{"hi":"Hallo","__proto__":{"polluted":"yes"},"constructor":"c","prototype":"p",' +
  '"deep":{"a":{"b":{"__proto__":{"polluted":"yes"},"constructor":{"x":"y"},"prototype":"p","ok":"OK"}}}}';

/** Untyped `t`, for keys outside the catalog type (as fast-paths.test.ts does). */
const lookup = (intl: { readonly t: unknown }, key: string): unknown =>
  typeof intl.t === "function" ? Reflect.apply(intl.t, undefined, [key]) : undefined;

async function loadDe(data: Record<string, unknown>): Promise<{ readonly t: unknown }> {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { hi: "Hi" }, de: undefined },
    load: () => data,
  });
  await intl.setLocale("de");
  return intl;
}

const UNSAFE_LOOKUPS = ["constructor", "prototype", "deep.a.b.constructor.x", "deep.a.b.prototype"];

/** What `t` answers for {@link POISONED}'s keys, and whether a fresh object was polluted. */
function observe(intl: { readonly t: unknown }): Record<string, unknown> {
  const probe: Record<string, unknown> = {};
  const answers = [["hi"], ["deep.a.b.ok"], UNSAFE_LOOKUPS].flat();
  return {
    ...Object.fromEntries(answers.map((key) => [key, lookup(intl, key)])),
    polluted: probe["polluted"],
  };
}

/** {@link observe} once the unsafe keys were dropped: lookups of them miss (answer the key). */
const SANITIZED = {
  hi: "Hallo",
  "deep.a.b.ok": "OK",
  ...Object.fromEntries(UNSAFE_LOOKUPS.map((key) => [key, key])),
  polluted: undefined,
};

describe("trustedCatalog", () => {
  it("returns its argument and leaves primitives alone", () => {
    const catalog = { a: "A" };
    expect(trustedCatalog(catalog)).toBe(catalog);
    expect(trustedCatalog("text")).toBe("text");
    expect(trustedCatalog(null)).toBeNull();
  });

  // The scan is skipped in production only: development checks the mark still holds (68-2).
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stores a trusted catalog without listing its keys", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { proxy, listings } = counted({ hi: "Hallo", nested: { title: "Titel" } });
    const intl = await loadDe(trustedCatalog(proxy));
    expect(listings()).toBe(0);
    expect(lookup(intl, "hi")).toBe("Hallo");
    expect(lookup(intl, "nested.title")).toBe("Titel");
  });

  it("stores a trusted module's default export without listing its keys", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { proxy, listings } = counted({ hi: "Hallo" });
    const module = { [Symbol.toStringTag]: "Module", default: trustedCatalog(proxy) };
    const intl = await loadDe(module);
    expect(listings()).toBe(0);
    expect(lookup(intl, "hi")).toBe("Hallo");
  });

  it("scans a catalog that is not trusted", async () => {
    const { proxy, listings } = counted({ hi: "Hallo" });
    await loadDe(proxy);
    expect(listings()).toBeGreaterThan(0);
  });

  // Review finding 68-2: the mark outlives the object's contents.
  it("throws in development when a trusted catalog was mutated to hold an unsafe key", async () => {
    const catalog = trustedCatalog<Record<string, unknown>>({ hi: "Hallo" });
    Object.assign(catalog, parsed('{"nested":{"__proto__":{"polluted":"yes"}}}'));
    await expect(loadDe(catalog)).rejects.toThrow("Do not mutate trusted catalogs");
    // A clean trusted catalog loads in development (and is still stored as it is).
    const clean = trustedCatalog({ hi: "Hallo" });
    expect(lookup(await loadDe(clean), "hi")).toBe("Hallo");
  });

  it("keeps the mark without a scan in production, as documented", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const catalog = trustedCatalog<Record<string, unknown>>({ hi: "Hallo" });
    Object.assign(catalog, parsed('{"constructor":"c"}'));
    expect(lookup(await loadDe(catalog), "constructor")).toBe("c");
  });

  // Review finding L9: a trusted catalog loaded into a slot that already holds data is merged
  // (and sanitized) like any other, never stored as it is.
  it("merges a trusted namespace into an existing subtree", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const trusted = trustedCatalog<Record<string, unknown>>({ late: "Spät" });
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi" }, de: undefined },
      load: (_locale, namespace) =>
        namespace === "ns" ? trusted : { hi: "Hallo", ns: { early: "Früh" } },
    });
    await intl.setLocale("de");
    await intl.loadNamespace("ns");
    expect(lookup(intl, "ns.early")).toBe("Früh");
    expect(lookup(intl, "ns.late")).toBe("Spät");
    expect(trusted).toEqual({ late: "Spät" });
  });
});

const deep = (depth: number): Record<string, unknown> => {
  let node: Record<string, unknown> = { leaf: "deep" };
  for (let level = 0; level < depth; level++) node = { a: node };
  return { hi: "Hallo", deep: node };
};

// Review finding 68-4: loader results are walked with a depth bound and cycles cut.
describe("hostile loader results", () => {
  it("loads a 20k-deep tree without overflowing the stack", async () => {
    const intl = await loadDe(deep(20_000));
    expect(lookup(intl, "hi")).toBe("Hallo");
  });

  it("loads a cyclic tree, dropping the cycle", async () => {
    const cyclic: Record<string, unknown> = { hi: "Hallo", nested: { ok: "OK" } };
    const nested = cyclic["nested"];
    if (isObj(nested)) {
      nested["self"] = nested;
      nested["other"] = nested;
    }
    cyclic["root"] = cyclic;
    const intl = await loadDe(cyclic);
    expect(lookup(intl, "hi")).toBe("Hallo");
    expect(lookup(intl, "nested.ok")).toBe("OK");
    expect(lookup(intl, "nested.self.ok")).toBe("nested.self.ok");
  });
});

describe("untrusted catalogs keep the runtime key check", () => {
  it("drops __proto__, constructor and prototype at any depth from JSON data", async () => {
    expect(observe(await loadDe(parsed(POISONED)))).toEqual(SANITIZED);
  });

  it("drops them from a namespace loaded into an existing catalog", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi", ns: { ok: "ok" } }, de: undefined },
      load: (_locale, namespace) => (namespace === "ns" ? parsed(POISONED) : { hi: "Hallo" }),
    });
    await intl.setLocale("de");
    await intl.loadNamespace("ns");
    expect(lookup(intl, "ns.deep.a.b.ok")).toBe("OK");
    expect(lookup(intl, "ns.constructor")).toBe("ns.constructor");
    expect(lookup(intl, "ns.deep.a.b.constructor.x")).toBe("ns.deep.a.b.constructor.x");
  });

  it("is not skipped for an object with a look-alike brand property", async () => {
    const brands = ["trusted", "trustedCatalog", "__typedintl_trusted", "typedintl.trusted"];
    const observed = await Promise.all(
      brands.map(async (brand) => {
        const forged = parsed(POISONED);
        forged[brand] = true;
        return observe(await loadDe(forged));
      }),
    );
    expect(observed).toEqual(brands.map(() => SANITIZED));
  });

  it("is not skipped for JSON that names the brand", async () => {
    const forged = parsed(`{"trustedCatalog":true,"trusted":true,${POISONED.slice(1)}`);
    expect(observe(await loadDe(forged))).toEqual(SANITIZED);
  });

  it("is not skipped for a copy of a trusted catalog", async () => {
    const trusted = trustedCatalog({ hi: "Hallo", deep: { a: { b: { ok: "OK" } } } });
    // A spread copies an own `__proto__` data property of the JSON as a data property.
    expect(observe(await loadDe({ ...trusted, ...parsed(POISONED) }))).toEqual(SANITIZED);
    const clone = Object.assign(structuredClone(trusted), parsed(POISONED));
    expect(observe(await loadDe(clone))).toEqual(SANITIZED);
  });

  it("is not skipped for a module namespace whose default export is not trusted", async () => {
    const module = { [Symbol.toStringTag]: "Module", default: parsed(POISONED) };
    expect(observe(await loadDe(module))).toEqual(SANITIZED);
  });
});
