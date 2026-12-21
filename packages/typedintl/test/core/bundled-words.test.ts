import { createElement, Suspense } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type BundledNamespace,
  type CatalogObject,
  defaultWords,
  defineI18n,
  defineMessages,
} from "../../src/core/index.js";
import {
  bundledWords,
  createNamespaceSet,
  defineBundled,
  namespaces,
  preloadNamespaces,
} from "../../src/namespace/index.js";
import { defineI18n as defineReactI18n, IntlProvider } from "../../src/providers/react/index.js";
import { ensure, flush, inBrowser, namespaceModules } from "../helpers/namespaces.js";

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

  it("is in no set, hint or payload a server sends; its neighbours are", async () => {
    const modules = namespaceModules();
    const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "หน้าแรก" } });
    const { handle, id } = bundled({ en: EN, th: TH });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const set = createNamespaceSet(i18n);
    await set.preload("th", [home, handle]);
    // What a render of it records.
    set.record("th", id);
    expect(set.dehydrate()).toEqual({ th: [modules.id("home")] });
    expect(JSON.stringify(set.dehydrate())).not.toContain(id);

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
      th: async () => {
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
