import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n, defineMessages } from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import {
  namespaceChunks as emptyChunks,
  namespacePreloadLinks as chunkLinks,
} from "../../src/namespace/chunks/index.js";
import {
  createNamespaceSet,
  loadWithWords,
  type NamespaceChunks,
  namespacePreloadLinks,
  preloadNamespaces,
  namespaces,
} from "../../src/namespace/index.js";
import { ensure, flush, inBrowser, namespaceModules } from "../helpers/namespaces.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  // Each test's instances only: `preloadNamespaces` reaches every instance of the realm.
  registry().watchers.clear();
});

/** A browser app with `chart` (lazy code's words) and `table`. */
function browserApp() {
  const modules = namespaceModules();
  const chart = modules.namespace("chart", { en: { title: "Chart" }, th: { title: "แผนภูมิ" } });
  const table = modules.namespace("table", { en: { title: "Table" }, th: { title: "ตาราง" } });
  const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
  return { ...modules, chart, i18n, table };
}

describe("preloadNamespaces", () => {
  it("loads nothing on a server", async () => {
    const { calls, chart, i18n } = namespaceModulesOnServer();
    await i18n.intl.setLocale("th");
    preloadNamespaces([chart]);
    await flush();
    expect(calls).toEqual([]);
  });

  it("waits for the page's locale, then loads in it alone", async () => {
    const { calls, chart, i18n } = browserApp();
    vi.stubGlobal("window", {});
    preloadNamespaces([chart]);
    await flush();
    // A visitor of another locale must not download the default's words first.
    expect(calls).toEqual([]);
    await i18n.intl.setLocale("th");
    await flush();
    expect(calls).toEqual(["chart/th"]);
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
  });

  it("loads at once in the locale a render settled on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, chart, i18n, id, table } = browserApp();
    vi.stubGlobal("window", {});
    // The first render reads `table` in `th`: the page's locale is known from then on.
    await ensure(i18n.forLocale("th"), id("table"));
    expect(calls).toEqual(["table/th"]);
    preloadNamespaces([chart, table, { not: "a namespace" }, undefined]);
    await flush();
    expect(calls).toEqual(["table/th", "chart/th"]);
  });

  it("starts nothing for a namespace carrying its words (no plugin)", async () => {
    const { calls, i18n } = browserApp();
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    const words = defineMessages({ title: "Words" });
    preloadNamespaces([words]);
    await flush();
    expect(calls).toEqual([]);
    expect(i18n.intl.t.scope(words)("title")).toBe("Words");
  });
});

/** What the plugin makes of `import("./chart")` in a callback: the hoisted preload, then it. */
const importChart = (chart: unknown) => (): Promise<{ readonly draw: string }> => {
  preloadNamespaces([chart]);
  return Promise.resolve({ draw: "chart" });
};

/** Whether `promise` settled within the current turns. */
async function settles(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.finally(() => {
    done = true;
  });
  await flush();
  return done;
}

describe("loadWithWords", () => {
  it("resolves with the module once the namespaces hoisted beside its import() loaded", async () => {
    const { chart, i18n, intercept } = browserApp();
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    const gate = Promise.withResolvers<void>();
    intercept((path) =>
      path === "chart/th" ? gate.promise.then(() => ({ default: { title: "แผนภูมิ" } })) : undefined,
    );
    const module = loadWithWords(importChart(chart));
    expect(await settles(module)).toBe(false);
    gate.resolve();
    expect(await module).toEqual({ draw: "chart" });
    // Read outside React, synchronously, right after: the words are there.
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
  });

  it("under Vitest, loads in the active locale while the page's is not known, never waiting", async () => {
    // A test that renders no provider and never sets a locale: no page locale will be known.
    const { calls, chart, i18n } = browserApp();
    vi.stubGlobal("window", {});
    const module = loadWithWords(importChart(chart));
    expect(await settles(module)).toBe(true);
    await module;
    expect(calls).toEqual(["chart/en"]);
    expect(i18n.intl.t.scope(chart)("title")).toBe("Chart");
    // The page's locale, once known, still loads.
    await i18n.intl.setLocale("th");
    await flush();
    expect(calls).toEqual(["chart/en", "chart/th"]);
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
  });

  it("waits for the page's locale outside Vitest (a real browser), loading no default words first", async () => {
    const { calls, chart, i18n } = browserApp();
    vi.stubGlobal("window", {});
    vi.stubEnv("VITEST", undefined);
    const module = loadWithWords(importChart(chart));
    expect(await settles(module)).toBe(false);
    expect(calls).toEqual([]);
    await i18n.intl.setLocale("th");
    await module;
    expect(calls).toEqual(["chart/th"]);
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
  });

  it("leaves a preload no caller waits for queued until the page's locale is known", async () => {
    const { calls, chart } = browserApp();
    vi.stubGlobal("window", {});
    await loadWithWords(() => Promise.resolve(1));
    preloadNamespaces([chart]);
    await flush();
    expect(calls).toEqual([]);
  });

  it("resolves with the module alone where nothing is hoisted, or on a server", async () => {
    expect(await loadWithWords(() => Promise.resolve(42))).toBe(42);
    const { chart } = namespaceModulesOnServer();
    expect(await loadWithWords(importChart(chart))).toEqual({ draw: "chart" });
  });
});

