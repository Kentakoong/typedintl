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
