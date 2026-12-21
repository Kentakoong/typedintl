import { createElement, type FunctionComponent, Suspense } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type BundledNamespace,
  type CatalogObject,
  defaultWords,
  defineI18n,
  defineMessages,
} from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import {
  bundledWords,
  createNamespaceSet,
  defineBundled,
  hydrateNamespaces,
  namespaces,
  preloadNamespaces,
} from "../../src/namespace/index.js";
import { defineI18n as defineReactI18n, IntlProvider } from "../../src/providers/react/index.js";
import { ensure, flush, inBrowser, namespaceModules, retain } from "../helpers/namespaces.js";

let apps = 0;
/** A bundled namespace as the plugins define it: `en` the main language, each locale's module here. */
function bundled<const TEn extends CatalogObject>(
  files: { readonly en: TEn } & Readonly<Record<string, CatalogObject>>,
  locales: readonly string[] = ["en", "th"],
  id = `bundled${(apps += 1)}`,
): { readonly id: string; readonly handle: BundledNamespace<TEn> } {
  const modules: Record<string, unknown> = {};
  for (const [locale, words] of Object.entries(files)) {
    modules[locale] = {
      default: locale === "en" ? defineMessages(words, { bundled: true }) : words,
      [Symbol.toStringTag]: "Module",
    };
  }
  return { id, handle: defineBundled(id, locales, modules) };
}

const EN = { title: "Something broke", retry: "Try again, {name}" } as const;
const TH = { title: "มีบางอย่างผิดพลาด", retry: "ลองใหม่ {name}" } as const;

