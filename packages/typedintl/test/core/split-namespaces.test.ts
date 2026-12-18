import { describe, expect, it, vi } from "vitest";
import {
  catalogFromGlob,
  defineI18n,
  lazyMessages,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import {
  namespaceChunks as emptyChunks,
  namespacePreloadLinks as stubLinks,
} from "../../src/split/chunks/index.js";
import {
  createNamespaceSet,
  hydrateNamespaces,
  type NamespaceChunks,
  type NamespacePreloader,
  namespacePreloadLinks,
  splitCatalog,
  splitNamespaces,
} from "../../src/split/index.js";

type Contract = {
  readonly pages: {
    readonly shared: string;
    readonly home: { readonly title: string; readonly hello: string };
    readonly auth: { readonly title: string; readonly login: { readonly submit: string } };
  };
  readonly common: { readonly ok: string };
};

const PATTERN = "locales/{namespace}/{locale}.ts";

/** Namespace modules as a bundler would see them: `locales/<namespace path>/<locale>.ts`. */
const MODULES: Readonly<Record<string, Record<string, unknown>>> = {
  "./locales/pages/en.ts": { shared: "Pages" },
  "./locales/pages/home/en.ts": { title: "Home", hello: "Hi {name}" },
  "./locales/pages/home/th.ts": { title: "หน้าแรก" },
  "./locales/pages/auth/en.ts": { title: "Sign in" },
  "./locales/pages/auth/th.ts": { title: "เข้าสู่ระบบ" },
  "./locales/pages/auth/login/en.ts": { submit: "Log in" },
  "./locales/pages/auth/login/th.ts": { submit: "เข้า" },
  "./locales/common/en.ts": { ok: "OK" },
  "./locales/common/th.ts": { ok: "ตกลง" },
};

/** A lazy `import.meta.glob` of `MODULES` (optionally one locale), recording each import. */
function lazyGlob(locale?: string) {
  const calls: string[] = [];
  const modules: Record<string, () => Promise<unknown>> = {};
  for (const [path, catalog] of Object.entries(MODULES)) {
    if (locale !== undefined && !path.endsWith(`/${locale}.ts`)) continue;
    modules[path] = () => {
      calls.push(path.replace("./locales/", "").replace(/\.ts$/u, ""));
      return Promise.resolve({ default: catalog, [Symbol.toStringTag]: "Module" });
    };
  }
  return { calls, modules };
}

/** A split app: one lazy glob of every locale's namespace modules. */
function splitGlobApp(onMissing?: (event: MissingTranslationEvent) => void) {
  const { calls, modules } = lazyGlob();
  const i18n = defineI18n({
    locales: ["en", "th"],
    messages: lazyMessages<Contract>(),
    load: splitNamespaces(modules, { pattern: PATTERN }),
    onMissing,
  });
  return { calls, i18n };
}

/** A split app shaped like a large production app: a `load` map of per-locale `splitCatalog` modules. */
function splitMapApp() {
  const en = lazyGlob("en");
  const th = lazyGlob("th");
  const indexes: string[] = [];
  const i18n = defineI18n({
    locales: ["en", "th"],
    messages: lazyMessages<Contract>(),
    load: splitNamespaces({
      en: () => {
        indexes.push("en");
        return Promise.resolve({
          default: splitCatalog(en.modules, { pattern: PATTERN, locale: "en" }),
        });
      },
      th: () => {
        indexes.push("th");
        return Promise.resolve({
          default: splitCatalog(th.modules, { pattern: PATTERN, locale: "th" }),
        });
      },
    }),
  });
  const calls = (): string[] => [...en.calls, ...th.calls].toSorted();
  return { calls, i18n, indexes };
}

/** Lets pending imports and merges settle. */
const flush = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe("splitNamespaces over a lazy glob", () => {
  const parent = { "./locales/pages/en.ts": { default: { home: { title: "Parent" } } } };
  const child = { "./locales/pages/home/en.ts": { default: { title: "Child" } } };
  for (const path of ["pages", "pages.home"] as const) {
    it.each([
      ["Child", { ...parent, ...child }],
      ["Parent", { ...child, ...parent }],
    ] as const)(`loading ${path} uses the last module's title (%s)`, async (expected, modules) => {
      const app = defineI18n({
        locales: ["en"],
        messages: lazyMessages<Contract>(),
        load: splitNamespaces(modules, { pattern: PATTERN }),
      });
      const view = await app.preload("en", { namespaces: [path] });
      expect(view.t("pages.home.title")).toBe(expected);
    });
  }

  it("preload loads only the named namespaces, their ancestors, and the fallback chain", async () => {
    const { calls, i18n } = splitGlobApp();
    const th = await i18n.preload("th", { namespaces: ["pages.home"] });
    expect(calls.toSorted()).toEqual(["pages/en", "pages/home/en", "pages/home/th"]);
    expect(th.t("pages.home.title")).toBe("หน้าแรก");
    expect(th.t("pages.home.hello", { name: "Ada" })).toBe("Hi Ada");
    // Loaded once: a second preload imports nothing.
    await i18n.preload("th", { namespaces: ["pages.home"] });
    expect(calls).toHaveLength(3);
    // The ancestor module only gave its `home` subtree; its own keys come with its namespace.
    await i18n.preload("th", { namespaces: ["pages"] });
    expect(th.t("pages.shared")).toBe("Pages");
  });

  it("a shallower path loads every namespace below it, a deeper one the namespaces holding it", async () => {
    const { calls, i18n } = splitGlobApp();
    await i18n.preload("th", { namespaces: ["pages.auth"] });
    expect(calls.toSorted()).toEqual([
      "pages/auth/en",
      "pages/auth/login/en",
      "pages/auth/login/th",
      "pages/auth/th",
      "pages/en",
    ]);
    const deep = splitGlobApp();
    const view = await deep.i18n.preload("th", { namespaces: ["pages.auth.login"] });
    expect(deep.calls.toSorted()).toEqual([
      "pages/auth/en",
      "pages/auth/login/en",
      "pages/auth/login/th",
      "pages/auth/th",
      "pages/en",
    ]);
    expect(view.t("pages.auth.login.submit")).toBe("เข้า");
  });

  it("the base catalog of a split locale holds no namespace", async () => {
    const { calls, i18n } = splitGlobApp();
    await i18n.preload("th");
    await i18n.intl.setLocale("th");
    expect(calls).toEqual([]);
  });

  it("reports a key of an unloaded namespace as not-loaded, never silently, and loads it", async () => {
    const events: MissingTranslationEvent[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, i18n } = splitGlobApp((event) => {
      events.push(event);
    });
    const th = await i18n.preload("th", { namespaces: ["common"] });
    expect(th.t("pages.auth.title")).toBe("pages.auth.title");
    expect(events).toEqual([
      { locale: "th", key: "pages.auth.title", reason: "not-loaded", namespace: "pages.auth" },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('namespace "pages.auth" loaded'));
    await flush();
    expect(calls).toContain("pages/auth/th");
    expect(th.t("pages.auth.title")).toBe("เข้าสู่ระบบ");
    warn.mockRestore();
  });

  it("a plain miss in a loaded namespace stays a plain miss", async () => {
    const events: MissingTranslationEvent[] = [];
    const { i18n } = splitGlobApp((event) => {
      events.push(event);
    });
    const th = await i18n.preload("th", { namespaces: ["common"] });
    const anyT: (key: string) => unknown = th.t;
    expect(anyT("common.nope")).toBe("common.nope");
    expect(events).toEqual([{ locale: "th", key: "common.nope" }]);
  });

  it("a key served by a fallback while its own namespace is unloaded is reported too", async () => {
    const events: MissingTranslationEvent[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { i18n } = splitGlobApp((event) => {
      events.push(event);
    });
    await i18n.preload("en", { namespaces: ["common"] });
    const th = i18n.forLocale("th");
    expect(th.t("common.ok")).toBe("OK");
    expect(events).toEqual([
      {
        locale: "th",
        key: "common.ok",
        fallbackLocale: "en",
        reason: "not-loaded",
        namespace: "common",
      },
    ]);
    await flush();
    expect(th.t("common.ok")).toBe("ตกลง");
    warn.mockRestore();
  });

  it("the render hook resolves once the namespace and its fallbacks loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, i18n } = splitGlobApp();
    const th = i18n.forLocale("th");
    const hook: unknown = Reflect.get(th, Symbol.for("typedintl.ensure"));
    const ensure = (namespace: string): unknown =>
      typeof hook === "function" ? Reflect.apply(hook, undefined, [namespace]) : "no hook";
    const pending: unknown = ensure("pages.home");
    expect(pending).toBeInstanceOf(Promise);
    expect(ensure("pages.home")).toBe(pending);
    await pending;
    expect(calls.toSorted()).toEqual(["pages/en", "pages/home/en", "pages/home/th"]);
    expect(ensure("pages.home")).toBeUndefined();
    expect(th.t("pages.home.title")).toBe("หน้าแรก");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("loaded during render"));
    warn.mockRestore();
  });

  it("onRenderLoad hears each render-time load once, in place of the warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const seen: string[] = [];
    const { modules } = lazyGlob();
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<Contract>(),
      load: splitNamespaces(modules, {
        pattern: PATTERN,
        onRenderLoad: (locale, namespace) => {
          seen.push(`${locale}:${namespace}`);
        },
      }),
    });
    const hook: unknown = Reflect.get(i18n.forLocale("th"), Symbol.for("typedintl.ensure"));
    const ensure = (namespace: string): unknown =>
      typeof hook === "function" ? Reflect.apply(hook, undefined, [namespace]) : "no hook";
    const pending = ensure("common");
    expect(ensure("common")).toBe(pending);
    await pending;
    expect(ensure("common")).toBeUndefined();
    expect(seen).toEqual(["th:common"]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("without a React binding, a locale switch loads every loaded namespace", async () => {
    const { calls, i18n } = splitGlobApp();
    await i18n.preload("en", { namespaces: ["common", "pages.auth"] });
    calls.length = 0;
    await i18n.intl.setLocale("th");
    expect(calls.toSorted()).toEqual(["common/th", "pages/auth/login/th", "pages/auth/th"]);
  });

  it("a mounted unscoped useTranslations() switches with every loaded namespace", async () => {
    const { calls, i18n } = splitGlobApp();
    await i18n.preload("en", { namespaces: ["common", "pages.auth"] });
    const hook: unknown = Reflect.get(i18n.intl, Symbol.for("typedintl.retain"));
    const retain = (namespace: string): unknown =>
      typeof hook === "function" ? Reflect.apply(hook, undefined, [namespace]) : undefined;
    const releaseCommon = retain("common");
    const releaseAll = retain("");
    calls.length = 0;
    await i18n.intl.setLocale("th");
    expect(calls.toSorted()).toEqual(["common/th", "pages/auth/login/th", "pages/auth/th"]);
    // Released (twice: a no-op), only `common` stays mounted, and it loaded in `en` already.
    if (typeof releaseAll === "function") Reflect.apply(releaseAll, undefined, []);
    if (typeof releaseAll === "function") Reflect.apply(releaseAll, undefined, []);
    await i18n.preload("th", { namespaces: ["pages.home"] });
    calls.length = 0;
    await i18n.intl.setLocale("en");
    expect(calls).toEqual([]);
    expect(typeof releaseCommon).toBe("function");
  });

  it("a failed namespace load rejects preload, and a later preload retries it", async () => {
    let fail = true;
    const i18n = defineI18n({
      locales: ["en"],
      messages: lazyMessages<Contract>(),
      load: splitNamespaces(
        {
          "./locales/common/en.ts": () =>
            fail
              ? Promise.reject(new Error("offline"))
              : Promise.resolve({ default: { ok: "OK" } }),
        },
        { pattern: PATTERN },
      ),
    });
    await expect(i18n.preload("en", { namespaces: ["common"] })).rejects.toThrow("offline");
    fail = false;
    const en = await i18n.preload("en", { namespaces: ["common"] });
    expect(en.t("common.ok")).toBe("OK");
  });
});

describe("splitNamespaces over a locale map of splitCatalog indexes", () => {
  it("loading a locale imports its namespace index only", async () => {
    const { calls, i18n, indexes } = splitMapApp();
    await i18n.preload("th");
    expect(indexes.toSorted()).toEqual(["en", "th"]);
    expect(calls()).toEqual([]);
  });

  it("preload loads the index, then the namespaces of the locale and its fallbacks", async () => {
    const { calls, i18n } = splitMapApp();
    const th = await i18n.preload("th", { namespaces: ["common", "pages.home"] });
    expect(calls()).toEqual([
      "common/en",
      "common/th",
      "pages/en",
      "pages/home/en",
      "pages/home/th",
    ]);
    expect(th.t("common.ok")).toBe("ตกลง");
    expect(th.t("pages.home.hello", { name: "Ada" })).toBe("Hi Ada");
  });

  it("loadNamespace before the locale loaded loads its index first", async () => {
    const { calls, i18n, indexes } = splitMapApp();
    await i18n.intl.loadNamespace("common", "th");
    expect(indexes.toSorted()).toEqual(["en", "th"]);
    expect(calls()).toEqual(["common/en", "common/th"]);
    expect(i18n.forLocale("th").t("common.ok")).toBe("ตกลง");
  });

  it("an eager catalogFromGlob still bundles the whole locale", async () => {
    const eager = Object.fromEntries(
      Object.entries(MODULES)
        .filter(([path]) => path.endsWith("/th.ts"))
        .map(([path, catalog]) => [path, { default: catalog }]),
    );
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<Contract>(),
      load: {
        th: () =>
          Promise.resolve({ default: catalogFromGlob(eager, { pattern: PATTERN, locale: "th" }) }),
      },
    });
    const th = await i18n.preload("th");
    expect(th.t("pages.auth.login.submit")).toBe("เข้า");
    expect(th.t("common.ok")).toBe("ตกลง");
  });
});

