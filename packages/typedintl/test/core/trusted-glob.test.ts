import { isObj } from "@typedintl/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  catalogFromGlob,
  createIntl,
  defineI18n,
  glob,
  lazyMessages,
  trustedCatalog,
} from "../../src/core/index.js";
import { trustedCatalogs } from "../../src/core/trust.js";
import { splitCatalog, splitNamespaces } from "../../src/split/index.js";

const PATTERN = "locales/{namespace}/{locale}.ts";

/** The catalog the modules below assemble into. */
type Shape = {
  readonly pages: {
    readonly home: { readonly title: string; readonly nested: { readonly deep: string } };
    readonly auth: { readonly title: string };
  };
  readonly common: { readonly ok: string };
};

const parsed = (text: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(text);
  if (!isObj(value)) throw new TypeError("not an object");
  return value;
};

/** Trusted namespace modules behind proxies that count how often their keys are listed (a scan). */
function trustedModules(locale: string) {
  let listings = 0;
  const catalogs: Record<string, Record<string, unknown>> = {
    "pages/home": { title: `Home ${locale}`, nested: { deep: "Deep" } },
    "pages/auth": { title: `Sign in ${locale}` },
    common: { ok: `OK ${locale}` },
  };
  const modules: Record<string, Record<string, unknown>> = {};
  const values: Record<string, Record<string, unknown>> = {};
  const counting: ProxyHandler<Record<string, unknown>> = {
    ownKeys(target) {
      listings += 1;
      return Reflect.ownKeys(target);
    },
  };
  for (const [namespace, catalog] of Object.entries(catalogs)) {
    const proxy = new Proxy(catalog, counting);
    values[namespace] = trustedCatalog(proxy);
    modules[`./locales/${namespace}/${locale}.ts`] = { default: values[namespace] };
  }
  return { modules, values, listings: () => listings };
}

/** `modules` as a lazy glob. */
const lazy = (modules: Record<string, unknown>): Record<string, () => Promise<unknown>> =>
  Object.fromEntries(
    Object.entries(modules).map(([path, module]) => [path, () => Promise.resolve(module)]),
  );

/** Untyped `t`, for keys outside a catalog type. */
const lookup = (intl: { readonly t: unknown }, key: string): unknown =>
  typeof intl.t === "function" ? Reflect.apply(intl.t, undefined, [key]) : undefined;

const POISONED =
  '{"title":"Poisoned","__proto__":{"polluted":"yes"},"constructor":"c",' +
  '"deep":{"__proto__":{"polluted":"yes"},"prototype":"p","ok":"OK"}}';

