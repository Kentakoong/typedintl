import { describe, expect, it, vi } from "vitest";
import { createIntl, defineI18n, glob } from "../../src/core/index.js";

const en = { a: "A", b: "B", c: "C" } as const;
type Shape = { readonly [K in keyof typeof en]?: string };

/** Calls `t` with a key outside its catalog type (namespaces loaded at runtime). */
const anyT = (t: unknown, key: string): unknown =>
  typeof t === "function" ? Reflect.apply(t, undefined, [key]) : undefined;

/** A loader serving `catalogs[locale]` (base) or `catalogs[locale/namespace]`, recording calls. */
function recordingLoader(catalogs: Readonly<Record<string, Record<string, unknown>>>) {
  const calls: string[] = [];
  const load = vi.fn<(locale: string, namespace?: string) => Promise<Record<string, unknown>>>(
    (locale, namespace) => {
      const id = namespace === undefined ? locale : `${locale}/${namespace}`;
      calls.push(id);
      return Promise.resolve(catalogs[id] ?? {});
    },
  );
  return { calls, load };
}

describe("lazy loading follows the fallback chain", () => {
  it("setLocale loads lazy BCP 47 parents with the locale", async () => {
    const { calls, load } = recordingLoader({
      fr: { a: "A-fr", b: "B-fr" },
      "fr-CA": { a: "A-ca" },
    });
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en, fr: undefined as Shape | undefined, "fr-CA": undefined as Shape | undefined },
      load,
    });
    await intl.setLocale("fr-CA");
    expect(calls.toSorted()).toEqual(["fr", "fr-CA"]);
    expect(intl.t("a")).toBe("A-ca");
    expect(intl.t("b")).toBe("B-fr");
    expect(intl.t("c")).toBe("C");
    // Everything is in memory now: switching again is synchronous and loads nothing.
    await intl.setLocale("en");
    const again = intl.setLocale("fr-CA");
    expect(intl.getLocale()).toBe("fr-CA");
    await again;
    expect(calls).toHaveLength(2);
  });

  it("setLocale loads a lazy fallbackLocale", async () => {
    const { calls, load } = recordingLoader({ de: { a: "A-de" }, fr: { b: "B-fr" } });
    const intl = createIntl({
      defaultLocale: "en",
      fallbackLocale: "fr",
      locales: { en, de: undefined as Shape | undefined, fr: undefined as Shape | undefined },
      load,
    });
    await intl.setLocale("de");
    expect(calls.toSorted()).toEqual(["de", "fr"]);
    expect(intl.t("b")).toBe("B-fr");
  });

  it("preloadLocale loads the chain without activating the locale", async () => {
    const { calls, load } = recordingLoader({ fr: { b: "B-fr" }, "fr-CA": {} });
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en, fr: undefined as Shape | undefined, "fr-CA": undefined as Shape | undefined },
      load,
    });
    await intl.preloadLocale("fr-CA");
    expect(calls.toSorted()).toEqual(["fr", "fr-CA"]);
    expect(intl.getLocale()).toBe("en");
    expect(intl.t("b")).toBe("B");
    await intl.setLocale("fr-CA");
    expect(intl.t("b")).toBe("B-fr");
    expect(calls).toHaveLength(2);
  });

  it("deduplicates a parent shared by concurrent loads", async () => {
    const { calls, load } = recordingLoader({ fr: { b: "B-fr" } });
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en,
        fr: undefined as Shape | undefined,
        "fr-CA": undefined as Shape | undefined,
        "fr-BE": undefined as Shape | undefined,
      },
      load,
    });
    await Promise.all([intl.preloadLocale("fr-CA"), intl.preloadLocale("fr-BE")]);
    expect(calls.toSorted()).toEqual(["fr", "fr-BE", "fr-CA"]);
  });

  it("rejects when a chain locale fails to load, and retries it next time", async () => {
    let fail = true;
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en, fr: undefined as Shape | undefined, "fr-CA": undefined as Shape | undefined },
      load: (locale) => {
        if (locale === "fr" && fail) return Promise.reject(new Error("network"));
        return Promise.resolve(locale === "fr" ? { b: "B-fr" } : {});
      },
    });
    await expect(intl.setLocale("fr-CA")).rejects.toThrow("network");
    expect(intl.getLocale()).toBe("en");
    fail = false;
    await intl.setLocale("fr-CA");
    expect(intl.t("b")).toBe("B-fr");
  });

  it("loadNamespace loads the namespace of every chain locale that lacks it", async () => {
    const { calls, load } = recordingLoader({
      "fr/checkout": { title: "Panier" },
      "en/checkout": { title: "Cart", total: "Total" },
    });
    const intl = createIntl({
      defaultLocale: "en",
      locale: "fr",
      locales: { en: { home: "Home" }, fr: { home: "Accueil" } },
      load,
    });
    await intl.loadNamespace("checkout");
    expect(calls.toSorted()).toEqual(["en/checkout", "fr/checkout"]);
    expect(anyT(intl.t, "checkout.title")).toBe("Panier");
    expect(anyT(intl.t, "checkout.total")).toBe("Total");
  });

  it("setLocale, preloadLocale and loadNamespace work detached from the instance", async () => {
    const { calls, load } = recordingLoader({
      fr: { home: "Accueil" },
      "fr/checkout": { title: "Panier" },
    });
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { home: "Home" }, fr: undefined },
      load,
    });
    // `this: void`: destructuring them passes typescript/unbound-method.
    const { setLocale, preloadLocale, loadNamespace } = intl;
    await preloadLocale("fr");
    await setLocale("fr");
    await loadNamespace("checkout");
    expect(calls).toEqual(["fr", "fr/checkout", "en/checkout"]);
    expect(anyT(intl.t, "checkout.title")).toBe("Panier");
  });

  it("loadNamespace skips fallback locales that already hold the namespace", async () => {
    const { calls, load } = recordingLoader({ "fr/checkout": { title: "Panier" } });
    const intl = createIntl({
      defaultLocale: "en",
      locale: "fr",
      locales: { en: { checkout: { title: "Cart", total: "Total" } }, fr: { home: "Accueil" } },
      load,
    });
    await intl.loadNamespace("checkout");
    expect(calls).toEqual(["fr/checkout"]);
    expect(intl.t("checkout.total")).toBe("Total");
  });
});