describe("bundledWords(namespace)", () => {
  it("reads every locale's words with no i18n instance, as data that is the same each time", () => {
    const { handle } = bundled({ en: EN, th: TH });
    const words = bundledWords(handle);
    expect(words).toEqual({ en: EN, th: TH });
    expect(bundledWords(handle)).toBe(words);
    expect(Object.isFrozen(words)).toBe(true);
    expect(Object.isFrozen(words["th"])).toBe(true);
  });

  it("freezes the words, deeply, in production too: every request of a server reads them", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const { handle } = bundled({ en: { deep: { a: "A" } }, th: { deep: { a: "ก" } } });
      const words = bundledWords(handle);
      expect(() => Object.assign(words["th"]?.deep ?? {}, { a: "x" })).toThrow(TypeError);
      expect(() => Object.assign(words, { th: {} })).toThrow(TypeError);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("freezes the arrays of a language file too, and what is in them", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const steps = [{ title: "Pay" }, ["Wait"]];
      const modules = { en: { default: { steps } }, th: { default: {} } };
      const words: unknown = bundledWords(defineBundled("arrays", ["en", "th"], modules));
      expect(words).toEqual({ en: { steps }, th: { steps } });
      expect(() => steps.push({ title: "x" })).toThrow(TypeError);
      expect(steps.map((step) => Object.isFrozen(step))).toEqual([true, true]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("throws for a language file with no words, naming it, rather than show the main language", () => {
    const en = { default: { title: "Title" } };
    for (const th of [{ default: undefined }, { th: { title: "ชื่อ" } }]) {
      expect(() => defineBundled("shop:fatal", ["en", "th"], { en, th })).toThrow(
        /"shop:fatal" has no words in th\b.*default export/u,
      );
    }
  });

  it("gives a locale without a file its parents' words, then the main language's", () => {
    const { handle } = bundled(
      {
        en: { title: "Title", deep: { a: "A", b: "B" } },
        de: { title: "Titel", deep: { a: "A (de)", b: "B (de)" } },
        "de-CH": { deep: { b: "B (ch)" } },
      },
      ["en", "de", "de-CH", "de-AT", "fr"],
    );
    expect(bundledWords(handle)).toEqual({
      en: { title: "Title", deep: { a: "A", b: "B" } },
      de: { title: "Titel", deep: { a: "A (de)", b: "B (de)" } },
      "de-CH": { title: "Titel", deep: { a: "A (de)", b: "B (ch)" } },
      "de-AT": { title: "Titel", deep: { a: "A (de)", b: "B (de)" } },
      fr: { title: "Title", deep: { a: "A", b: "B" } },
    });
  });

  it("answers a `missing` callback written before its instance exists", async () => {
    const { handle } = bundled({ en: { fallback: "(no words)" }, th: { fallback: "(ไม่มีคำ)" } });
    const modules = namespaceModules();
    const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "หน้าแรก" } });
    const i18n = defineI18n({
      load: namespaces(),
      locales: ["en", "th"],
      missing: (event) => bundledWords(handle)[event.locale]?.fallback ?? "",
    });
    const t = await i18n.forLocale("th").loadNamespace(home);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A key the catalog lacks
    expect(t("gone" as "title")).toBe("(ไม่มีคำ)");
  });

  it("names the import cycle that leaves the namespace undefined", () => {
    const early: unknown = undefined;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- What a bundle gives a module its own import is waiting for
    expect(() => bundledWords(early as BundledNamespace)).toThrow(
      /no namespace \(an import cycle/u,
    );
  });

  it("throws when the namespace was not compiled, never answering with the main language alone", () => {
    const uncompiled = defineMessages({ title: "Title" }, { bundled: true });
    expect(() => bundledWords(uncompiled)).toThrow(TypeError);
    expect(() => bundledWords(uncompiled)).toThrow("was not compiled with every locale's words");
    const lazy = namespaceModules().namespace("lazy", { en: { title: "Title" } });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A namespace that loads, as plain JavaScript may pass
    expect(() => bundledWords(lazy as BundledNamespace)).toThrow("defineMessages(words, { bundled");
    const lookalike: unknown = {};
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A value outside the types
    expect(() => bundledWords(lookalike as BundledNamespace)).toThrow(TypeError);
  });
});

describe("a bundled namespace counts as loaded", () => {
  it("translates, loads and preloads at once in every locale, with no load and no warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onRenderLoad = vi.fn<() => void>();
    const { handle, id } = bundled({ en: EN, th: TH }, ["en", "th", "fr"]);
    const i18n = inBrowser(() =>
      defineI18n({ load: namespaces({ onRenderLoad }), locales: ["en", "th", "fr"] }),
    );
    const th = i18n.forLocale("th");
    expect(th.t.scope(handle)("title")).toBe(TH.title);
    expect(th.t.scope(handle)("retry", { name: "Ada" })).toBe("ลองใหม่ Ada");
    expect(i18n.forLocale("fr").t.scope(handle)("title")).toBe(EN.title);
    expect(ensure(th, id)).toBeUndefined();
    expect((await th.loadNamespace(handle))("title")).toBe(TH.title);
    // The same settled promise each time, for `use()`, in a locale without a file too.
    const fr = i18n.forLocale("fr");
    const notified = vi.fn<() => void>();
    i18n.intl.subscribe(notified);
    await fr.loadNamespace(handle);
    expect(notified).not.toHaveBeenCalled();
    await i18n.preload("th", { namespaces: [handle] });
    expect(defaultWords(handle)).toEqual(EN);
    expect(i18n.forLocale("en").t.scope(handle)("title")).toBe(EN.title);
    expect(onRenderLoad).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("renders in another locale without suspending", () => {
    const { handle } = bundled({ en: EN, th: TH });
    const i18n = defineReactI18n({
      load: namespaces(),
      locales: ["en", "th"],
    });
    const Title = () => createElement("p", null, i18n.useTranslations(handle)("title"));
    const html = renderToString(
      createElement(
        IntlProvider,
        { intl: i18n.forLocale("th") },
        createElement(Suspense, { fallback: "loading" }, createElement(Title)),
      ),
    );
    expect(html).toContain(TH.title);
    expect(html).not.toContain("loading");
  });

  it("is in no set a render records; a page names it, with its words, for the browser", async () => {
    const modules = namespaceModules();
    const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "หน้าแรก" } });
    const { handle, id } = bundled({ en: EN, th: TH });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const set = createNamespaceSet(i18n);
    await set.preload("th", [home, handle]);
    // What a render of it records.
    set.record("th", id);
    // Named after what the render recorded: a browser build loads it before it hydrates, from
    // the words that go with the page (see below), with no request.
    const names = set.dehydrate()["th"]?.filter((name) => typeof name === "string");
    expect(names?.[0]).toBe(modules.id("home"));
    expect(names).toContain(id);

    // What a hoisted import starts.
    const before = modules.calls.length;
    preloadNamespaces([handle]);
    await flush();
    expect(modules.calls).toHaveLength(before);
  });

  it("an edited file (a dev server defines it again) is read at once, by words and translators", () => {
    const { handle, id } = bundled({ en: EN, th: TH });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    const { t } = i18n.forLocale("th");
    expect(t.scope(handle)("title")).toBe(TH.title);
    const edited = bundled({ en: EN, th: { ...TH, title: "แก้แล้ว" } }, ["en", "th"], id);
    expect(bundledWords(edited.handle)["th"]?.title).toBe("แก้แล้ว");
    // A module the server did not run again reads the new words too.
    expect(bundledWords(handle)["th"]?.title).toBe("แก้แล้ว");
    expect(i18n.forLocale("th").t.scope(edited.handle)("title")).toBe("แก้แล้ว");
  });

  it("the option written or removed while serving takes effect", async () => {
    const modules = namespaceModules();
    const files = { en: { title: "Home" }, th: { title: "หน้าแรก" } } as const;
    const lazy = modules.namespace("home", files);
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    const { handle } = bundled(files, ["en", "th"], modules.id("home"));
    expect(i18n.forLocale("th").t.scope(handle)("title")).toBe("หน้าแรก");
    expect(modules.calls).toEqual([]);
    const again = modules.namespace("home", { en: files.en, th: { title: "อีกครั้ง" } });
    expect((await i18n.forLocale("th").loadNamespace(again))("title")).toBe("อีกครั้ง");
    expect((await i18n.forLocale("th").loadNamespace(lazy))("title")).toBe("อีกครั้ง");
  });
});

/** A catalog module, as an import of it is. */
const moduleOf = (words: unknown): unknown => ({
  default: words,
  [Symbol.toStringTag]: "Module",
});

