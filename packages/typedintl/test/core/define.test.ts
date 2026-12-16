import { afterEach, describe, expect, it, vi } from "vitest";
import { defineConfig } from "../../src/config/index.js";
import { catalogFromGlob, parseGlob } from "../../src/core/glob.js";
import { defineI18n, glob, lazyMessages } from "../../src/core/index.js";
import { matchLocale } from "../../src/server/detect.js";

const en = { hello: "Hello, {name}!", nav: { home: "Home" } } as const;
const de = { hello: "Hallo, {name}!", nav: { home: "Start" } };

describe("defineI18n: setup", () => {
  it("defaults to en, the simple syntax and the load map keys", () => {
    const i18n = defineI18n({ messages: en, load: { de } });
    expect(i18n.locales).toEqual(["en", "de"]);
    expect(i18n.defaultLocale).toBe("en");
    expect(i18n.intl.t("hello", { name: "Ada" })).toBe("Hello, Ada!");
  });

  it("reads locales, default and syntax from the config", async () => {
    const config = defineConfig({ locales: ["de", "en"], syntax: "simple" });
    const i18n = defineI18n({
      config,
      messages: { hi: "Hallo {name}" },
      load: { en: { hi: "Hi" } },
    });
    expect(i18n.defaultLocale).toBe("de");
    expect(i18n.locales).toEqual(["de", "en"]);
    expect(i18n.intl.t("hi", { name: "Ada" })).toBe("Hallo Ada");
    await i18n.intl.setLocale("en");
    expect(i18n.intl.t("hi", { name: "Ada" })).toBe("Hi");
  });

  it("honours an explicit defaultLocale and rejects one outside locales", () => {
    const config = defineConfig({ locales: ["en", "de"], defaultLocale: "de" });
    expect(defineI18n({ config, messages: de }).defaultLocale).toBe("de");
    // @ts-expect-error -- not one of locales
    expect(() => defineConfig({ locales: ["en"], defaultLocale: "fr" })).toThrow(/defaultLocale/u);
  });

  it("accepts inline locales and a syntax adapter", () => {
    const i18n = defineI18n({
      locales: ["fr", "en"],
      syntax: { id: "upper", format: (template: string) => template.toUpperCase() },
      messages: { hi: "salut" },
    });
    expect(i18n.defaultLocale).toBe("fr");
    expect(i18n.intl.t("hi")).toBe("SALUT");
  });

  it("isLocale is an exact type guard", () => {
    const i18n = defineI18n({ messages: en, load: { de } });
    expect(i18n.isLocale("de")).toBe(true);
    expect(i18n.isLocale("DE")).toBe(false);
    expect(i18n.isLocale(42)).toBe(false);
  });
});

describe("defineI18n: forLocale", () => {
  it("returns one cached, immutable instance per locale", async () => {
    const i18n = defineI18n({ messages: en, load: { de } });
    const deIntl = i18n.forLocale("de");
    expect(i18n.forLocale("de")).toBe(deIntl);
    expect(deIntl.t("hello", { name: "Ada" })).toBe("Hallo, Ada!");
    expect(deIntl.getLocale()).toBe("de");
    expect(Object.isFrozen(deIntl)).toBe(true);
    await expect(deIntl.setLocale("en")).rejects.toThrow(/immutable/u);
    expect(i18n.intl.getLocale()).toBe("en");
    expect(i18n.forLocale("en").t("nav.home")).toBe("Home");
  });

  it("keeps the internal hooks used by typedintl/errors", () => {
    const i18n = defineI18n({ messages: en, load: { de } });
    expect(Reflect.get(i18n.forLocale("de"), Symbol.for("typedintl.pinLocale"))).toBeTypeOf(
      "function",
    );
  });

  it("preload() loads a lazy locale and resolves to its pinned instance", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const i18n = defineI18n({ messages: en, load: { de: () => Promise.resolve(de) } });
    const view = await i18n.preload("de");
    expect(view).toBe(i18n.forLocale("de"));
    expect(view.t("nav.home")).toBe("Start");
    expect(i18n.intl.getLocale()).toBe("en");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("warns in development when forLocale() pins a locale that is not loaded yet", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const i18n = defineI18n({ messages: en, load: { de: () => Promise.resolve(de) } });
    expect(i18n.forLocale("de").t("nav.home")).toBe("Home");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('await i18n.preload("de")'));
    warn.mockRestore();
  });

  it("throws for an unsupported locale", () => {
    const i18n = defineI18n({ messages: en });
    // @ts-expect-error -- not a supported locale
    expect(() => i18n.forLocale("xx")).toThrow(/Unknown locale "xx"/u);
  });
});

