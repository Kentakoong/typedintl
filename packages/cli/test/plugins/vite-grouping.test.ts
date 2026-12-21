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

/** What the index lists of a namespace: its definition and the catalog file of each locale. */
const listing = (name: string, bytes: number) => ({
  id: name,
  define: `${DEFINE_PREFIX}${catalogFile("en", name)}`,
  files: LOCALES.map((locale) => ({ file: catalogFile(locale, name), locale, bytes })),
});

/**
 * One page per namespace of `bytes` each; the index lists them for the plan. `filed` more
 * namespaces become words files: nothing imports their catalog modules.
 */
function planned(
  count: number,
  bytes: number,
  options: { bytesOf?: (name: string) => number; filed?: number } = {},
) {
  const names = Array.from({ length: count }, (_, at) => `n${at}`);
  const filed = Array.from({ length: options.filed ?? 0 }, (_, at) => `f${at}`);
  const modules = graph([...names, ...filed]);
  for (const name of filed) {
    for (const locale of LOCALES) {
      const module = modules.get(catalogFile(locale, name));
      if (module !== undefined)
        modules.set(catalogFile(locale, name), { ...module, dynamicImporters: [] });
    }
  }
  const listed = [
    ...names.map((name) => listing(name, options.bytesOf?.(name) ?? bytes)),
    ...filed.map((name) => listing(name, 9000)),
  ];
  const info = (id: string): Info | null => modules.get(id) ?? null;
  const group = createWordsGrouping({ ...index, resolvedNamespaces: () => listed });
  return { names, group, info, modules, listed };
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
      const { names, group, info } = planned(10, 400, {
        bytesOf: (name) => (name === "n3" ? 7000 : 400),
      });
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

    it("never fills a chunk past 12 KiB, and makes none that is empty", () => {
      const { names, group, info } = planned(40, 5000);
      const sizes = new Map<string | null, number>();
      for (const name of names) {
        const chunk = group(catalogFile("en", name), info);
        sizes.set(chunk, (sizes.get(chunk) ?? 0) + 5000);
      }
      expect(sizes.size).toBe(20);
      expect(Math.max(...sizes.values())).toBeLessThanOrEqual(12 * 1024);
    });

    it("keeps the other chunks' names when one page changes", () => {
      const before = planned(40, 400);
      const after = planned(40, 400, { bytesOf: (name) => (name === "n7" ? 900 : 400) });
      const of = (run: typeof before) =>
        run.names.map((name) => run.group(catalogFile("de", name), run.info));
      expect(of(after)).toEqual(of(before));
    });

    it("plans only the namespaces whose words are chunks, not those that became words files", () => {
      const without = planned(40, 400);
      const withFiled = planned(40, 400, { filed: 10 });
      const of = (run: typeof without) =>
        run.names.map((name) => run.group(catalogFile("en", name), run.info));
      expect(of(withFiled)).toEqual(of(without));
    });

    it("never packs a namespace the entry and the pages share with the pages' own words", () => {
      const { names, group, info, modules, listed } = planned(40, 400);
      const common = `${USE_PREFIX}${catalogFile("en", "common")}`;
      const source = catalogFile("en", "common");
      modules.set(common, {
        isEntry: false,
        importers: ["/app/main.ts", ...names.map((name) => `/app/pages/${name}.ts`)],
        dynamicImporters: [],
      });
      modules.set(`${DEFINE_PREFIX}${source}`, {
        isEntry: false,
        importers: [common],
        dynamicImporters: [],
      });
      for (const locale of LOCALES) {
        modules.set(catalogFile(locale, "common"), {
          isEntry: false,
          importers: [],
          dynamicImporters: [`${DEFINE_PREFIX}${source}`],
        });
      }
      listed.push(listing("common", 300));
      const chunk = group(catalogFile("de", "common"), info);
      const pages = new Set(names.map((name) => group(catalogFile("de", name), info)));
      expect(chunk).not.toBeNull();
      expect(pages.has(chunk)).toBe(false);
    });

    it("packs the words an entry imports statically together, apart from the lazy ones", () => {
      const { names, group, info, modules } = planned(40, 400);
      // A route loader in the entry imports each page's source-language words itself.
      for (const name of names) {
        const file = catalogFile("en", name);
        const module = modules.get(file);
        if (module !== undefined) modules.set(file, { ...module, importers: ["/app/main.ts"] });
      }
      const english = names.map((name) => group(catalogFile("en", name), info));
      const german = names.map((name) => group(catalogFile("de", name), info));
      expect(new Set(english).size).toBe(2);
      expect(new Set(german).size).toBe(2);
      expect(english.some((chunk) => german.includes(chunk))).toBe(false);
      // Whichever way they are named, the lazy words' chunks never hold a static one.
      expect(new Set(english.map((chunk) => chunk?.slice(-6)))).not.toEqual(
        new Set(german.map((chunk) => chunk?.slice(-6))),
      );
    });

    it("keeps the words only an entry uses out of the lazy pages' chunks", () => {
      const modules = graph(["boot", "a", "b"]);
      // The entry itself reads `boot`: its points are the entry, which no page imports.
      const bootUse = `${USE_PREFIX}${catalogFile("en", "boot")}`;
      modules.set(bootUse, { isEntry: false, importers: ["/app/main.ts"], dynamicImporters: [] });
      modules.set("/app/pages/boot.ts", { isEntry: false, importers: [], dynamicImporters: [] });
      const listed = ["boot", "a", "b"].map((name) => listing(name, 300));
      const info = (id: string): Info | null => modules.get(id) ?? null;
      const group = createWordsGrouping({ ...index, resolvedNamespaces: () => listed });
      const [boot, a, b] = ["boot", "a", "b"].map((name) => group(catalogFile("en", name), info));
      expect(a).toBe(b);
      expect(boot).not.toBe(a);
    });
  });
});