describe("reads before a namespace loaded, in development", () => {
  it("a t() read of a namespace that has not loaded says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { chart, i18n, id } = browserApp();
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    const t = i18n.intl.t.scope(chart);
    t("title");
    t("title");
    const said = warn.mock.calls.map((call) => String(call[0]));
    expect(said.filter((message) => message.includes("before namespace"))).toEqual([
      `[typedintl] "${id("chart")}.title" was read before namespace "${id("chart")}" (th) ` +
        "loaded; outside React, await loadWithWords, i18n.preload or intl.loadNamespace first",
    ]);
    await flush();
    expect(t("title")).toBe("แผนภูมิ");
  });

  it("i18n.preload(locale) with no namespaces says it loads none", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { i18n } = browserApp();
    await i18n.preload("th");
    expect(warn).toHaveBeenCalledWith(
      '[typedintl] i18n.preload("th") names no namespaces: it loads none',
    );
    warn.mockClear();
    const plain = defineI18n({ messages: { hi: "Hi" }, load: { th: { hi: "สวัสดี" } } });
    await plain.preload("th");
    expect(warn).not.toHaveBeenCalled();
  });
});

function namespaceModulesOnServer() {
  const modules = namespaceModules();
  const chart = modules.namespace("chart", { en: { title: "Chart" }, th: { title: "แผนภูมิ" } });
  return { ...modules, chart, i18n: defineI18n({ load: namespaces(), locales: ["en", "th"] }) };
}

/** `namespacePreloadLinks` given values outside its types, as a map or state read back may hold. */
const looseLinks = (...args: unknown[]): unknown =>
  Reflect.apply(namespacePreloadLinks, undefined, args);

const hrefs = (links: readonly { readonly href: string }[]): string[] =>
  links.map((link) => link.href);

