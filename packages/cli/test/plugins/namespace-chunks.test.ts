import { namespacePreloadLinks } from "@typedintl/core/namespace";
import { describe, expect, it } from "vitest";
import {
  type BuiltChunk,
  collectNamespaceChunks,
  type ModuleLinks,
  type NamespaceModule,
} from "../../src/plugins/namespace-chunks.js";

// The chunk map's `code`: the namespaces whose words a page needs for each code chunk it
// preloads, for the hints a server renders before anything recorded them (a cold server's first
// request, or a route's `head()`, which runs before any component).
//
// The client bundle of a file-routed app, as Vite writes it. The entry holds:
// - the root route, which renders `frame` and `common`, and an error page (`oops`);
// - the route definitions: the checkout's (its `head()` reads `checkout`) imports its page with
//   `import()`; the home route is split as TanStack Start splits a route file, the entry keeping
//   `index.tsx` (its `head()` reads `home`) and the page being `index.tsx?tsr-split=component`.
// Each page is a lazy chunk that imports the entry statically (shared code) and renders its own
// namespace; the checkout page renders `common` too. A namespace's module (what an import of its
// catalog resolves to) is one per importer, except for the two parts of a split file, which share
// one: the bundler puts it in the entry.

const words = (locale: string, group: string): string => `assets/typedintl-${locale}-${group}.js`;
const handle = (namespace: string, importer: string): string => `use:${namespace}@${importer}`;

const ROOT = "/src/routes/__root.tsx";
const OOPS = "/src/oops.tsx";
const CHECKOUT_ROUTE = "/src/routes/checkout.ts";
const CHECKOUT_PAGE = "/src/pages/checkout.tsx";
const HOME_ROUTE = "/src/routes/index.tsx";
const HOME_PAGE = "/src/routes/index.tsx?tsr-split=component";

const chunk = (fileName: string, fields: Partial<BuiltChunk>): BuiltChunk => ({
  fileName,
  isEntry: false,
  imports: [],
  dynamicImports: [],
  moduleIds: [],
  ...fields,
});

const bundle: readonly BuiltChunk[] = [
  chunk("assets/main.js", {
    isEntry: true,
    dynamicImports: ["assets/checkout.js", "assets/home.js"],
    moduleIds: [
      ROOT,
      handle("frame", ROOT),
      handle("common", ROOT),
      OOPS,
      handle("oops", OOPS),
      CHECKOUT_ROUTE,
      handle("checkout", CHECKOUT_ROUTE),
      HOME_ROUTE,
      handle("home", HOME_ROUTE),
    ],
  }),
  chunk("assets/checkout.js", {
    imports: ["assets/main.js"],
    moduleIds: [CHECKOUT_PAGE, handle("checkout", CHECKOUT_PAGE), handle("common", CHECKOUT_PAGE)],
  }),
  chunk("assets/home.js", { imports: ["assets/main.js"], moduleIds: [HOME_PAGE] }),
  chunk(words("de", "entry"), {
    moduleIds: ["/src/locales/de/frame.ts", "/src/locales/de/oops.ts"],
  }),
  chunk(words("de", "common"), { moduleIds: ["/src/locales/de/common.ts"] }),
  chunk(words("de", "checkout"), { moduleIds: ["/src/locales/de/checkout.ts"] }),
  chunk(words("de", "home"), { moduleIds: ["/src/locales/de/home.ts"] }),
];

const links: Readonly<Record<string, ModuleLinks>> = {
  [handle("frame", ROOT)]: { importers: [ROOT], dynamicallyImportedIds: [] },
  [handle("common", ROOT)]: { importers: [ROOT], dynamicallyImportedIds: [] },
  [handle("oops", OOPS)]: { importers: [OOPS], dynamicallyImportedIds: [] },
  [handle("checkout", CHECKOUT_ROUTE)]: { importers: [CHECKOUT_ROUTE], dynamicallyImportedIds: [] },
  [CHECKOUT_ROUTE]: { importers: [], dynamicallyImportedIds: [CHECKOUT_PAGE] },
  [handle("checkout", CHECKOUT_PAGE)]: { importers: [CHECKOUT_PAGE], dynamicallyImportedIds: [] },
  [handle("common", CHECKOUT_PAGE)]: { importers: [CHECKOUT_PAGE], dynamicallyImportedIds: [] },
  // Both parts of the split home route import the one module.
  [handle("home", HOME_ROUTE)]: { importers: [HOME_ROUTE, HOME_PAGE], dynamicallyImportedIds: [] },
  [HOME_ROUTE]: { importers: [], dynamicallyImportedIds: [HOME_PAGE] },
};

