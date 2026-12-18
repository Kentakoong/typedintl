import { describe, expect, it } from "vitest";
import {
  createWordsGrouping,
  DEFINE_PREFIX,
  USE_PREFIX,
} from "../../src/plugins/vite-namespaces.js";

// The words grouping over a module graph of its own: which entry points use a namespace is read
// once per namespace definition, not again for each of its locales' catalog modules.

interface Info {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
}

const LOCALES = ["en", "de", "fr", "es", "it", "pt", "nl", "sv", "pl", "cs", "ja", "ko"];
const catalogFile = (locale: string, name: string): string => `/app/locales/${locale}/${name}.ts`;

/** An entry that lazily imports a page per namespace; each page imports its namespace. */
function graph(names: readonly string[]): Map<string, Info> {
  const modules = new Map<string, Info>([
    ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
  ]);
  for (const name of names) {
    const source = catalogFile("en", name);
    const page = `/app/pages/${name}.ts`;
    modules.set(page, { isEntry: false, importers: [], dynamicImporters: ["/app/main.ts"] });
    modules.set(`${USE_PREFIX}${source}`, {
      isEntry: false,
      importers: [page],
      dynamicImporters: [],
    });
    modules.set(`${DEFINE_PREFIX}${source}`, {
      isEntry: false,
      importers: [`${USE_PREFIX}${source}`],
      dynamicImporters: [],
    });
    for (const locale of LOCALES) {
      modules.set(catalogFile(locale, name), {
        isEntry: false,
        importers: [],
        dynamicImporters: [`${DEFINE_PREFIX}${source}`],
      });
    }
  }
  return modules;
}

const index = {
  catalogOf: (id: string): { readonly locale: string; readonly id: string } | undefined => {
    const found = /^\/app\/locales\/([\w-]+)\/(\w+)\.ts$/u.exec(id);
    return found === null ? undefined : { locale: found[1] ?? "", id: found[2] ?? "" };
  },
};

describe("createWordsGrouping", () => {
  it("groups each namespace's catalog modules per locale by the pages that use it", () => {
    const modules = graph(["home", "cart"]);
    const group = createWordsGrouping(index);
    const info = (id: string): Info | null => modules.get(id) ?? null;
    const home = LOCALES.map((locale) => group(catalogFile(locale, "home"), info));
    const cart = LOCALES.map((locale) => group(catalogFile(locale, "cart"), info));
    expect(home[1]).toMatch(/^typedintl-de-[\da-f]{8}$/u);
    expect(new Set(home.map((name) => name?.slice(-8))).size).toBe(1);
    expect(home[0]?.slice(-8)).not.toBe(cart[0]?.slice(-8));
    expect(group("/app/pages/home.ts", info)).toBeNull();
  });

  it("walks a namespace's importers once, whatever its number of locales", () => {
    const modules = graph(["home"]);
    const group = createWordsGrouping(index);
    const reads = new Map<string, number>();
    const info = (id: string): Info | null => {
      reads.set(id, (reads.get(id) ?? 0) + 1);
      return modules.get(id) ?? null;
    };
    for (const locale of LOCALES) group(catalogFile(locale, "home"), info);
    expect(reads.get("/app/pages/home.ts")).toBe(1);
    expect(reads.get(`${USE_PREFIX}${catalogFile("en", "home")}`)).toBe(1);
  });
});