describe("defineI18n: load sources", () => {
  it("loads a lazy map entry when the locale is activated", async () => {
    const loader = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ default: de }));
    const i18n = defineI18n({ messages: en, load: { de: loader } });
    expect(loader).not.toHaveBeenCalled();
    await i18n.intl.setLocale("de");
    expect(loader).toHaveBeenCalledTimes(1);
    expect(i18n.intl.t("nav.home")).toBe("Start");
  });

  it("copies module namespace objects with named exports", async () => {
    const module: unknown = Object.freeze(
      Object.create(null, {
        hello: { value: de.hello, enumerable: true },
        nav: { value: de.nav, enumerable: true },
        [Symbol.toStringTag]: { value: "Module" },
      }),
    );
    const i18n = defineI18n({ messages: en, load: { de: () => Promise.resolve(module) } });
    await i18n.intl.setLocale("de");
    expect(i18n.intl.t("hello", { name: "Ada" })).toBe("Hallo, Ada!");
  });

  it("warns in development about load-map locales missing from config.locales", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const i18n = defineI18n({ config: { locales: ["en"] }, messages: en, load: { de } });
    expect(i18n.locales).toEqual(["en"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('load has "de"'));
    warn.mockRestore();
  });

  it("accepts a loader function", async () => {
    const i18n = defineI18n({
      config: { locales: ["en", "de"] },
      messages: en,
      load: (locale) => (locale === "de" ? de : {}),
    });
    await i18n.intl.setLocale("de");
    expect(i18n.intl.t("nav.home")).toBe("Start");
  });
});

const ids = (entries: readonly { locale: string; namespace: string }[]): string[] =>
  entries.map(({ locale, namespace }) => `${locale}:${namespace}`);