describe("split namespaces: server render state for hydration", () => {
  it("dehydrates the namespaces one request preloaded and hydrates the same set", async () => {
    const server = splitMapApp();
    const request = createNamespaceSet(server.i18n);
    await request.preload("th", ["pages.home", "common"]);
    const view = server.i18n.forLocale("th");
    // Another request on the same instance: never in this request's state.
    await server.i18n.preload("th", { namespaces: ["pages.auth"] });
    const state: unknown = JSON.parse(JSON.stringify(request.dehydrate()));
    // `th`'s `pages.home` lacks `hello`: the page needs `en`'s too, which a browser loads on demand.
    expect(state).toEqual({ th: ["pages.home", "common"], en: ["pages.home"] });

    const client = splitMapApp();
    await hydrateNamespaces(client.i18n, state);
    expect(client.calls()).toEqual([
      "common/en",
      "common/th",
      "pages/en",
      "pages/home/en",
      "pages/home/th",
    ]);
    const hydrated = client.i18n.forLocale("th");
    for (const key of ["pages.home.title", "common.ok"] as const) {
      expect(hydrated.t(key)).toBe(view.t(key));
    }
  });

  it("a namespace set skips preload once the locale and its namespaces loaded", async () => {
    const { i18n } = splitMapApp();
    const preload = vi.fn<typeof i18n.preload>(i18n.preload);
    const request = createNamespaceSet({ ...i18n, preload });
    await request.preload("th", ["common", "pages.home"]);
    expect(preload).toHaveBeenCalledTimes(1);
    await request.preload("th", ["common", "pages.home"]);
    expect(preload).toHaveBeenCalledTimes(1);
    await request.preload("th", ["common", "pages.auth"]);
    expect(preload).toHaveBeenLastCalledWith("th", { namespaces: ["common", "pages.auth"] });
    expect(request.dehydrate()).toEqual({
      th: ["common", "pages.home", "pages.auth"],
      en: ["pages.home"],
    });
  });

  it("a warm preload returns undefined, and each request records only its own", async () => {
    const { calls, i18n } = splitMapApp();
    const request = createNamespaceSet(i18n);
    const cold = request.preload("th", ["common"]);
    expect(cold).toBeInstanceOf(Promise);
    await cold;
    expect(request.preload("th", ["common"])).toBeUndefined();
    const loaded = calls();
    // The next request on the warm instance: no promise and no import for what loaded.
    const next = createNamespaceSet(i18n);
    expect(next.preload("th", ["common"])).toBeUndefined();
    await next.preload("th", ["pages.home"]);
    expect(next.preload("th", ["pages.home", "common"])).toBeUndefined();
    expect(calls().length).toBeGreaterThan(loaded.length);
    expect(request.dehydrate()).toEqual({ th: ["common"] });
    expect(next.dehydrate()).toEqual({ th: ["common", "pages.home"], en: ["pages.home"] });
    expect(createNamespaceSet(i18n).dehydrate()).toEqual({});
  });

  it("records paths inside a module by name, and drops names no module holds", async () => {
    const { i18n } = splitMapApp();
    const request = createNamespaceSet(i18n);
    await request.preload("th", ["pages.home"]);
    // A path inside a loaded module and a name no module holds (outside the type, as names from
    // requests can be): nothing to load.
    const names = ["pages.home.title", "nope"];
    expect(Reflect.apply(request.preload, undefined, ["th", names])).toBeUndefined();
    request.record("th", "nope.unknown");
    expect(request.dehydrate()).toEqual({
      th: ["pages.home", "pages.home.title"],
      en: ["pages.home"],
    });
  });

  it("a bundled default locale needs no load, so its preload returns undefined", async () => {
    const { modules } = lazyGlob("th");
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: {
        pages: {
          shared: "Pages",
          home: { title: "Home", hello: "Hi {name}" },
          auth: { title: "Sign in", login: { submit: "Log in" } },
        },
        common: { ok: "OK" },
      },
      load: splitNamespaces(modules, { pattern: PATTERN }),
    });
    const request = createNamespaceSet(i18n);
    expect(request.preload("en", ["common", "pages.home"])).toBeUndefined();
    await request.preload("th", ["common"]);
    expect(request.dehydrate()).toEqual({ en: ["common", "pages.home"], th: ["common"] });
  });

  it("hydrateNamespaces ignores unknown locales and values that are not namespace lists", async () => {
    const client = splitMapApp();
    await hydrateNamespaces(client.i18n, null);
    await hydrateNamespaces(client.i18n, ["th"]);
    await hydrateNamespaces(client.i18n, {
      xx: ["common"],
      th: "common",
      en: [1, "", "x".repeat(600)],
    });
    await hydrateNamespaces(client.i18n, JSON.parse('{"__proto__": {"th": ["common"]}}'));
    expect(client.calls()).toEqual([]);
  });

  it("a namespace set records nothing for an unknown locale and rejects like preload", async () => {
    const { i18n } = splitMapApp();
    const request = createNamespaceSet(i18n);
    // A locale outside the type, as a route param could be at runtime.
    const pending: unknown = Reflect.apply(request.preload, undefined, ["xx", ["common"]]);
    await expect(pending).rejects.toThrow('Unknown locale "xx"');
    expect(request.dehydrate()).toEqual({});
  });
});

