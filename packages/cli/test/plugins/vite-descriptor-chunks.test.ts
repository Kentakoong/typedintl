import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createDescriptorsGrouping,
  DEFINE_PREFIX,
  DESCRIPTORS_CHUNK,
  DESCRIPTOR_RUNTIME_CHUNK,
  USE_PREFIX,
} from "../../src/plugins/vite-namespaces.js";
import {
  coreDist,
  fixtureCopy,
  ROUTED_PAGES,
  routedApp,
  serveApp,
} from "../helpers/namespace-build.js";
import {
  expectPages,
  expectRoutedBuild,
  expectStableRuntime,
  expectWordsAndDescriptors,
} from "../helpers/routed-app.js";

// The namespace descriptors an entry reaches (it hoists a namespace beside each `import()`, so it
// reaches those of every lazy page): one chunk on Rolldown, not a chunk of a few bytes each.

interface Info {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
}

const source = (name: string): string => `/app/locales/en/${name}.ts`;

/** An entry that hoists the descriptor of `startup` namespaces; pages read `lazy` ones. */
function graph(startup: readonly string[], lazy: readonly string[]): Map<string, Info> {
  const modules = new Map<string, Info>([
    ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
  ]);
  for (const name of startup) {
    modules.set(`${DEFINE_PREFIX}${source(name)}`, {
      isEntry: false,
      importers: ["/app/main.ts"],
      dynamicImporters: [],
    });
  }
  for (const name of lazy) {
    modules.set(`/app/pages/${name}.ts`, {
      isEntry: false,
      importers: [],
      dynamicImporters: ["/app/main.ts"],
    });
    modules.set(`${USE_PREFIX}${source(name)}`, {
      isEntry: false,
      importers: [`/app/pages/${name}.ts`],
      dynamicImporters: [],
    });
    modules.set(`${DEFINE_PREFIX}${source(name)}`, {
      isEntry: false,
      importers: [`${USE_PREFIX}${source(name)}`],
      dynamicImporters: [],
    });
  }
  return modules;
}

const names = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, at) => `${prefix}${at}`);

/** The namespaces of a graph, as the index plans them. */
const indexOf = (modules: ReadonlyMap<string, Info>) => ({
  resolvedNamespaces: () =>
    [...modules.keys()]
      .filter((id) => id.startsWith(DEFINE_PREFIX))
      .map((define) => ({ id: define, define, files: [] })),
});

const info = (modules: Map<string, Info>) => (id: string) => modules.get(id) ?? null;

describe("the descriptors' chunk", () => {
  it("holds the descriptors an entry reaches, and not those only lazy pages reach", () => {
    const startup = names("a", 30);
    const lazy = names("c", 4);
    const modules = graph(startup, lazy);
    const group = createDescriptorsGrouping(indexOf(modules));
    for (const name of startup) {
      expect(group(`${DEFINE_PREFIX}${source(name)}`, info(modules))).toBe(DESCRIPTORS_CHUNK);
    }
    for (const name of lazy) {
      expect(group(`${DEFINE_PREFIX}${source(name)}`, info(modules))).toBeNull();
    }
  });

  it("holds a descriptor a lazy page also reads, once the entry reaches it", () => {
    const startup = names("a", 30);
    const modules = graph(startup, ["a0"]);
    modules.set(`${DEFINE_PREFIX}${source("a0")}`, {
      isEntry: false,
      importers: ["/app/main.ts", `${USE_PREFIX}${source("a0")}`],
      dynamicImporters: [],
    });
    const group = createDescriptorsGrouping(indexOf(modules));
    expect(group(`${DEFINE_PREFIX}${source("a0")}`, info(modules))).toBe(DESCRIPTORS_CHUNK);
  });

  it("leaves the descriptors with the entry when it reaches only a few", () => {
    const modules = graph(names("a", 3), names("c", 20));
    const group = createDescriptorsGrouping(indexOf(modules));
    expect(group(`${DEFINE_PREFIX}${source("a0")}`, info(modules))).toBeNull();
  });

  it("holds the words loaders the descriptors import, and what they import as a leaf chunk of its own", () => {
    const modules = graph(names("a", 30), []);
    const importers = names("a", 30).map((name) => `${DEFINE_PREFIX}${source(name)}`);
    for (const id of [
      "\0typedintl-words-files",
      "\0typedintl-words-loader",
      "\0typedintl-words-loader-compiled",
    ]) {
      modules.set(id, { isEntry: false, importers, dynamicImporters: [] });
    }
    modules.set("/node_modules/@typedintl/core/runtime.js", {
      isEntry: false,
      importers: ["\0typedintl-words-files"],
      dynamicImporters: [],
    });
    const group = createDescriptorsGrouping(indexOf(modules));
    for (const id of [
      "\0typedintl-words-files",
      "\0typedintl-words-loader",
      "\0typedintl-words-loader-compiled",
    ]) {
      expect(group(id, info(modules))).toBe(DESCRIPTORS_CHUNK);
    }
    expect(group("/node_modules/@typedintl/core/runtime.js", info(modules))).toBe(
      DESCRIPTOR_RUNTIME_CHUNK,
    );
    expect(group("/src/other.ts", info(modules))).toBeNull();
  });

  it("makes no chunk for a server build", () => {
    const modules = graph(names("a", 30), []);
    const group = createDescriptorsGrouping(indexOf(modules), false);
    expect(group(`${DEFINE_PREFIX}${source("a0")}`, info(modules))).toBeNull();
  });

  it("leaves every other module to the other groups", () => {
    const modules = graph(names("a", 30), ["b"]);
    const group = createDescriptorsGrouping(indexOf(modules));
    for (const id of ["/app/main.ts", "/app/pages/b.ts", `${USE_PREFIX}${source("b")}`]) {
      expect(group(id, info(modules))).toBeNull();
    }
  });
});

describe.skipIf(!existsSync(coreDist))("typedintl() descriptors in a routed app", () => {
  it("builds with one startup chunk of descriptors, and every page renders in both languages", async () => {
    const startup = await expectRoutedBuild("vite");
    expect(startup.files).toBeLessThan(12);
  }, 120_000);

  it("keeps the runtime out of the descriptors chunk, and its name when the words change", async () => {
    const { runtime, descriptors } = await expectStableRuntime();
    expect(runtime.length).toBeGreaterThan(0);
    expect(descriptors).toHaveLength(1);
  }, 120_000);

  it("shares the build with the words groups: no module in two chunks, and the same names twice", async () => {
    expect((await expectWordsAndDescriptors()).length).toBeGreaterThan(0);
  }, 120_000);

  it("serves every page in both languages", async () => {
    const server = await serveApp("vite", routedApp());
    await server.ssrLoadModule("/src/main.ts");
    const render: unknown = Reflect.get(globalThis, "renderPage");
    expect(typeof render).toBe("function");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The fixture's renderer
    await expectPages(render as (locale: "en" | "de", page: string) => Promise<string>);
    expect(ROUTED_PAGES.length).toBeGreaterThan(10);
    void fixtureCopy;
  }, 120_000);
});