describe("namespacePreloadLinks", () => {
  const CHUNKS: NamespaceChunks = {
    base: "/",
    files: [
      "assets/entry.js",
      "assets/common-th.js",
      "assets/home-th.js",
      "assets/shared.js",
      "assets/home-en.js",
      "assets/route-home.js",
    ],
    locales: {
      th: { "src/common": [1], "src/home": [2, 3] },
      en: { "src/home": [4, 3], "src/common": [] },
    },
    code: {
      "assets/route-home.js": ["src/home"],
      "assets/route-both.js": ["src/home", "src/common", "src/unknown"],
    },
  };

  it("names the chunks of each namespace and what they import, once", () => {
    expect(namespacePreloadLinks(CHUNKS, { th: ["src/common", "src/home"] })).toEqual([
      { rel: "modulepreload", href: "/assets/common-th.js" },
      { rel: "modulepreload", href: "/assets/home-th.js" },
      { rel: "modulepreload", href: "/assets/shared.js" },
    ]);
    expect(hrefs(namespacePreloadLinks(CHUNKS, { th: ["src/home"], en: ["src/home"] }))).toEqual([
      "/assets/home-th.js",
      "/assets/shared.js",
      "/assets/home-en.js",
    ]);
    // In the entry already: listed with no chunk.
    expect(namespacePreloadLinks(CHUNKS, { en: ["src/common"] })).toEqual([]);
  });

  it("hints a words file as a fetch the page's own request reuses, a chunk as a module", () => {
    const files: NamespaceChunks = {
      base: "/shop/",
      files: ["assets/typedintl-th-1a2b3c4d.json", "assets/typedintl-th-code.js"],
      locales: { th: { "src/common": [0], "src/home": [0, 1] } },
    };
    expect(namespacePreloadLinks(files, { th: ["src/common", "src/home"] })).toEqual([
      {
        rel: "preload",
        as: "fetch",
        crossOrigin: "anonymous",
        href: "/shop/assets/typedintl-th-1a2b3c4d.json",
      },
      { rel: "modulepreload", href: "/shop/assets/typedintl-th-code.js" },
    ]);
  });

  it("reads a namespace set, with the fallback namespaces its page needs", async () => {
    const modules = namespaceModules();
    const home = modules.namespace("home", {
      en: { title: "Home", hello: "Hi" },
      th: { title: "หน้าแรก" },
    });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const set = createNamespaceSet(i18n);
    await set.preload("th", [home]);
    const chunks: NamespaceChunks = {
      base: "/",
      files: ["a/home-th.js", "a/home-en.js"],
      locales: { th: { [modules.id("home")]: [0] }, en: { [modules.id("home")]: [1] } },
    };
    // `th` lacks `hello`: the set sends `en`'s module, and the hints name it.
    expect(hrefs(namespacePreloadLinks(chunks, set))).toEqual(["/a/home-th.js", "/a/home-en.js"]);
    expect(hrefs(namespacePreloadLinks(chunks, set.dehydrate()))).toEqual([
      "/a/home-th.js",
      "/a/home-en.js",
    ]);
  });

  it("prefixes the base, and skips what the build does not know", () => {
    const cdn = { ...CHUNKS, base: "https://cdn.example/app/" };
    expect(hrefs(namespacePreloadLinks(cdn, { th: ["src/common"] }))).toEqual([
      "https://cdn.example/app/assets/common-th.js",
    ]);
    const odd: unknown = JSON.parse(
      `{"fr": ["src/common"], "__proto__": ["src/common"], "en": "src/home",
        "th": ["nothing", "__proto__", "constructor", "", 7, "${"x".repeat(513)}"]}`,
    );
    expect(looseLinks(CHUNKS, odd)).toEqual([]);
    const broken = { base: "/", files: ["x.js"], locales: { th: { common: [7, -1, "0"] } } };
    expect(looseLinks(broken, { th: ["common"] })).toEqual([]);
    expect(looseLinks(CHUNKS, null)).toEqual([]);
    // A code entry that is not a list of ids.
    const oddCode = { ...CHUNKS, code: { "assets/odd.js": "src/home" } };
    expect(looseLinks(oddCode, {}, { code: ["/assets/odd.js"], locale: "th" })).toEqual([]);
  });

  it("hints the namespaces of the code chunks a page preloads, in its locale", () => {
    // A first request: the render recorded nothing yet, the route's chunk is known.
    expect(
      hrefs(namespacePreloadLinks(CHUNKS, {}, { code: ["/assets/route-home.js"], locale: "th" })),
    ).toEqual(["/assets/home-th.js", "/assets/shared.js"]);
    // Without a locale, in each locale of the state; a full URL or a path under the base.
    expect(
      hrefs(
        namespacePreloadLinks(
          CHUNKS,
          { th: ["src/common"], en: [] },
          { code: ["http://localhost/assets/route-both.js"] },
        ),
      ),
    ).toEqual([
      "/assets/common-th.js",
      "/assets/home-th.js",
      "/assets/shared.js",
      "/assets/home-en.js",
    ]);
    const cdn = { ...CHUNKS, base: "https://cdn.example/app/" };
    expect(
      hrefs(
        namespacePreloadLinks(
          cdn,
          {},
          {
            code: ["https://cdn.example/app/assets/route-home.js", "nope.js"],
            locale: "th",
          },
        ),
      ),
    ).toEqual([
      "https://cdn.example/app/assets/home-th.js",
      "https://cdn.example/app/assets/shared.js",
    ]);
    // A map without code entries (an older build): the state alone.
    const { code: _code, ...plain } = CHUNKS;
    expect(
      namespacePreloadLinks(plain, {}, { code: ["/assets/route-home.js"], locale: "th" }),
    ).toEqual([]);
  });

  it("with a relative base, hints under the URL the page's own code chunks were rendered at", () => {
    // Vite's relative `base`, or URLs `experimental.renderBuiltUrl` decides at run time.
    for (const base of ["./", ""]) {
      const relative = { ...CHUNKS, base };
      expect(
        hrefs(
          namespacePreloadLinks(
            relative,
            { th: ["src/common"] },
            { code: ["https://cdn.example/app/assets/route-home.js?v=1"], locale: "th" },
          ),
        ),
      ).toEqual([
        "https://cdn.example/app/assets/common-th.js",
        "https://cdn.example/app/assets/home-th.js",
        "https://cdn.example/app/assets/shared.js",
      ]);
      expect(
        hrefs(namespacePreloadLinks(relative, {}, { code: ["../assets/route-home.js"] })),
      ).toEqual([]);
      expect(
        hrefs(
          namespacePreloadLinks(relative, {}, { code: ["../assets/route-home.js"], locale: "th" }),
        ),
      ).toEqual(["../assets/home-th.js", "../assets/shared.js"]);
      // No code chunk of the page to tell where the files are: no hint, never a wrong URL.
      expect(namespacePreloadLinks(relative, { th: ["src/common"] })).toEqual([]);
    }
  });

  it("hints a file the build named by its URL at that URL", () => {
    const named = {
      ...CHUNKS,
      files: CHUNKS.files.map((file) => `https://cdn.example/${file}`),
    };
    expect(hrefs(namespacePreloadLinks(named, { th: ["src/common"] }))).toEqual([
      "https://cdn.example/assets/common-th.js",
    ]);
    expect(
      hrefs(
        namespacePreloadLinks(
          named,
          {},
          { code: ["https://cdn.example/assets/route-home.js"], locale: "th" },
        ),
      ),
    ).toEqual(["https://cdn.example/assets/home-th.js", "https://cdn.example/assets/shared.js"]);
  });

  it("the unfilled chunks module gives no hints", () => {
    expect(emptyChunks).toEqual({ base: "/", files: [], locales: {} });
    expect(namespacePreloadLinks(emptyChunks, { th: ["src/common"] })).toEqual([]);
    expect(chunkLinks({ th: ["src/common"] })).toEqual([]);
    expect(chunkLinks({ th: ["src/common"] }, { code: ["/a.js"], locale: "th" })).toEqual([]);
  });
});