describe("trusted module catalogs through glob sources", () => {
  // Development builds scan trusted catalogs too (to catch one mutated after the build).
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("an eager catalogFromGlob of trusted modules mounts them by reference and loads with no scan", async () => {
    const de = trustedModules("de");
    const catalog = catalogFromGlob(de.modules, { pattern: PATTERN, locale: "de" });
    expect(trustedCatalogs.has(catalog)).toBe(true);
    const pages = catalog["pages"];
    expect(isObj(pages) && pages["home"]).toBe(de.values["pages/home"]);
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: {}, de: undefined },
      load: () => Promise.resolve(catalog),
    });
    await intl.setLocale("de");
    expect(lookup(intl, "pages.home.nested.deep")).toBe("Deep");
    expect(lookup(intl, "common.ok")).toBe("OK de");
    expect(de.listings()).toBe(0);
  });

  it("a locale map of trusted catalogFromGlob modules loads with no scan", async () => {
    const de = trustedModules("de");
    const i18n = defineI18n({
      locales: ["en", "de"],
      messages: lazyMessages<Shape>(),
      load: {
        de: () =>
          Promise.resolve({
            default: catalogFromGlob(de.modules, { pattern: PATTERN, locale: "de" }),
          }),
      },
    });
    const view = await i18n.preload("de");
    expect(lookup(view, "pages.auth.title")).toBe("Sign in de");
    expect(de.listings()).toBe(0);
  });

  it("lazy glob() base and namespace loads keep trusted modules unscanned", async () => {
    const de = trustedModules("de");
    const i18n = defineI18n({
      locales: ["en", "de"],
      messages: lazyMessages<Shape>(),
      load: glob(lazy(de.modules), { pattern: PATTERN, lazy: ["common"] }),
    });
    const view = await i18n.preload("de");
    await i18n.intl.loadNamespace("common", "de");
    expect(lookup(view, "pages.home.title")).toBe("Home de");
    expect(lookup(view, "common.ok")).toBe("OK de");
    expect(de.listings()).toBe(0);
  });

  it("split namespaces keep trusted modules unscanned, by glob and by locale index", async () => {
    const de = trustedModules("de");
    const byGlob = defineI18n({
      locales: ["en", "de"],
      defaultLocale: "de",
      messages: lazyMessages<Shape>(),
      load: splitNamespaces(lazy(de.modules), { pattern: PATTERN }),
    });
    const view = await byGlob.preload("de", { namespaces: ["pages.home", "common"] });
    expect(lookup(view, "pages.home.nested.deep")).toBe("Deep");
    const byIndex = defineI18n({
      locales: ["en", "de"],
      defaultLocale: "de",
      messages: lazyMessages<Shape>(),
      load: splitNamespaces({
        de: () =>
          Promise.resolve({
            default: splitCatalog(lazy(de.modules), { pattern: PATTERN, locale: "de" }),
          }),
      }),
    });
    const indexed = await byIndex.preload("de", { namespaces: ["pages"] });
    expect(lookup(indexed, "pages.auth.title")).toBe("Sign in de");
    expect(de.listings()).toBe(0);
  });

  it("an assembly of no modules is not marked trusted", () => {
    expect(trustedCatalogs.has(catalogFromGlob({}, { pattern: PATTERN, locale: "de" }))).toBe(
      false,
    );
  });

  it("one poisoned unverified module keeps the scan for the whole assembly and is refused", async () => {
    const de = trustedModules("de");
    const modules = { ...de.modules, "./locales/pages/evil/de.ts": { default: parsed(POISONED) } };
    const catalog = catalogFromGlob(modules, { pattern: PATTERN, locale: "de" });
    expect(trustedCatalogs.has(catalog)).toBe(false);
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: {}, de: undefined },
      load: () => catalog,
    });
    await intl.setLocale("de");
    const probe: Record<string, unknown> = {};
    expect(probe["polluted"]).toBeUndefined();
    expect(lookup(intl, "pages.evil.title")).toBe("Poisoned");
    expect(lookup(intl, "pages.evil.deep.ok")).toBe("OK");
    expect(lookup(intl, "pages.evil.constructor")).toBe("pages.evil.constructor");
    expect(lookup(intl, "pages.evil.deep.prototype")).toBe("pages.evil.deep.prototype");
    expect(lookup(intl, "pages.home.title")).toBe("Home de");
    // The trusted modules were scanned with the rest.
    expect(de.listings()).toBeGreaterThan(0);
  });

  it("a JSON-parsed or copied trusted assembly never inherits the mark", async () => {
    const de = trustedModules("de");
    const catalog = catalogFromGlob(de.modules, { pattern: PATTERN, locale: "de" });
    const forged = parsed(
      JSON.stringify(catalog).replace("{", '{"__proto__":{"polluted":"yes"},"constructor":"c",'),
    );
    const spread = { ...catalog, prototype: "p" };
    const copies = [forged, spread, structuredClone(forged)];
    for (const copy of copies) {
      expect(trustedCatalogs.has(copy)).toBe(false);
      // A copy put in a glob is an unverified module: the assembly is not trusted either.
      const reassembled = catalogFromGlob(
        { "./locales/app/de.ts": { default: copy } },
        { pattern: PATTERN, locale: "de" },
      );
      expect(trustedCatalogs.has(reassembled)).toBe(false);
    }
    const loaded = await Promise.all(
      copies.map(async (copy) => {
        const intl = createIntl({
          defaultLocale: "en",
          locales: { en: {}, de: undefined },
          load: () => copy,
        });
        await intl.setLocale("de");
        return ["constructor", "prototype", "common.ok"].map((key) => lookup(intl, key));
      }),
    );
    expect(loaded).toStrictEqual(copies.map(() => ["constructor", "prototype", "OK de"]));
    const probe: Record<string, unknown> = {};
    expect(probe["polluted"]).toBeUndefined();
  });
});