/** Runs `make` as in a browser (`window` defined when the source resolves). */
function inBrowser<T>(make: () => T): T {
  vi.stubGlobal("window", {});
  try {
    return make();
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("split namespaces in the browser: fallbacks load on demand", () => {
  it("a complete namespace downloads no fallback module, and no fallback index", async () => {
    const glob = inBrowser(() => splitGlobApp());
    await glob.i18n.preload("th", { namespaces: ["common", "pages.auth"] });
    expect(glob.calls.toSorted()).toEqual(["common/th", "pages/auth/login/th", "pages/auth/th"]);
    expect(glob.i18n.forLocale("th").t("common.ok")).toBe("ตกลง");

    const map = inBrowser(() => splitMapApp());
    await map.i18n.preload("th", { namespaces: ["common"] });
    expect(map.indexes).toEqual(["th"]);
    expect(map.calls()).toEqual(["common/th"]);
  });

  it("a key the locale lacks loads its fallback's module, reports not-loaded, then falls back", async () => {
    const events: MissingTranslationEvent[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { calls, i18n } = inBrowser(() =>
      splitGlobApp((event) => {
        events.push(event);
      }),
    );
    const th = await i18n.preload("th", { namespaces: ["pages.home"] });
    expect(calls).toEqual(["pages/home/th"]);
    expect(th.t("pages.home.hello", { name: "Ada" })).toBe("pages.home.hello");
    expect(events).toEqual([
      { locale: "th", key: "pages.home.hello", reason: "not-loaded", namespace: "pages.home" },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("fell back from th to en"));
    await flush();
    // `en`'s `pages.home`, with the part of its ancestor module `pages` under it.
    expect(calls.toSorted()).toEqual(["pages/en", "pages/home/en", "pages/home/th"]);
    expect(th.t("pages.home.hello", { name: "Ada" })).toBe("Hi Ada");
    warn.mockRestore();
  });

  it("preloadFallbacks loads them with every namespace, as the server does", async () => {
    const { calls, i18n } = inBrowser(() => {
      const { calls: imports, modules } = lazyGlob();
      return {
        calls: imports,
        i18n: defineI18n({
          locales: ["en", "th"],
          messages: lazyMessages<Contract>(),
          load: splitNamespaces(modules, { pattern: PATTERN, preloadFallbacks: true }),
        }),
      };
    });
    await i18n.preload("th", { namespaces: ["common"] });
    expect(calls.toSorted()).toEqual(["common/en", "common/th"]);
  });

  it("a regional locale loads its parent with it, and only the default on demand", async () => {
    const files: Readonly<Record<string, Record<string, string>>> = {
      "./locales/common/en.ts": { ok: "OK", cancel: "Cancel" },
      "./locales/common/fr.ts": { ok: "D'accord", cancel: "Annuler" },
      "./locales/common/fr-CA.ts": { ok: "Correct" },
    };
    const calls: string[] = [];
    const modules: Record<string, () => Promise<unknown>> = {};
    for (const [path, catalog] of Object.entries(files)) {
      modules[path] = () => {
        calls.push(path);
        return Promise.resolve({ default: catalog });
      };
    }
    const i18n = inBrowser(() =>
      defineI18n({
        locales: ["en", "fr", "fr-CA"],
        messages: lazyMessages<{
          readonly common: { readonly ok: string; readonly cancel: string };
        }>(),
        load: splitNamespaces(modules, { pattern: PATTERN }),
      }),
    );
    const view = await i18n.preload("fr-CA", { namespaces: ["common"] });
    expect(calls.toSorted()).toEqual(["./locales/common/fr-CA.ts", "./locales/common/fr.ts"]);
    expect(view.t("common.cancel")).toBe("Annuler");
  });

  it("the server records a fallback only for a module that lacks some of its messages", async () => {
    const files: Readonly<Record<string, Record<string, string>>> = {
      // Simple syntax allows literal access to both keys, even in Thai.
      "./locales/cart/en.ts": { items_one: "{count} item", items_other: "{count} items" },
      "./locales/cart/th.ts": { items_other: "{count} ชิ้น" },
      "./locales/menu/en.ts": { open: "Open", close: "Close" },
      "./locales/menu/th.ts": { open: "เปิด" },
    };
    const modules: Record<string, () => Promise<unknown>> = {};
    for (const [path, catalog] of Object.entries(files)) {
      modules[path] = () => Promise.resolve({ default: catalog });
    }
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<{
        readonly cart: { readonly items_one: string; readonly items_other: string };
        readonly menu: { readonly open: string; readonly close: string };
      }>(),
      load: splitNamespaces(modules, { pattern: PATTERN }),
    });
    const request = createNamespaceSet(i18n);
    await request.preload("th", ["cart", "menu"]);
    expect(request.dehydrate()).toEqual({ th: ["cart", "menu"], en: ["cart", "menu"] });
    const browser = inBrowser(() =>
      defineI18n({
        locales: ["en", "th"],
        messages: lazyMessages<{ cart: { items_one: "{count} item" } }>(),
        load: splitNamespaces(modules, { pattern: PATTERN }),
      }),
    );
    await hydrateNamespaces(browser, request.dehydrate());
    expect(browser.forLocale("th").t("cart.items_one", { count: 1 })).toBe("1 item");
  });
});

describe("split namespaces: isLoaded", () => {
  it("shares a pending base load and retries a failed whole-locale import", async () => {
    const first = Promise.withResolvers<unknown>();
    let attempts = 0;
    const i18n = defineI18n({
      locales: ["en"],
      messages: lazyMessages<{ title: "Home" }>(),
      load: splitNamespaces(
        {
          "./locales/en.ts": () =>
            ++attempts === 1 ? first.promise : Promise.resolve({ default: { title: "Home" } }),
        },
        { pattern: "locales/{locale}.ts" },
      ),
    });
    const set = createNamespaceSet(i18n);
    const pending = set.preload("en", []);
    await flush();
    expect(set.isLoaded("en", [])).toBe(false);
    const concurrent = set.preload("en", []);
    first.reject(new Error("offline"));
    await expect(pending).rejects.toThrow("offline");
    await expect(concurrent).rejects.toThrow("offline");
    expect(attempts).toBe(1);
    expect(set.isLoaded("en", [])).toBe(false);
    expect(set.dehydrate()).toEqual({});
    await set.preload("en", []);
    expect(attempts).toBe(2);
    expect(set.isLoaded("en", [])).toBe(true);
    expect(i18n.intl.t("title")).toBe("Home");
  });

  it("answers for what a preload loaded, on every set of the instance, and loads nothing", async () => {
    const { calls, i18n } = splitGlobApp();
    const request = createNamespaceSet(i18n);
    expect(request.isLoaded("th", ["common"])).toBe(false);
    expect(request.isLoaded("th", [])).toBe(true);
    await flush();
    expect(calls).toEqual([]);
    await request.preload("th", ["common"]);
    expect(request.isLoaded("th", ["common"])).toBe(true);
    expect(request.isLoaded("th", ["common", "pages.home"])).toBe(false);
    expect(request.isLoaded("en", ["common"])).toBe(true);
    // Loaded by `i18n.preload`, not by a set: another set of the instance sees it too.
    await i18n.preload("th", { namespaces: ["pages.home"] });
    const other = createNamespaceSet(i18n);
    expect(other.isLoaded("th", ["common", "pages.home"])).toBe(true);
    // A question records nothing.
    expect(other.dehydrate()).toEqual({});
    expect(request.dehydrate()).toEqual({ th: ["common"] });
  });

  it("a path is loaded once every module at, above and below it merged", async () => {
    const { i18n } = splitGlobApp();
    const set = createNamespaceSet(i18n);
    await set.preload("th", ["pages.auth.login"]);
    expect(set.isLoaded("th", ["pages.auth.login"])).toBe(true);
    // `pages.auth` holds its own module too, which that load did not merge whole.
    expect(set.isLoaded("th", ["pages.auth"])).toBe(false);
    await set.preload("th", ["pages"]);
    expect(set.isLoaded("th", ["pages", "pages.auth", "pages.home"])).toBe(true);
  });

  it("answers for what hydration loaded", async () => {
    const client = splitMapApp();
    const set = createNamespaceSet(client.i18n);
    // The locale's index has not loaded: nothing of it has.
    expect(set.isLoaded("th", [])).toBe(false);
    await hydrateNamespaces(client.i18n, { th: ["pages.home"] });
    expect(set.isLoaded("th", ["pages.home"])).toBe(true);
    expect(set.isLoaded("th", ["common"])).toBe(false);
    expect(set.isLoaded("en", ["common"])).toBe(false);
  });

  it("answers for what a locale switch loaded for mounted namespaces", async () => {
    const { calls, i18n } = splitGlobApp();
    const set = createNamespaceSet(i18n);
    await set.preload("en", ["common", "pages.auth"]);
    const hook: unknown = Reflect.get(i18n.intl, Symbol.for("typedintl.retain"));
    if (typeof hook === "function") Reflect.apply(hook, undefined, ["common"]);
    expect(set.isLoaded("th", ["common"])).toBe(false);
    await i18n.intl.setLocale("th");
    // The switch loaded what is mounted, and only that.
    expect(set.isLoaded("th", ["common"])).toBe(true);
    expect(set.isLoaded("th", ["pages.auth"])).toBe(false);
    calls.length = 0;
    expect(set.preload("th", ["common"])).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("a name no module holds is loaded, an unknown locale never is", () => {
    const { i18n } = splitGlobApp();
    // Typed loosely, as a caller that takes names from a URL is.
    const set = createNamespaceSet<NamespacePreloader>(i18n);
    expect(set.isLoaded("en", ["nothing.here"])).toBe(true);
    expect(set.isLoaded("fr", [])).toBe(false);
    expect(set.isLoaded("__proto__", ["common"])).toBe(false);
  });

  it("a bundled locale is loaded from the start", () => {
    const { modules } = lazyGlob("th");
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: { common: { ok: "OK" } },
      load: splitNamespaces(modules, { pattern: PATTERN }),
    });
    const set = createNamespaceSet(i18n);
    expect(set.isLoaded("en", ["common"])).toBe(true);
    expect(set.isLoaded("th", ["common"])).toBe(false);
  });

  it("is false while a load is in flight and after it failed, true once a retry loaded", async () => {
    const { modules } = lazyGlob();
    let fail = true;
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const common = modules["./locales/common/th.ts"];
    modules["./locales/common/th.ts"] = async () => {
      await gate;
      if (fail) throw new Error("offline");
      return common?.();
    };
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<Contract>(),
      load: splitNamespaces(modules, { pattern: PATTERN }),
    });
    const set = createNamespaceSet(i18n);
    const pending = set.preload("th", ["common"]);
    await flush();
    expect(set.isLoaded("th", ["common"])).toBe(false);
    release();
    await expect(pending).rejects.toThrow("offline");
    expect(set.isLoaded("th", ["common"])).toBe(false);
    expect(set.dehydrate()).toEqual({});
    fail = false;
    await set.preload("th", ["common"]);
    expect(set.isLoaded("th", ["common"])).toBe(true);
  });

  it("without split namespaces, what a render recorded is not loaded", async () => {
    let loads = 0;
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<Contract>(),
      load: (locale) => {
        loads++;
        return Promise.resolve({ common: { ok: locale } });
      },
    });
    const set = createNamespaceSet(i18n);
    // `<IntlProvider namespaceSet>` records each `useTranslations`, loaded or not.
    set.record("th", "common");
    expect(set.dehydrate()).toEqual({ th: ["common"] });
    expect(set.isLoaded("th", ["common"])).toBe(false);
    expect(loads).toBe(0);
    // Loaded another way: the set cannot see it (as documented), and asks for nothing.
    await i18n.preload("th");
    const loaded = loads;
    expect(set.isLoaded("th", ["common"])).toBe(false);
    expect(loads).toBe(loaded);
  });

  it("without split namespaces, a locale is loaded once the set preloaded it", async () => {
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<Contract>(),
      load: (locale) => Promise.resolve({ common: { ok: locale } }),
    });
    const set = createNamespaceSet(i18n);
    expect(set.isLoaded("th", ["common"])).toBe(false);
    await set.preload("th", ["common"]);
    expect(set.isLoaded("th", ["common"])).toBe(true);
  });
});