describe("glob(): namespace-first layouts", () => {
  it("reads the folder path as a dotted namespace when {namespace} comes first", () => {
    const entries = parseGlob(
      {
        "./locales/pages/auth/en.ts": {},
        "./locales/pages/courses/[courseId]/edit/th.ts": {},
        "./locales/pages/{-$locale}/short-links/en.json": {},
        "./locales/index.ts": {},
        "./locales/pages/index/en.ts": {},
        "./locales/pages/auth/xx.ts": {},
      },
      "src/locales/{namespace}/{locale}.{ts,json}",
      ["en", "th"],
    );
    expect(ids(entries)).toEqual([
      "en:pages.auth",
      "th:pages.courses.[courseId].edit",
      "en:pages.{-$locale}.short-links",
      "en:pages.index",
    ]);
  });

  it("keeps one namespace segment for locale-first patterns", () => {
    const entries = parseGlob(
      { "./locales/en/checkout/cart.ts": {}, "./locales/en/checkout.ts": {} },
      "locales/{locale}/{namespace}.ts",
      ["en"],
    );
    expect(ids(entries)).toEqual(["en:checkout"]);
  });

  it("puts mounted patterns under their mount, the most specific pattern first", () => {
    const entries = parseGlob(
      {
        "./locales/pages/auth/en.ts": {},
        "../../../packages/i18n/locales/components/ui/button/en.ts": {},
        "../../../packages/i18n/locales/components/ui/en.ts": {},
      },
      [
        { pattern: "locales/{namespace}/{locale}.ts" },
        {
          pattern: "../../packages/i18n/locales/components/ui/{namespace}/{locale}.ts",
          mount: "shared.ui",
        },
        { pattern: "../../packages/i18n/locales/components/ui/{locale}.ts", mount: "shared.ui" },
      ],
      ["en"],
    );
    expect(ids(entries)).toEqual(["en:pages.auth", "en:shared.ui.button", "en:shared.ui"]);
  });

  it("matches a pattern that starts with {namespace} from the path start", () => {
    const entries = parseGlob(
      { "./pages/auth/th.ts": {}, "../shared/th.ts": {} },
      "{namespace}/{locale}.ts",
      ["th"],
    );
    expect(ids(entries)).toEqual(["th:pages.auth", "th:shared"]);
  });

  it("merges one locale of an eager glob into a nested catalog", () => {
    const catalog = catalogFromGlob(
      {
        "./pages/courses/th.ts": { default: { title: "คอร์ส" } },
        "./pages/courses/[courseId]/th.ts": { default: { title: "คอร์สหนึ่ง" } },
        "./pages/courses/en.ts": { default: { title: "Courses" } },
        "./common/th.ts": { common: { ok: "ตกลง" } },
      },
      { pattern: "{namespace}/{locale}.ts", locale: "th" },
    );
    expect(catalog).toEqual({
      pages: { courses: { title: "คอร์ส", "[courseId]": { title: "คอร์สหนึ่ง" } } },
      common: { ok: "ตกลง" },
    });
  });

  it("drops namespaces whose folders are unsafe keys", () => {
    const catalog = catalogFromGlob(
      {
        "./__proto__/polluted/en.ts": { default: { x: "y" } },
        "./ok/en.ts": { default: { x: "y" } },
      },
      { pattern: "{namespace}/{locale}.ts", locale: "en" },
    );
    expect(catalog).toEqual({ ok: { x: "y" } });
    const probe: Record<string, unknown> = {};
    expect(probe["polluted"]).toBeUndefined();
  });

  it("loads a dotted lazy namespace through defineI18n", async () => {
    const i18n = defineI18n({
      config: {
        locales: ["en", "th"],
        catalogs: "locales/{namespace}/{locale}.ts",
        lazy: ["pages.reports"],
      },
      messages: { pages: { home: { title: "Home" }, reports: { title: "Reports" } } },
      load: glob({
        "./locales/pages/home/th.ts": () => Promise.resolve({ default: { title: "หน้าแรก" } }),
        "./locales/pages/reports/th.ts": () => Promise.resolve({ default: { title: "รายงาน" } }),
      }),
    });
    await i18n.intl.setLocale("th");
    expect(i18n.intl.t("pages.home.title")).toBe("หน้าแรก");
    // Not loaded yet: the bundled default locale answers.
    expect(i18n.intl.t("pages.reports.title")).toBe("Reports");
    await i18n.intl.loadNamespace("pages.reports");
    expect(i18n.intl.t("pages.reports.title")).toBe("รายงาน");
  });

  it("reads mounts from config catalogs", async () => {
    const i18n = defineI18n({
      config: {
        locales: ["en", "th"],
        catalogs: [
          { pattern: "locales/{namespace}/{locale}.ts" },
          { pattern: "../ui/locales/{namespace}/{locale}.ts", mount: "components.ui" },
        ],
      },
      messages: { pages: { a: { t: "A" } }, components: { ui: { button: { ok: "OK" } } } },
      load: glob({
        "./locales/pages/a/th.ts": { default: { t: "ก" } },
        "../ui/locales/button/th.ts": { default: { ok: "ตกลง" } },
      }),
    });
    await i18n.intl.setLocale("th");
    expect(i18n.intl.t("pages.a.t")).toBe("ก");
    expect(i18n.intl.t("components.ui.button.ok")).toBe("ตกลง");
  });
});

