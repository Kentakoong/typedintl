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

/** One page per namespace of `bytes` each; the index lists them for the plan. */
function planned(count: number, bytes: number, bytesOf: (name: string) => number = () => bytes) {
  const names = Array.from({ length: count }, (_, at) => `n${at}`);
  const modules = graph(names);
  const listed = names.map((name) => ({
    define: `${DEFINE_PREFIX}${catalogFile("en", name)}`,
    bytes: bytesOf(name),
  }));
  const info = (id: string): Info | null => modules.get(id) ?? null;
  const group = createWordsGrouping({ ...index, resolvedNamespaces: () => listed });
  return { names, group, info };
}

describe("createWordsGrouping", () => {
  it("groups each namespace's catalog modules per locale by the pages that use it", () => {
    const modules = graph(["home", "cart"]);
    const group = createWordsGrouping(index);
    const info = (id: string): Info | null => modules.get(id) ?? null;
    const home = LOCALES.map((locale) => group(catalogFile(locale, "home"), info));
    const cart = LOCALES.map((locale) => group(catalogFile(locale, "cart"), info));
    expect(home[1]).toMatch(/^typedintl-de-[\da-f]{6}$/u);
    expect(new Set(home.map((name) => name?.slice(-6))).size).toBe(1);
    expect(home[0]?.slice(-6)).not.toBe(cart[0]?.slice(-6));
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

  describe("small groups share chunks", () => {
    it("puts the small pages of a locale in a few chunks, the same pages in every locale", () => {
      const { names, group, info } = planned(40, 400);
      const of = (locale: string) => names.map((name) => group(catalogFile(locale, name), info));
      const english = of("en");
      const german = of("de");
      // 40 x 400 bytes: two chunks of up to 12 KiB.
      expect(new Set(english).size).toBe(2);
      expect(new Set(german).size).toBe(2);
      expect(german.map((name) => name?.slice(-6))).toEqual(english.map((name) => name?.slice(-6)));
      expect(english[0]).toMatch(/^typedintl-en-[\da-f]{6}$/u);
    });

    it("keeps a group of 6 KiB or more in a chunk of its own", () => {
      const { names, group, info } = planned(10, 400, (name) => (name === "n3" ? 7000 : 400));
      const chunks = names.map((name) => group(catalogFile("en", name), info));
      expect(chunks.filter((chunk) => chunk === chunks[3])).toHaveLength(1);
      expect(chunks.filter((chunk) => chunk !== chunks[3])).toHaveLength(9);
    });

    it("names the groups as before when the index lists no sizes, or one group is small", () => {
      const alone = planned(1, 400);
      const without = createWordsGrouping(index);
      const modules = graph(["n0"]);
      const info = (id: string): Info | null => modules.get(id) ?? null;
      expect(alone.group(catalogFile("en", "n0"), alone.info)).toBe(
        without(catalogFile("en", "n0"), info),
      );
    });

    it("keeps the words only an entry uses out of the lazy pages' chunks", () => {
      const modules = graph(["boot", "a", "b"]);
      // The entry itself reads `boot`: its points are the entry, which no page imports.
      const bootUse = `${USE_PREFIX}${catalogFile("en", "boot")}`;
      modules.set(bootUse, { isEntry: false, importers: ["/app/main.ts"], dynamicImporters: [] });
      modules.set("/app/pages/boot.ts", { isEntry: false, importers: [], dynamicImporters: [] });
      const listed = ["boot", "a", "b"].map((name) => ({
        define: `${DEFINE_PREFIX}${catalogFile("en", name)}`,
        bytes: 300,
      }));
      const info = (id: string): Info | null => modules.get(id) ?? null;
      const group = createWordsGrouping({ ...index, resolvedNamespaces: () => listed });
      const [boot, a, b] = ["boot", "a", "b"].map((name) => group(catalogFile("en", name), info));
      expect(a).toBe(b);
      expect(boot).not.toBe(a);
    });
  });
});