describe("defineI18n lazy chains", () => {
  const modules = {
    "./locales/en/checkout.ts": () => Promise.resolve({ checkout: { total: "Total", pay: "Pay" } }),
    "./locales/fr/common.ts": () => Promise.resolve({ common: { hi: "Salut" } }),
    "./locales/fr/checkout.ts": () => Promise.resolve({ checkout: { pay: "Payer" } }),
  };

  it("loadNamespace loads the default locale's lazy glob namespace for fallbacks", async () => {
    const i18n = defineI18n({
      config: { locales: ["en", "fr"], lazy: ["checkout"] },
      messages: { common: { hi: "Hi" } },
      load: glob(modules),
    });
    await i18n.intl.setLocale("fr");
    await i18n.intl.loadNamespace("checkout");
    const t = i18n.intl.t.scope("common");
    expect(t("hi")).toBe("Salut");
    expect(anyT(i18n.intl.t, "checkout.pay")).toBe("Payer");
    // Missing in fr: served by en's lazily loaded namespace, not the raw key.
    expect(anyT(i18n.intl.t, "checkout.total")).toBe("Total");
  });

  it("preload loads the parents of a locale before pinning it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fr = vi.fn<() => Promise<object>>(() =>
      Promise.resolve({ hi: "Salut", bye: "Au revoir" }),
    );
    const frCA = vi.fn<() => Promise<object>>(() => Promise.resolve({ hi: "Allô" }));
    const i18n = defineI18n({
      messages: { hi: "Hi", bye: "Bye" },
      load: { fr, "fr-CA": frCA },
    });
    const view = await i18n.preload("fr-CA");
    expect(fr).toHaveBeenCalledTimes(1);
    expect(view.t("hi")).toBe("Allô");
    expect(view.t("bye")).toBe("Au revoir");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("loads are limited to declared locales", () => {
  it("preloadLocale and loadNamespace reject an unknown locale before calling the loader", async () => {
    const { calls, load } = recordingLoader({ fr: { a: "A-fr" } });
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en, fr: undefined as Shape | undefined },
      load,
    });
    // The types reject unknown locales; a runtime string (a request path, a cookie) can still be one.
    const loose: {
      preloadLocale(locale: string): Promise<void>;
      loadNamespace(namespace: string, locale?: string): Promise<void>;
    } = intl;
    await expect(loose.preloadLocale("../../etc/x0")).rejects.toThrow(
      'Unknown locale "../../etc/x0"',
    );
    await expect(loose.loadNamespace("auth", "zz")).rejects.toThrow('Unknown locale "zz"');
    expect(calls).toEqual([]);
    await intl.preloadLocale("fr");
    expect(calls).toEqual(["fr"]);
  });

  it("defineI18n preload rejects an unknown locale without loading it", async () => {
    const { calls, load } = recordingLoader({});
    const i18n = defineI18n({ locales: ["en", "fr"], messages: { a: "x" }, load });
    // Typed for declared locales; a runtime string (a request path) can still be anything.
    const preload = (locale: string): unknown => Reflect.apply(i18n.preload, i18n, [locale]);
    await Promise.all(
      [0, 1, 2].map((index) =>
        expect(preload(`../../etc/x${index}`)).rejects.toThrow("Unknown locale"),
      ),
    );
    expect(calls).toEqual([]);
  });

  it("a settled namespace load is not requested again", async () => {
    const { calls, load } = recordingLoader({ "fr/extra": { x: "X" } });
    const intl = createIntl({ defaultLocale: "fr", locales: { fr: { a: "A" } }, load });
    await Promise.all([intl.loadNamespace("extra"), intl.loadNamespace("extra")]);
    await intl.loadNamespace("extra");
    expect(calls).toEqual(["fr/extra"]);
    expect(anyT(intl.t, "extra.x")).toBe("X");
  });
});