const catalogOf = (moduleId: string): NamespaceModule | undefined => {
  const match = /^\/src\/locales\/(\w+)\/(\w+)\.ts$/u.exec(moduleId);
  return match === null ? undefined : { locale: match[1] ?? "", id: match[2] ?? "" };
};
const usedBy = (moduleId: string): string | undefined => /^use:(\w+)@/u.exec(moduleId)?.[1];

const map = collectNamespaceChunks(bundle, {
  base: "/",
  catalogOf,
  usedBy,
  moduleInfo: (moduleId) => links[moduleId] ?? { importers: [], dynamicallyImportedIds: [] },
});

/** The words chunks a page that preloads `code` hints, on a cold server (nothing recorded). */
const hinted = (code: readonly string[]): string[] =>
  namespacePreloadLinks(map, {}, { code, locale: "de" }).map((link) => link.href.slice(1));

describe("collectNamespaceChunks: the namespaces of each code chunk", () => {
  it("lists, for the entry, its own namespaces, not those it reads for a page", () => {
    // `common` too, though a page renders it as well: the root reads it for no page.
    expect(map.code?.["assets/main.js"]).toEqual(["common", "frame", "oops"]);
  });

  it("lists, for a page's chunk, its namespaces, also those the entry reads for it", () => {
    expect(map.code?.["assets/checkout.js"]).toEqual(["checkout", "common"]);
    // The split route's page holds no namespace module, only a module that imports it.
    expect(map.code?.["assets/home.js"]).toEqual(["home"]);
  });

  it("hints on each page the entry's words and the page's, never another page's", () => {
    // What Start preloads for a page: the root route's chunk, then the page's.
    expect(hinted(["/assets/main.js", "/assets/checkout.js"])).toEqual([
      words("de", "common"),
      words("de", "entry"),
      words("de", "checkout"),
    ]);
    expect(hinted(["/assets/main.js", "/assets/home.js"])).toEqual([
      words("de", "common"),
      words("de", "entry"),
      words("de", "home"),
    ]);
  });

  it("without module info, counts a namespace where its module is", () => {
    const plain = collectNamespaceChunks(bundle, { base: "/", catalogOf, usedBy });
    expect(plain.code?.["assets/checkout.js"]).toEqual(["checkout", "common"]);
    expect(plain.code?.["assets/home.js"]).toBeUndefined();
  });
});

const fatalWords = (locale: string): string => `/src/locales/${locale}/fatal.ts?typedintl-words`;
const lateWords = (locale: string): string => `/src/locales/${locale}/late.ts?typedintl-words`;
const bundledModule = (moduleId: string): NamespaceModule | undefined => {
  const found = /\/locales\/(?<locale>\w+)\/(?<name>fatal|late)\.ts/u.exec(moduleId)?.groups;
  return found === undefined
    ? undefined
    : { locale: found["locale"] ?? "", id: found["name"] ?? "" };
};