describe("glob()", () => {
  const modules = {
    "./locales/en/index.ts": { common: { a: "A" } },
    "./locales/en/checkout.ts": () => Promise.resolve({ checkout: { pay: "Pay" } }),
    "./locales/de/common.ts": () => Promise.resolve({ common: { a: "Ä" } }),
    "./locales/de/home.ts": () => Promise.resolve({ default: { title: "Willkommen" } }),
    "./locales/de/checkout.ts": () => Promise.resolve({ checkout: { pay: "Zahlen" } }),
    "./locales/de/index.ts": () => Promise.resolve({ ignored: true }),
  };

  it("splits paths by the config pattern and skips index barrels", () => {
    const entries = parseGlob(modules, "src/i18n/locales/{locale}/{namespace}.ts", ["en", "de"]);
    expect(entries.map(({ locale, namespace }) => `${locale}:${namespace}`)).toEqual([
      "en:checkout",
      "de:common",
      "de:home",
      "de:checkout",
    ]);
  });

  it("falls back to {locale}.ext and filters unknown locales", () => {
    const entries = parseGlob(
      { "./messages/de.json": {}, "./messages/xx.json": {}, "./i18n/en/a.ts": {} },
      undefined,
      ["en", "de"],
    );
    expect(entries.map(({ locale, namespace }) => `${locale}:${namespace}`)).toEqual([
      "de:",
      "en:a",
    ]);
    expect(parseGlob({ "./a/b/c.ts": {} }, "{locale}.json", undefined)).toEqual([]);
  });

  it("supports brace alternatives and wildcards in the pattern", () => {
    const entries = parseGlob(
      { "./x/de/home.json": {}, "./x/de/home.yaml": {} },
      "x/{locale}/{namespace}.{json,ts}",
      undefined,
    );
    expect(entries).toHaveLength(1);
  });

  it("loads base namespaces with the locale and lazy ones on demand", async () => {
    const config = defineConfig({
      locales: ["en", "de"],
      catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
      lazy: ["checkout"],
    });
    const enMessages = { common: { a: "A" } } as const;
    const i18n = defineI18n({ config, messages: enMessages, load: glob(modules) });
    await i18n.intl.setLocale("de");
    expect(i18n.intl.t("common.a")).toBe("Ä");
    expect(i18n.intl.has("checkout.pay")).toBe(false);
    await i18n.intl.loadNamespace("checkout");
    expect(i18n.intl.has("checkout.pay")).toBe(true);
    await i18n.intl.loadNamespace("missing");
    await i18n.intl.loadNamespace("checkout", "en");
    expect(i18n.intl.has("checkout.pay", "en")).toBe(true);
  });

  it("never re-imports default-locale modules that messages already bundles", async () => {
    const imported: string[] = [];
    const lazyModule = (name: string, value: object) => () => {
      imported.push(name);
      return Promise.resolve(value);
    };
    const i18n = defineI18n({
      config: { locales: ["en", "de"], lazy: ["checkout", "help"] },
      messages: { common: { a: "A" }, checkout: { pay: "Pay" } },
      // A glob without the `!./locales/en/**` negation still loads correctly.
      load: glob({
        "./locales/en/common.ts": lazyModule("en/common", { common: { a: "A?" } }),
        "./locales/en/checkout.ts": lazyModule("en/checkout", { checkout: { pay: "Pay?" } }),
        "./locales/en/help.ts": lazyModule("en/help", { help: { faq: "FAQ" } }),
        "./locales/de/common.ts": lazyModule("de/common", { common: { a: "Ä" } }),
      }),
    });
    await i18n.intl.loadNamespace("checkout");
    await i18n.intl.loadNamespace("help");
    expect(i18n.intl.t("checkout.pay")).toBe("Pay");
    expect(i18n.intl.has("help.faq")).toBe(true);
    expect(imported).toEqual(["en/help"]);
  });

  it("uses default exports and glob options over the config", async () => {
    const i18n = defineI18n({
      config: { locales: ["en", "de"] },
      messages: { home: { title: "Welcome" } },
      load: glob(modules, { lazy: ["checkout", "common"] }),
    });
    await i18n.intl.setLocale("de");
    expect(i18n.intl.t("home.title")).toBe("Willkommen");
    expect(i18n.intl.has("common.a")).toBe(false);
  });

  it("makes eager globs available synchronously and derives locales without a config", () => {
    const i18n = defineI18n({
      messages: { title: "Hi" },
      load: glob({ "./l/de.json": { default: { title: "Hallo" } } }),
    });
    expect(i18n.locales).toEqual(["en", "de"]);
    expect(i18n.forLocale("de").t("title")).toBe("Hallo");
  });
});