const hrefs = (links: readonly { readonly href: string }[]): string[] =>
  links.map((link) => link.href);

describe("split namespaces: preload links", () => {
  const CHUNKS: NamespaceChunks = {
    base: "/",
    files: [
      "a/th-index.js",
      "a/common-th.js",
      "a/home-th.js",
      "a/dep.js",
      "a/auth-th.js",
      "a/login-th.js",
      "a/pages-en.js",
      "a/home-en.js",
    ],
    locales: {
      th: {
        "": [0],
        common: [1],
        "pages.home": [2, 3],
        "pages.auth": [4, 3],
        "pages.auth.login": [5],
      },
      en: { pages: [6], "pages.home": [7, 3] },
    },
  };
  it("names the chunks of each namespace, what it imports and what the locale needs, once", () => {
    const links = namespacePreloadLinks(CHUNKS, { th: ["common", "pages.home"] });
    expect(links).toEqual([
      { rel: "modulepreload", href: "/a/common-th.js" },
      { rel: "modulepreload", href: "/a/th-index.js" },
      { rel: "modulepreload", href: "/a/home-th.js" },
      { rel: "modulepreload", href: "/a/dep.js" },
    ]);
  });

  it("covers a path as a load does: the modules at, below and above it", () => {
    expect(hrefs(namespacePreloadLinks(CHUNKS, { th: ["pages.auth"] })).toSorted()).toEqual([
      "/a/auth-th.js",
      "/a/dep.js",
      "/a/login-th.js",
      "/a/th-index.js",
    ]);
    expect(hrefs(namespacePreloadLinks(CHUNKS, { en: ["pages.home.title"] })).toSorted()).toEqual([
      "/a/dep.js",
      "/a/home-en.js",
      "/a/pages-en.js",
    ]);
  });

  it("reads a namespace set, with the fallback namespaces its page needs", async () => {
    const { i18n } = splitMapApp();
    const request = createNamespaceSet(i18n);
    await request.preload("th", ["pages.home"]);
    // `th` lacks `pages.home.hello`: the set sends `en`'s `pages.home`, and the hints name it.
    expect(hrefs(namespacePreloadLinks(CHUNKS, request)).toSorted()).toEqual([
      "/a/dep.js",
      "/a/home-en.js",
      "/a/home-th.js",
      "/a/pages-en.js",
      "/a/th-index.js",
    ]);
  });

  it("prefixes the base, and skips what the build does not know", () => {
    const cdn = { ...CHUNKS, base: "https://cdn.example/app/" };
    expect(hrefs(namespacePreloadLinks(cdn, { th: ["common"] }))).toEqual([
      "https://cdn.example/app/a/common-th.js",
      "https://cdn.example/app/a/th-index.js",
    ]);
    const odd = Object.fromEntries([
      ["fr", ["common"]],
      ["__proto__", ["common"]],
      ["th", ["nothing", "__proto__", "constructor", ""]],
    ]);
    expect(hrefs(namespacePreloadLinks(CHUNKS, odd))).toEqual(["/a/th-index.js"]);
    const broken: NamespaceChunks = {
      base: "/",
      files: ["x.js"],
      locales: { th: { common: [7] } },
    };
    expect(namespacePreloadLinks(broken, { th: ["common"] })).toEqual([]);
  });

  it("the unfilled chunks module gives no hints", () => {
    expect(emptyChunks).toEqual({ base: "/", files: [], locales: {} });
    expect(namespacePreloadLinks(emptyChunks, { th: ["common"] })).toEqual([]);
    expect(stubLinks({ th: ["common"] })).toEqual([]);
  });

  it("warns once, outside production, when the map knows the locale but none of its names", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const chunks: NamespaceChunks = { ...CHUNKS };
      // The app's pattern names `home`; the build's named `pages.home`.
      expect(hrefs(namespacePreloadLinks(chunks, { th: ["home"] }))).toEqual(["/a/th-index.js"]);
      namespacePreloadLinks(chunks, { th: ["home", "cart"] });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('"th" (home)');
      expect(String(warn.mock.calls[0]?.[0])).toContain("pages.home");
      // A known name, a locale the map does not hold, an empty list: nothing to say.
      const quiet: NamespaceChunks = { ...CHUNKS };
      namespacePreloadLinks(quiet, { th: ["common", "nothing"], fr: ["home"], en: [] });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("does not warn for a namespace the entry holds, or a locale with only a whole-locale module", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const chunks: NamespaceChunks = {
        base: "/",
        files: ["a/th.js", "a/cart-en.js"],
        // `en`'s `home` is in the entry (listed with no files); `th` is one whole-locale module.
        locales: { en: { home: [], cart: [1] }, th: { "": [0] } },
      };
      expect(namespacePreloadLinks(chunks, { en: ["home"] })).toEqual([]);
      expect(
        hrefs(namespacePreloadLinks(chunks, { en: ["home.title"], th: ["home", "cart"] })),
      ).toEqual(["/a/th.js"]);
      expect(warn).not.toHaveBeenCalled();
      // A drifted name still warns.
      namespacePreloadLinks(chunks, { en: ["pages.home"] });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("is silent about unknown names in production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("NODE_ENV", "production");
    try {
      namespacePreloadLinks({ ...CHUNKS }, { th: ["home"] });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      warn.mockRestore();
    }
  });
});