describe("the chunk map's `eager`: the bundled words a browser loads as the app starts", () => {
  const built: readonly BuiltChunk[] = [
    chunk("assets/main.js", {
      isEntry: true,
      dynamicImports: ["assets/fatal-de.js", "assets/fatal-th.js", "assets/page.js"],
      moduleIds: ["/src/main.ts", fatalWords("en")],
    }),
    chunk("assets/fatal-de.js", { imports: ["assets/shared.js"], moduleIds: [fatalWords("de")] }),
    chunk("assets/fatal-th.js", { imports: ["assets/main.js"], moduleIds: [fatalWords("th")] }),
    chunk("assets/shared.js", { moduleIds: ["/src/brand.ts"] }),
    // A bundled namespace only a lazy page imports: it loads with the page, not at startup.
    chunk("assets/page.js", {
      dynamicImports: ["assets/late-de.js"],
      moduleIds: ["/src/page.ts", lateWords("en")],
    }),
    chunk("assets/late-de.js", { moduleIds: [lateWords("de")] }),
  ];
  const options = { base: "/", catalogOf: () => undefined, usedBy: () => undefined };

  it("lists, by locale, the chunks of the words the entry does not hold, with what they import", () => {
    const eagerMap = collectNamespaceChunks(built, { ...options, bundledIn: bundledModule });
    const filesOf = (locale: string): string[] =>
      (eagerMap.eager?.[locale] ?? []).map((index) => eagerMap.files[index] ?? "?");
    expect(filesOf("de")).toEqual(["assets/fatal-de.js", "assets/shared.js"]);
    // Not the entry, which the page loads anyway.
    expect(filesOf("th")).toEqual(["assets/fatal-th.js"]);
    expect(eagerMap.eager?.["en"]).toBeUndefined();
    expect(eagerMap.files).not.toContain("assets/late-de.js");
  });

  it("a page hints them in its locale first, once, whatever it rendered", () => {
    const eagerMap = collectNamespaceChunks(built, { ...options, bundledIn: bundledModule });
    expect(namespacePreloadLinks(eagerMap, {}, { locale: "de" })).toEqual([
      { rel: "modulepreload", href: "/assets/fatal-de.js" },
      { rel: "modulepreload", href: "/assets/shared.js" },
    ]);
    // Without `locale`: the only locale the page rendered in.
    expect(namespacePreloadLinks(eagerMap, { th: [] })).toEqual([
      { rel: "modulepreload", href: "/assets/fatal-th.js" },
    ]);
    // One locale's, ever: a page that rendered in two and names none hints neither.
    expect(namespacePreloadLinks(eagerMap, { th: [], de: [] })).toEqual([]);
    expect(namespacePreloadLinks(eagerMap, { th: [], de: [] }, { locale: "th" })).toEqual([
      { rel: "modulepreload", href: "/assets/fatal-th.js" },
    ]);
    expect(namespacePreloadLinks(eagerMap, {}, { locale: "en" })).toEqual([]);
    expect(namespacePreloadLinks(eagerMap, {})).toEqual([]);
    // A regional locale reads its parents' words too: their files are hinted with it.
    expect(namespacePreloadLinks(eagerMap, {}, { locale: "de-CH" })).toEqual([
      { rel: "modulepreload", href: "/assets/fatal-de.js" },
      { rel: "modulepreload", href: "/assets/shared.js" },
    ]);
  });

  it("a page that names no locale and rendered nothing yet hints them in the request's locale", () => {
    const eagerMap = collectNamespaceChunks(built, { ...options, bundledIn: bundledModule });
    const slot = Symbol.for("typedintl.localeStorage");
    const before: unknown = Reflect.get(globalThis, slot);
    Reflect.set(globalThis, slot, { getStore: () => "th" });
    try {
      expect(namespacePreloadLinks(eagerMap, {})).toEqual([
        { rel: "modulepreload", href: "/assets/fatal-th.js" },
      ]);
      // The request's, not every locale the page rendered in.
      expect(namespacePreloadLinks(eagerMap, { de: [], th: [] })).toEqual([
        { rel: "modulepreload", href: "/assets/fatal-th.js" },
      ]);
      // A locale the page names wins.
      expect(namespacePreloadLinks(eagerMap, {}, { locale: "en" })).toEqual([]);
      expect(namespacePreloadLinks(eagerMap, { th: [] }, { locale: "de" })).toEqual([
        { rel: "modulepreload", href: "/assets/fatal-de.js" },
        { rel: "modulepreload", href: "/assets/shared.js" },
      ]);
    } finally {
      Reflect.set(globalThis, slot, before);
    }
  });

  it("is left out of a build with no bundled namespace", () => {
    expect(collectNamespaceChunks(built, options).eager).toBeUndefined();
    expect(
      collectNamespaceChunks(built, { ...options, bundledIn: () => undefined }).eager,
    ).toBeUndefined();
  });
});