/** The app, in a browser from then on (until the test's `unstubAllGlobals`). */
function browserApp() {
  const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th", "de"] }));
  vi.stubGlobal("window", {});
  return i18n;
}

/** A bundled namespace as an app's browser build defines it: `en` here, each other locale loads. */
function lazyBundled(prefix: string, gate: { th?: Promise<void>; fail?: boolean } = {}) {
  const loads: string[] = [];
  const handle = defineBundled(
    `${prefix}:fatal`,
    ["en", "th", "de"],
    { en: moduleOf(defineMessages(EN, { bundled: true })) },
    {
      // As the plugin's loader wraps the import: the module a page carried, else the file's.
      th: async (carried?: unknown) => {
        if (carried !== undefined) return carried;
        loads.push("th");
        await gate.th;
        if (gate.fail === true) throw new Error("offline");
        return moduleOf(TH);
      },
    },
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- As the import of its main-language module is typed
  return { gate, handle: handle as unknown as BundledNamespace<typeof EN>, loads };
}

describe("a bundled namespace of a browser build: the main language, and the locale the app is in", () => {
  it("holds the main language's words at once, and loads nothing before the page's locale is known", async () => {
    const { handle, loads } = lazyBundled("lz1");
    browserApp();
    try {
      const words = bundledWords(handle);
      expect(words["en"]).toEqual(EN);
      // Not loaded: the main language's words, never a missing entry.
      expect(words["th"]).toEqual(EN);
      expect(words["de"]).toEqual(EN);
      await flush();
      expect(loads).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("loads the page's locale without a render, and the words read before see it", async () => {
    vi.stubGlobal("window", {});
    try {
      const { handle, loads } = lazyBundled("lz2");
      const words = bundledWords(handle);
      const i18n = browserApp();
      // What hydration does with the page's locale and the namespaces the server sent: none.
      const expected: unknown = Reflect.get(i18n.intl, Symbol.for("typedintl.expect"));
      if (typeof expected !== "function") throw new TypeError("no hydration hook");
      await Reflect.apply(expected, i18n.intl, ["th", []]);
      await flush();
      expect(loads).toEqual(["th"]);
      await i18n.intl.setLocale("th");
      expect(loads).toEqual(["th"]);
      expect(words["th"]).toEqual(TH);
      expect(Object.isFrozen(words["th"])).toBe(true);
      // A translator too, synchronously.
      expect(i18n.intl.t.scope(handle)("title")).toBe(TH.title);
      // A locale with no file: the main language's.
      expect(words["de"]).toEqual(EN);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a switch waits for the new locale's words; until it commits, the old locale's are there", async () => {
    vi.stubGlobal("window", {});
    try {
      // Held from the start: an instance of another test, in Thai, loads it as it is defined.
      const open = Promise.withResolvers<void>();
      const { handle, loads } = lazyBundled("lz3", { th: open.promise });
      const i18n = browserApp();
      // Read before the switch: the main language's words are in the instance by then.
      expect(i18n.intl.t.scope(handle)("title")).toBe(EN.title);
      // On screen, as a component that reads it is: a switch loads what is mounted.
      retain(i18n.intl, "lz3:fatal");
      const words = bundledWords(handle);
      const switching = i18n.intl.setLocale("th");
      await flush();
      // An error page thrown now renders the active locale, with no request.
      expect(loads).toEqual(["th"]);
      expect(i18n.intl.getLocale()).toBe("en");
      expect(words[i18n.intl.getLocale()]).toEqual(EN);
      expect(i18n.intl.t.scope(handle)("title")).toBe(EN.title);
      open.resolve();
      await switching;
      expect(i18n.intl.getLocale()).toBe("th");
      expect(words["th"]).toEqual(TH);
      expect(i18n.intl.t.scope(handle)("title")).toBe(TH.title);
      // Back: nothing loads again, and both locales stay.
      await i18n.intl.setLocale("en");
      expect(loads).toEqual(["th"]);
      expect(words["th"]).toEqual(TH);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a switch to another locale starts their load: an error page after it reads that locale", async () => {
    vi.stubGlobal("window", {});
    try {
      registry().watchers.clear();
      const modules = namespaceModules();
      const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "หน้าแรก" } });
      // Read by nothing: the error page's words.
      const fatal = lazyBundled("lz9");
      const i18n = browserApp();
      await i18n.intl.loadNamespace(home);
      await flush();
      expect(fatal.loads).toEqual([]);
      expect(bundledWords(fatal.handle)["th"]).toEqual(EN);
      // The switch loads what the app shows, and does not wait for the bundled words.
      await i18n.intl.setLocale("th");
      expect(fatal.loads).toEqual(["th"]);
      // An error thrown a moment later: its page is in Thai, as plain data and for a translator.
      await flush();
      expect(bundledWords(fatal.handle)[i18n.intl.getLocale()]).toEqual(TH);
      expect(i18n.intl.t.scope(fatal.handle)("title")).toBe(TH.title);
      expect(fatal.loads).toEqual(["th"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("once one of them loads a locale, the others load it too: an error page has its words", async () => {
    vi.stubGlobal("window", {});
    try {
      registry().watchers.clear();
      const shown = lazyBundled("lz7");
      const fatal = lazyBundled("lz8");
      const i18n = browserApp();
      expect(fatal.loads).toEqual([]);
      await i18n.forLocale("th").loadNamespace(shown.handle);
      await flush();
      // Never read, never asked for: there as plain data, and for a translator with no wait.
      expect(fatal.loads).toEqual(["th"]);
      expect(bundledWords(fatal.handle)["th"]).toEqual(TH);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a locale whose words cannot load shows the main language's, and the switch still happens", async () => {
    vi.stubGlobal("window", {});
    try {
      const { handle } = lazyBundled("lz4", { fail: true });
      const i18n = browserApp();
      await i18n.intl.setLocale("th");
      expect(i18n.intl.getLocale()).toBe("th");
      expect(bundledWords(handle)["th"]).toEqual(EN);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("one defined after the app started loads in the page's locale as it is defined", async () => {
    vi.stubGlobal("window", {});
    try {
      const i18n = browserApp();
      await i18n.intl.setLocale("th");
      const { handle, loads } = lazyBundled("lz5");
      await flush();
      expect(loads).toEqual(["th"]);
      expect(bundledWords(handle)["th"]).toEqual(TH);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** What a server render of `page` in Thai gives, inside a boundary that shows `wait`. */
const thaiPage = (i18n: { forLocale(locale: "th"): never }, page: FunctionComponent): string =>
  renderToString(
    createElement(
      IntlProvider,
      { intl: i18n.forLocale("th") },
      createElement(Suspense, { fallback: "wait" }, createElement(page)),
    ),
  );

/** A browser's React app, and a page of it that reads `handle`. */
function browserPage(make: () => BundledNamespace<typeof EN>) {
  // No app of another test is in the page: one that knows its locale loads what is defined.
  registry().watchers.clear();
  const i18n = inBrowser(() =>
    defineReactI18n({ load: namespaces(), locales: ["en", "th", "de", "de-CH"] }),
  );
  vi.stubGlobal("window", {});
  let handle: BundledNamespace<typeof EN> | undefined;
  const Page = () => createElement("p", null, i18n.useTranslations((handle ??= make()))("title"));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The app's own view, whatever its catalog
  const html = (): string => thaiPage(i18n as never, Page);
  return { html, i18n };
}

describe("a bundled namespace of a browser build never renders the main language first", () => {
  it("defined by a lazy chunk after the page hydrated: the render waits for the page's words", async () => {
    try {
      let loads: string[] = [];
      const { html, i18n } = browserPage(() => {
        const made = lazyBundled("w1");
        ({ loads } = made);
        return made.handle;
      });
      await hydrateNamespaces(i18n, { th: [] });
      const first = html();
      expect(first).toContain("wait");
      expect(first).not.toContain(EN.title);
      await flush();
      expect(loads).toEqual(["th"]);
      expect(html()).toContain(TH.title);
      expect(html()).not.toContain("wait");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("with no entry for the page's locale in the hydration state: the first render loads and waits", async () => {
    try {
      const made = lazyBundled("w2");
      const { html, i18n } = browserPage(() => made.handle);
      await hydrateNamespaces(i18n, {});
      expect(html()).not.toContain(EN.title);
      expect(html()).toContain("wait");
      await flush();
      expect(made.loads).toEqual(["th"]);
      expect(html()).toContain(TH.title);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a client-only app that starts in another locale waits too, with nothing hydrated", async () => {
    try {
      const made = lazyBundled("w3");
      const { html } = browserPage(() => made.handle);
      expect(html()).not.toContain(EN.title);
      await flush();
      expect(html()).toContain(TH.title);
      // And a render after: at once, the same words.
      expect(html()).not.toContain("wait");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the main language only once the load failed, and then without waiting again", async () => {
    try {
      const made = lazyBundled("w4", { fail: true });
      const { html } = browserPage(() => made.handle);
      expect(html()).not.toContain(EN.title);
      await flush();
      expect(html()).toContain(EN.title);
      expect(html()).not.toContain("wait");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("asks for the words again once the browser is back online, and shows them then", async () => {
    const listeners: (() => void)[] = [];
    try {
      const made = lazyBundled("w6", { fail: true });
      const { html } = browserPage(() => made.handle);
      vi.stubGlobal("addEventListener", (type: string, listener: () => void) => {
        if (type === "online") listeners.push(listener);
      });
      // Every listener: the bundled namespaces of other tests load with this one's locale.
      const online = (): void => {
        for (const listener of listeners.splice(0)) listener();
      };
      html();
      await flush();
      expect(html()).toContain(EN.title);
      // One wait for the browser, however many renders asked.
      const waiting = listeners.length;
      expect(waiting).toBeGreaterThan(0);
      html();
      await flush();
      expect(listeners).toHaveLength(waiting);
      // Still offline: the main language stays, and the browser is waited for again.
      online();
      await flush();
      expect(html()).toContain(EN.title);
      expect(listeners).toHaveLength(waiting);
      made.gate.fail = false;
      online();
      await flush();
      expect(html()).toContain(TH.title);
      expect(bundledWords(made.handle)["th"]).toEqual(TH);
      expect(listeners).toHaveLength(waiting - 1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hydration does not fail when the words cannot load, with or without onLoadError", async () => {
    try {
      const made = lazyBundled("w5", { fail: true });
      const { html, i18n } = browserPage(() => made.handle);
      const onLoadError = vi.fn<(error: unknown) => void>();
      // As the page names it (the server's words for it did not come, or were not usable).
      const state = { th: ["w5:fatal"] };
      await expect(hydrateNamespaces(i18n, state)).resolves.toBeUndefined();
      expect(made.loads.length).toBeGreaterThan(0);
      expect(html()).toContain(EN.title);
      // The load is not asked for again by a page that says nothing new, and is told of once.
      await expect(hydrateNamespaces(i18n, state, { onLoadError })).resolves.toBeUndefined();
      expect(onLoadError).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a page carries the words of its bundled namespaces in its locale", () => {
  it("the server sends the page locale's words, and its parents', never the main language's", () => {
    const { id } = bundled(
      { en: EN, th: TH, de: { title: "Kaputt" }, "de-CH": { retry: "Nomol, {name}" } },
      ["en", "th", "de", "de-CH"],
    );
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th", "de", "de-CH"] });
    const carriedIn = (locale: "en" | "th" | "de-CH"): unknown => {
      const set = createNamespaceSet(i18n);
      set.record(locale, id);
      const entry = set.dehydrate()[locale]?.find((name) => typeof name !== "string");
      // Of this namespace: the server holds those of the tests above too.
      return Object.fromEntries(
        Object.entries(entry ?? {}).flatMap(([file, byId]) =>
          byId[id] === undefined ? [] : [[file, byId[id]]],
        ),
      );
    };
    expect(carriedIn("th")).toEqual({ th: [TH] });
    expect(carriedIn("de-CH")).toEqual({
      "de-CH": [{ retry: "Nomol, {name}" }],
      de: [{ title: "Kaputt" }],
    });
    expect(carriedIn("en")).toEqual({});
  });

  it("sends what the words' file registers with them, where the build says a page can", () => {
    const id = `bundled${(apps += 1)}`;
    const registers = [[["{n} left", [0, ["n"], 9]], 2]];
    defineBundled(id, ["en", "th"], {
      en: moduleOf(defineMessages({ left: "{n} left" }, { bundled: true })),
      th: { default: { left: "เหลือ {n}" }, __typedintl_compiled: registers },
    });
    const set = createNamespaceSet(defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    set.record("th", id);
    const entry = set.dehydrate()["th"]?.find((name) => typeof name !== "string");
    expect(entry?.["th"]?.[id]).toEqual([{ left: "เหลือ {n}" }, registers]);
    // No character an HTML parser changes inside a script: the state is written into the page.
    expect(JSON.stringify(set.dehydrate())).not.toContain("\\u0000");
  });

  it("the browser renders them at once and requests nothing, before or after the namespace is defined", async () => {
    try {
      let late: ReturnType<typeof lazyBundled> | undefined;
      const { html, i18n } = browserPage(() => (late ??= lazyBundled("c2")).handle);
      const early = lazyBundled("c1");
      const state = JSON.parse(
        JSON.stringify({
          th: ["unknown", { th: { "c1:fatal": [TH], "c2:fatal": [TH] } }],
        }),
      ) as unknown;
      await hydrateNamespaces(i18n, state);
      // Defined before the page hydrated: there for the first render, and as plain data.
      expect(i18n.forLocale("th").t.scope(early.handle)("title")).toBe(TH.title);
      expect(bundledWords(early.handle)["th"]).toEqual(TH);
      // Defined by a chunk that runs later: one tick, no request.
      html();
      await flush();
      expect(html()).toContain(TH.title);
      expect(early.loads).toEqual([]);
      expect(late?.loads).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("bundledWords reads what the page carried at once, with no load and no app", async () => {
    try {
      registry().watchers.clear();
      const made = lazyBundled("c7");
      const words = bundledWords(made.handle);
      expect(words["th"]).toEqual(EN);
      const { i18n } = browserPage(() => made.handle);
      registry().watchers.clear();
      // The page names nothing here: only its words came.
      await hydrateNamespaces(i18n, { th: [{ th: { "c7:fatal": [TH] } }] });
      expect(words["th"]).toEqual(TH);
      expect(Object.isFrozen(words["th"])).toBe(true);
      expect(words["de"]).toEqual(EN);
      expect(made.loads).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a regional locale reads its parent's words, carried or requested, under its own", async () => {
    try {
      registry().watchers.clear();
      const i18n = inBrowser(() =>
        defineI18n({ load: namespaces(), locales: ["en", "de", "de-CH"] }),
      );
      vi.stubGlobal("window", {});
      const loads: string[] = [];
      const file = (locale: string, words: object) => (carried?: unknown) => {
        if (carried === undefined) loads.push(locale);
        return Promise.resolve(carried ?? moduleOf(words));
      };
      const regional = (id: string): BundledNamespace<typeof EN> =>
        defineBundled(
          id,
          ["en", "de", "de-CH"],
          { en: moduleOf(defineMessages(EN, { bundled: true })) },
          {
            de: file("de", { title: "Kaputt" }),
            "de-CH": file("de-CH", { retry: "Nomol, {name}" }),
          },
        );
      const carried = regional("r1:fatal");
      const requested = regional("r2:fatal");
      await hydrateNamespaces(i18n, {
        "de-CH": [
          {
            de: { "r1:fatal": [{ title: "Kaputt" }] },
            "de-CH": { "r1:fatal": [{ retry: "Nomol, {name}" }] },
          },
        ],
      });
      const { t } = i18n.forLocale("de-CH");
      for (const handle of [carried, requested]) {
        expect(t.scope(handle)("title")).toBe("Kaputt");
        expect(t.scope(handle)("retry", { name: "Ada" })).toBe("Nomol, Ada");
        expect(bundledWords(handle)["de-CH"]).toEqual({ title: "Kaputt", retry: "Nomol, {name}" });
      }
      // Only the namespace the page carried nothing of asked for its files.
      expect(loads.toSorted()).toEqual(["de", "de-CH"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("copies carried words without unsafe keys, and takes nothing that is not words", async () => {
    try {
      let made: ReturnType<typeof lazyBundled> | undefined;
      const { i18n } = browserPage(() => (made ??= lazyBundled("c3")).handle);
      made = lazyBundled("c3");
      const state = JSON.parse(
        `{"th":[{"th":{"c3:fatal":[{"title":"ไทย","__proto__":{"polluted":true}}],"c4:fatal":"no"},"de":"no"}]}`,
      ) as unknown;
      await hydrateNamespaces(i18n, state);
      expect(bundledWords(made.handle)["th"]).toEqual({ ...EN, title: "ไทย" });
      expect(Reflect.get({}, "polluted")).toBeUndefined();
      expect(made.loads).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a build that reads compiled messages takes carried words only with what they register", async () => {
    try {
      const loads: string[] = [];
      const registered: unknown[] = [];
      // As the plugin's loader wraps a locale's import where messages are compiled.
      const later = (carried?: unknown): Promise<unknown> => {
        const registers: unknown =
          typeof carried === "object" && carried !== null
            ? Reflect.get(carried, "__typedintl_compiled")
            : undefined;
        if (registers !== undefined) {
          registered.push(registers);
          return Promise.resolve(carried);
        }
        loads.push("th");
        return Promise.resolve(moduleOf(TH));
      };
      const define = (prefix: string): void => {
        defineBundled(
          `${prefix}:fatal`,
          ["en", "th"],
          { en: moduleOf(defineMessages(EN, { bundled: true })) },
          { th: later },
        );
      };
      registry().watchers.clear();
      const i18n = browserApp();
      define("c5");
      define("c6");
      await hydrateNamespaces(i18n, {
        th: [{ th: { "c5:fatal": [TH, [["x"]]], "c6:fatal": [TH] } }],
      });
      expect(registered).toEqual([[["x"]]]);
      expect(loads).toEqual(["th"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const DE = { title: "Kaputt", retry: "Nochmal, {name}" } as const;

/** A browser build's bundled namespace whose Thai file lacks `retry`, which the German one has. */
function partialBundled(id: string, gate: { fail?: boolean } = {}) {
  const loads: string[] = [];
  const file = (locale: string, words: object) => async (carried?: unknown) => {
    if (carried !== undefined) return carried;
    loads.push(locale);
    await Promise.resolve();
    if (gate.fail === true) throw new Error("503");
    return moduleOf(words);
  };
  const handle = defineBundled(
    id,
    ["en", "de", "th"],
    { en: moduleOf(defineMessages(EN, { bundled: true })) },
    { de: file("de", DE), th: file("th", { title: TH.title }) },
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- As the import of its main-language module is typed
  return { gate, handle: handle as unknown as BundledNamespace<typeof EN>, loads };
}

/** A browser's app whose locales fall back to German before the main language. */
function germanFirst() {
  registry().watchers.clear();
  // No page of another test: its `onLoadError` would hear of this one's files.
  delete registry().carried;
  const i18n = inBrowser(() =>
    defineI18n({ load: namespaces(), locales: ["en", "de", "th"], fallbackLocale: "de" }),
  );
  vi.stubGlobal("window", {});
  return i18n;
}

describe("a bundled namespace of a browser build reads the app's fallbackLocale as a server does", () => {
  it("a key the locale's file lacks is the fallback locale's, not the main language's", async () => {
    try {
      const made = partialBundled("fb1:fatal");
      const i18n = germanFirst();
      const thai = i18n.forLocale("th");
      await thai.loadNamespace(made.handle);
      expect(thai.t.scope(made.handle)("title")).toBe(TH.title);
      expect(thai.t.scope(made.handle)("retry", { name: "A" })).toBe("Nochmal, A");
      expect(made.loads.toSorted()).toEqual(["de", "th"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a switch to the locale loads the fallback locale's words with it", async () => {
    try {
      const made = partialBundled("fb2:fatal");
      const i18n = germanFirst();
      const release = retain(i18n.intl, "fb2:fatal");
      await i18n.intl.setLocale("th");
      release();
      expect(i18n.intl.t.scope(made.handle)("retry", { name: "A" })).toBe("Nochmal, A");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the server carries the fallback locale's words with the page's, and the browser requests neither", async () => {
    try {
      const id = "fb3:fatal";
      // The server's definition: every locale's words.
      const whole = defineBundled(id, ["en", "de", "th"], {
        en: moduleOf(defineMessages(EN, { bundled: true })),
        de: moduleOf(DE),
        th: moduleOf({ title: TH.title }),
      });
      const server = defineI18n({
        load: namespaces(),
        locales: ["en", "de", "th"],
        fallbackLocale: "de",
      });
      const set = createNamespaceSet(server);
      set.record("th", "unknown");
      const sent = set.dehydrate();
      const words = sent["th"]?.find((entry) => typeof entry !== "string");
      expect(words?.["th"]?.[id]).toEqual([{ title: TH.title }]);
      expect(words?.["de"]?.[id]).toEqual([DE]);
      expect(words?.["en"]).toBeUndefined();
      const rendered = server
        .forLocale("th")
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- As the import of its main-language module is typed
        .t.scope(whole as unknown as BundledNamespace<typeof EN>)("retry", { name: "A" });
      expect(rendered).toBe("Nochmal, A");
      // The browser's: the main language's words, and what the page brought.
      const made = partialBundled(id);
      const i18n = germanFirst();
      await hydrateNamespaces(i18n, JSON.parse(JSON.stringify(sent)));
      expect(i18n.forLocale("th").t.scope(made.handle)("retry", { name: "A" })).toBe(rendered);
      expect(made.loads).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an app whose fallback is the main language carries and loads the page's locale alone", async () => {
    try {
      const made = partialBundled("fb4:fatal");
      registry().watchers.clear();
      const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "de", "th"] }));
      vi.stubGlobal("window", {});
      await i18n.forLocale("th").loadNamespace(made.handle);
      expect(i18n.forLocale("th").t.scope(made.handle)("retry", { name: "A" })).toBe(
        "Try again, A",
      );
      expect(made.loads).toEqual(["th"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a bundled namespace of a browser build whose words failed to load while online", () => {
  it("shows them after the next load in that locale that succeeds, and reports the failure once", async () => {
    try {
      const made = partialBundled("rl1:fatal", { fail: true });
      const modules = namespaceModules();
      const other = modules.namespace("other", { en: { a: "A" }, th: { a: "ก" } });
      const more = modules.namespace("more", { en: { b: "B" }, th: { b: "ข" } });
      const i18n = germanFirst();
      const onLoadError = vi.fn<(error: unknown, failure: object) => void>();
      await hydrateNamespaces(i18n, { th: ["rl1:fatal"] }, { onLoadError });
      const thai = i18n.forLocale("th");
      expect(thai.t.scope(made.handle)("title")).toBe(EN.title);
      // Told of each file once, and not again while it keeps failing.
      const failures = (): unknown[] =>
        onLoadError.mock.calls
          .map(([, failure]) => failure)
          .filter((failure) => JSON.stringify(failure).includes("rl1:fatal"));
      expect(failures()).toEqual(
        expect.arrayContaining([{ locale: "th", namespaces: ["rl1:fatal"] }]),
      );
      const told = failures().length;
      const first = onLoadError.mock.calls.find(([, failure]) =>
        JSON.stringify(failure).includes("rl1:fatal"),
      );
      expect(first?.[0]).toEqual(new Error("503"));
      await thai.loadNamespace(other);
      await flush();
      expect(thai.t.scope(made.handle)("title")).toBe(EN.title);
      expect(failures()).toHaveLength(told);
      // The server answers again: no `online` event, any load in the locale brings them.
      made.gate.fail = false;
      await thai.loadNamespace(more);
      await flush();
      expect(thai.t.scope(made.handle)("title")).toBe(TH.title);
      expect(thai.t.scope(made.handle)("retry", { name: "A" })).toBe("Nochmal, A");
      expect(bundledWords(made.handle)["th"]).toMatchObject({ title: TH.title });
      expect(failures()).toHaveLength(told);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a throw from onLoadError stops hydrating, as it does for any namespace", async () => {
    try {
      partialBundled("rl2:fatal", { fail: true });
      const i18n = germanFirst();
      const stop = new Error("stop");
      await expect(
        hydrateNamespaces(
          i18n,
          { th: ["rl2:fatal"] },
          {
            onLoadError: () => {
              throw stop;
            },
          },
        ),
      ).rejects.toBe(stop);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a failed file of a bundled namespace, beyond its own locale and before a page hydrates", () => {
  it("a load in the page's locale asks again for the fallback locale's failed file, less and less often", async () => {
    // The clock alone: the loads themselves run on real timers.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const gate: { fail?: boolean; only?: string } = { fail: true };
      const loads: string[] = [];
      const file = (locale: string, words: object) => async () => {
        loads.push(locale);
        await Promise.resolve();
        if (gate.fail === true && locale === "de") throw new Error("503");
        return moduleOf(words);
      };
      const made = defineBundled(
        "ch1:fatal",
        ["en", "de", "th"],
        { en: moduleOf(defineMessages(EN, { bundled: true })) },
        { de: file("de", DE), th: file("th", { title: TH.title }) },
      );
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- As the import of its main-language module is typed
      const handle = made as unknown as BundledNamespace<typeof EN>;
      const modules = namespaceModules();
      const i18n = germanFirst();
      const thai = i18n.forLocale("th");
      await thai.loadNamespace(handle);
      // Thai came, German did not: the key Thai lacks is the main language's.
      expect(thai.t.scope(handle)("title")).toBe(TH.title);
      expect(thai.t.scope(handle)("retry", { name: "A" })).toBe("Try again, A");
      // A load in Thai a moment later does not ask for the German file: not within a second.
      const load = async (name: string): Promise<void> => {
        await thai.loadNamespace(modules.namespace(name, { en: { a: "A" }, th: { a: "ก" } }));
        await flush();
      };
      await load("n1");
      expect(loads).toEqual(["th", "de"]);
      vi.advanceTimersByTime(1000);
      await load("n2");
      expect(loads).toEqual(["th", "de", "de"]);
      // It failed again: two seconds now, then four.
      vi.advanceTimersByTime(1999);
      await load("n3");
      expect(loads).toHaveLength(3);
      vi.advanceTimersByTime(1);
      await load("n4");
      expect(loads).toHaveLength(4);
      vi.advanceTimersByTime(3999);
      await load("n5");
      expect(loads).toHaveLength(4);
      // Never more than a minute, however long it failed.
      for (let failures = 0; failures < 8; failures += 1) {
        vi.advanceTimersByTime(60_000);
        // oxlint-disable-next-line no-await-in-loop -- One load after another
        await load(`m${failures}`);
        expect(loads).toHaveLength(5 + failures);
      }
      vi.advanceTimersByTime(59_999);
      await load("n6");
      expect(loads).toHaveLength(12);
      // A load in German itself asks at once, whatever the wait.
      await i18n
        .forLocale("de")
        .loadNamespace(modules.namespace("n7", { en: { a: "A" }, de: { a: "Ä" } }));
      await flush();
      expect(loads).toHaveLength(13);
      // The server answers again: the key Thai lacks is German's, and the wait starts over.
      gate.fail = false;
      vi.advanceTimersByTime(60_000);
      await load("n8");
      expect(thai.t.scope(handle)("retry", { name: "A" })).toBe("Nochmal, A");
      expect(loads.filter((locale) => locale === "de")).toHaveLength(13);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("what a page hydrated from is kept for its bundled namespaces", () => {
  it("is the last page's alone, however many pages hydrate", async () => {
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    for (let page = 0; page < 5; page += 1) {
      // oxlint-disable-next-line no-await-in-loop -- One page after another
      await hydrateNamespaces(i18n, { th: [`page${page}`] });
    }
    expect(registry().carried).toEqual([undefined, { th: ["page4"] }]);
    await hydrateNamespaces(i18n, {
      preloaded: { th: ["first"] },
      rendered: Promise.resolve({ th: ["late"] }),
    });
    expect(registry().carried).toEqual([undefined, { th: ["first"] }, { th: ["late"] }]);
  });
});

describe("a store asks the realm's carried words before every load", () => {
  // The bundled namespaces of a browser build start their loads from that `get` (`hearLoads`).
  it("with `locale\\0id`, before the namespace's loader runs: a load, a switch, a page's list, a render", async () => {
    try {
      // Makes the realm's map, as the first such namespace of an app does.
      lazyBundled("pin0");
      const carried: unknown = Reflect.get(globalThis, Symbol.for("typedintl.seeded"));
      if (!(carried instanceof Map)) throw new TypeError("no map");
      const modules = namespaceModules();
      const names = ["one", "two", "three", "four"] as const;
      const [one, , three, four] = names.map((name) =>
        modules.namespace(name, { en: { a: name }, th: { a: `${name} th` } }),
      );
      if (one === undefined || three === undefined || four === undefined) return;
      const log: string[] = [];
      const get = vi.spyOn(carried, "get").mockImplementation((key: unknown) => {
        log.push(`get ${String(key).replace("\0", " ")}`);
        return undefined;
      });
      modules.intercept((path) => {
        log.push(`load ${path}`);
        return undefined;
      });
      const { i18n } = browserPage(() => lazyBundled("pin1").handle);
      const asked = (name: (typeof names)[number]): void => {
        const at = log.indexOf(`get th ${modules.id(name)}`);
        expect(at).toBeGreaterThan(-1);
        expect(log.indexOf(`load ${name}/th`)).toBeGreaterThan(at);
      };
      await i18n.forLocale("th").loadNamespace(one);
      asked("one");
      await hydrateNamespaces(i18n, { th: [modules.id("two")] });
      asked("two");
      const Page = () => createElement("p", null, i18n.useTranslations(three)("a"));
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The app's own view, whatever its catalog
      thaiPage(i18n as never, Page);
      await flush();
      asked("three");
      await i18n.intl.loadNamespace(four);
      const release = retain(i18n.intl, modules.id("four"));
      await i18n.intl.setLocale("th");
      release();
      asked("four");
      get.mockRestore();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