describe("ready() and persistence", () => {
  const storage = new Map<string, string>();
  const html = { lang: "" };
  let cookie = "";

  const stubBrowser = (languages: readonly string[], blocked = false): void => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {
      documentElement: html,
      get cookie() {
        return cookie;
      },
      set cookie(value: string) {
        cookie =
          cookie.length > 0 ? `${cookie}; ${value.split(";")[0]}` : (value.split(";")[0] ?? "");
      },
    });
    vi.stubGlobal("navigator", { languages, language: languages[0] });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        if (blocked) throw new Error("SecurityError");
        return storage.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (blocked) throw new Error("SecurityError");
        storage.set(key, value);
      },
    });
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    storage.clear();
    html.lang = "";
    cookie = "";
  });

  it("resolves immediately outside the browser", async () => {
    const i18n = defineI18n({ messages: en, load: { de } });
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("en");
  });

  it("negotiates navigator.languages, stores the choice and syncs <html lang>", async () => {
    stubBrowser(["de-CH", "en"]);
    const i18n = defineI18n({ messages: en, load: { de: () => Promise.resolve(de) } });
    const ready = i18n.ready();
    expect(i18n.ready()).toBe(ready);
    await ready;
    expect(i18n.intl.getLocale()).toBe("de");
    expect(storage.get("locale")).toBe("de");
    expect(html.lang).toBe("de");
    await i18n.intl.setLocale("en");
    expect(storage.get("locale")).toBe("en");
    expect(html.lang).toBe("en");
  });

  it("prefers the stored locale over the browser languages", async () => {
    stubBrowser(["de"]);
    storage.set("locale", "en");
    const i18n = defineI18n({ messages: en, load: { de } });
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("en");
  });

  it("falls back to the default when storage is blocked and nothing matches", async () => {
    stubBrowser(["ja"], true);
    const i18n = defineI18n({ messages: en, load: { de } });
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("en");
    expect(html.lang).toBe("en");
  });

  it("persists to a cookie with a custom key", async () => {
    stubBrowser(["en"]);
    cookie = "other=1; lang=de";
    const i18n = defineI18n({
      messages: en,
      load: { de },
      persist: { storage: "cookie", key: "lang" },
    });
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("de");
    expect(cookie).toContain("lang=de");
  });

  it("negotiates navigator.languages with the rules of matchLocale", async () => {
    const locales = ["en", "de", "zh-Hans", "zh-Hant", "fr-BE", "fr-FR", "pt-PT", "pt-BR"];
    const pick = async (languages: readonly string[]): Promise<string> => {
      stubBrowser(languages);
      storage.clear();
      const i18n = defineI18n({
        locales,
        messages: en,
        load: () => Promise.resolve({}),
        persist: false,
      });
      await i18n.ready();
      const picked = i18n.intl.getLocale();
      // The server-side negotiation agrees.
      expect(matchLocale(languages, locales, "en") ?? "en").toBe(picked);
      return picked;
    };
    // Exact (ignoring case), then truncated.
    expect(await pick(["DE"])).toBe("de");
    expect(await pick(["de-CH", "en"])).toBe("de");
    // Never across the likely script: zh-TW is Traditional, zh-CN Simplified.
    expect(await pick(["zh-TW"])).toBe("zh-Hant");
    expect(await pick(["zh-CN"])).toBe("zh-Hans");
    expect(await pick(["zh"])).toBe("zh-Hans");
    // The closest variant: same likely region first, then declaration order.
    expect(await pick(["pt"])).toBe("pt-BR");
    expect(await pick(["fr-CA"])).toBe("fr-BE");
    // A later, explicitly listed variant of the same language wins over the closest one.
    expect(await pick(["fr-CA", "fr-FR"])).toBe("fr-FR");
    expect(await pick(["ja", "fr", "en"])).toBe("fr-FR");
    expect(await pick(["ja", "not a tag"])).toBe("en");
  });

  it("keeps the choice in memory with persist: false", async () => {
    stubBrowser(["de"]);
    const i18n = defineI18n({ messages: en, load: { de }, persist: false });
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("de");
    expect(storage.size).toBe(0);
    expect(html.lang).toBe("de");
  });

  it("falls back to the default locale, reports, and retries when the first load fails", async () => {
    stubBrowser(["de"]);
    let online = false;
    const onLoadError = vi.fn<(error: unknown, context: { readonly locale: string }) => void>();
    const i18n = defineI18n({
      messages: en,
      load: {
        de: () => (online ? Promise.resolve(de) : Promise.reject(new Error("offline"))),
      },
      persist: "localStorage",
      onLoadError,
    });
    await expect(i18n.ready()).resolves.toBeUndefined();
    expect(i18n.intl.getLocale()).toBe("en");
    expect(html.lang).toBe("en");
    expect(onLoadError).toHaveBeenCalledWith(new Error("offline"), { locale: "de" });
    online = true;
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("de");
    expect(html.lang).toBe("de");
    expect(i18n.ready()).toBe(i18n.ready());
  });

  it("reports a failed first load with console.error in development by default", async () => {
    stubBrowser(["de"]);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const i18n = defineI18n({ messages: en, load: { de: () => Promise.reject(new Error("x")) } });
    await i18n.ready();
    expect(error).toHaveBeenCalledWith('[typedintl] Failed to load locale "de":', new Error("x"));
    error.mockRestore();
  });
});