/** `fr-CA` -> `fr` -> `en`, with `fr` as the fallback locale and both French locales lazy. */
const chainIntl = (load: ReturnType<typeof recordingLoader>["load"]) =>
  createIntl({
    defaultLocale: "en",
    fallbackLocale: "fr",
    locales: { en, fr: undefined as Shape | undefined, "fr-CA": undefined as Shape | undefined },
    load,
  });

describe("one notification per chain load", () => {
  it("notifies subscribers once when fr-CA -> fr -> en load together", async () => {
    const { calls, load } = recordingLoader({
      fr: { a: "A-fr" },
      "fr-CA": { a: "A-ca" },
      "fr-CA/extra": { x: "X-ca" },
      "fr/extra": { x: "X-fr" },
      "en/extra": { x: "X-en" },
    });
    const intl = chainIntl(load);
    const listener = vi.fn<(locale: string) => void>();
    intl.subscribe(listener);
    await intl.preloadLocale("fr-CA");
    expect(calls.toSorted()).toEqual(["fr", "fr-CA"]);
    expect(listener).toHaveBeenCalledTimes(1);
    listener.mockClear();
    await intl.loadNamespace("extra", "fr-CA");
    expect(calls).toHaveLength(5);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("still notifies for the locales that loaded when another one fails", async () => {
    const { load } = recordingLoader({ "fr-CA": { a: "A-ca" } });
    load.mockImplementation((locale) =>
      locale === "fr" ? Promise.reject(new Error("offline")) : Promise.resolve({ a: "A-ca" }),
    );
    const intl = chainIntl(load);
    const listener = vi.fn<(locale: string) => void>();
    intl.subscribe(listener);
    await expect(intl.preloadLocale("fr-CA")).rejects.toThrow("offline");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(intl.getSnapshot()).toBe(1);
  });
});