describe("defineI18n: lazyMessages()", () => {
  const th = { hello: "สวัสดี {name}", nav: { home: "หน้าแรก" } };

  it("loads the default locale through `load`, like every other locale", async () => {
    const enLoads = vi.fn<() => Promise<{ default: typeof en }>>(() =>
      Promise.resolve({ default: en }),
    );
    const i18n = defineI18n({
      messages: lazyMessages<typeof en>(),
      locales: ["en", "th"],
      missing: "empty",
      load: { en: enLoads, th: () => Promise.resolve({ default: th }) },
    });
    expect(i18n.intl.t("nav.home")).toBe("");
    expect(enLoads).not.toHaveBeenCalled();
    const view = await i18n.preload("en");
    expect(enLoads).toHaveBeenCalledOnce();
    expect(view.t("hello", { name: "Ada" })).toBe("Hello, Ada!");
    expect((await i18n.preload("th")).t("nav.home")).toBe("หน้าแรก");
  });

  it("loads every default-locale module of a glob instead of skipping it as bundled", async () => {
    const modules = {
      "./locales/nav/en.ts": () => Promise.resolve({ default: en.nav }),
      "./locales/nav/th.ts": () => Promise.resolve({ default: th.nav }),
    };
    const i18n = defineI18n({
      messages: lazyMessages<{ nav: { home: string } }>(),
      locales: ["en", "th"],
      load: glob(modules, { pattern: "locales/{namespace}/{locale}.ts" }),
    });
    expect((await i18n.preload("en")).t("nav.home")).toBe("Home");
    await i18n.intl.setLocale("th");
    expect(i18n.intl.t("nav.home")).toBe("หน้าแรก");
  });
});
