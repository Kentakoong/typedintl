import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createDescriptorsGrouping,
  descriptorCycles,
  groupingPlugin,
  onlyLoadedWords,
  ownImportWarning,
  withOwnImports,
  DESCRIPTOR_RUNTIME_CHUNK,
  DEFINE_PREFIX,
  DESCRIPTORS_CHUNK,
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
  expectAdvancedChunks,
  expectOwnHelper,
  expectPages,
  expectPreloadedApp,
  expectRoutedBuild,
  expectSmallApp,
  expectStableRuntime,
  expectStartupWords,
  foreignWordsWarnings,
  initialChunk,
  expectWordsAndDescriptors,
} from "../helpers/routed-app.js";

// The namespace descriptors an entry reaches (it hoists a namespace beside each `import()`, so it
// reaches those of every lazy page): one chunk on Rolldown, not a chunk of a few bytes each.

interface Info {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
  readonly importedIds?: readonly string[];
  readonly dynamicallyImportedIds?: readonly string[];
}

const vendorChunks = (id: string): string | undefined =>
  id.includes("node_modules") ? "vendor" : undefined;

const RUNTIME = "/node_modules/typedintl/registry.js";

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
  // The runtime every descriptor imports: pages that read a namespace import it too.
  const defines = [...modules.keys()].filter((id) => id.startsWith(DEFINE_PREFIX));
  for (const id of defines) {
    const module = modules.get(id);
    if (module) modules.set(id, { ...module, importedIds: [RUNTIME] });
  }
  modules.set(RUNTIME, {
    isEntry: false,
    importers: [...defines, ...lazy.map((name) => `/app/pages/${name}.ts`)],
    dynamicImporters: [],
  });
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

const chunk = (name: string, imports: string[]) => ({
  type: "chunk",
  name,
  imports,
  moduleIds: [] as string[],
});

/** Runs the bundle hook of typedintl's grouping plugin on a bundle, as a build does. */
function generate(bundle: Record<string, unknown>): void {
  // oxlint-disable typescript/no-unsafe-type-assertion, typescript/no-floating-promises -- A stub of the plugin's context and index: the hook reads only these.
  const none: unknown = {};
  const hook = groupingPlugin(none as never).generateBundle;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  const context = {
    meta: {},
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
  };
  handler?.call(context as never, none as never, bundle as never, false);
  // oxlint-enable typescript/no-unsafe-type-assertion, typescript/no-floating-promises
}

describe("the cycle check", () => {
  it("is an error that names the output option to change", () => {
    const [problem] = descriptorCycles({
      "d.js": chunk(DESCRIPTORS_CHUNK, ["main.js"]),
      "main.js": chunk("main", ["d.js"]),
    });
    expect(problem).toContain("output.codeSplitting to false (Vite 8)");
    expect(problem).toContain("output.manualChunks to an object (Vite 6 and 7)");
    expect(problem).not.toContain("your own groups");
  });

  it("names the words' runtime chunk when a chunk it imports imports it back", () => {
    const problems = descriptorCycles({
      "r.js": chunk("typedintl-runtime", ["w.js"]),
      "w.js": chunk("typedintl-de-abc123", ["r.js"]),
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("r.js");
  });

  it("names a descriptors chunk the entry it imports imports back", () => {
    const problems = descriptorCycles({
      "d.js": chunk(DESCRIPTORS_CHUNK, ["main.js"]),
      "main.js": chunk("main", ["d.js"]),
    });
    expect(problems).toHaveLength(1);
  });

  it("fails the build, with the reason", () => {
    expect(() => {
      generate({
        "d.js": chunk(DESCRIPTORS_CHUNK, ["main.js"]),
        "main.js": chunk("main", ["d.js"]),
      });
    }).toThrow(/static import cycle/u);
    expect(() => {
      generate({ "d.js": chunk(DESCRIPTORS_CHUNK, []), "main.js": chunk("main", ["d.js"]) });
    }).not.toThrow();
  });

  it("is quiet when the chunks only import down", () => {
    const problems = descriptorCycles({
      "d.js": chunk(DESCRIPTORS_CHUNK, ["r.js"]),
      "r.js": chunk(DESCRIPTOR_RUNTIME_CHUNK, []),
      "main.js": chunk("main", ["d.js", "r.js"]),
    });
    expect(problems).toEqual([]);
  });
});

const wordsOf = (name: string): string => `${source(name)}?typedintl-words`;
/** A grouping that names each words module by its file, as the words grouping names a page's. */
const byFile = (id: string): string | null =>
  id.endsWith("?typedintl-words") ? `typedintl-en-${id.slice(-21, -19)}` : null;
const lazyModule = (importers: string[], dynamicImporters: string[] = []): Info => ({
  isEntry: false,
  importers,
  dynamicImporters,
});
/** The graph with each module's imports, read from the importers of the others. */
function linked(modules: Map<string, Info>): Map<string, Info> {
  for (const [id, module] of modules) {
    const importedIds = [...modules]
      .filter(([, other]) => other.importers.includes(id))
      .map(([other]) => other);
    modules.set(id, { ...module, importedIds });
  }
  return modules;
}

describe("the words' chunks", () => {
  it("hold a module only their words import, and what only that module imports", () => {
    // The words of `s2` spread a bundled namespace's catalog, which imports a module of its own.
    const modules = linked(
      new Map<string, Info>([
        ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
        [wordsOf("s2"), lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`])],
        [source("s0"), lazyModule([wordsOf("s2")])],
        ["/app/own.ts", lazyModule([source("s0")])],
      ]),
    );
    const group = withOwnImports(byFile, () => modules.keys());
    const name = group(wordsOf("s2"), info(modules));
    expect(name).toBe(byFile(wordsOf("s2")));
    // Left out, each would be in the chunk of the words' `import()`, which imports the words
    // back from the group's chunk: the words would run before what they spread.
    expect(group(source("s0"), info(modules))).toBe(name);
    expect(group("/app/own.ts", info(modules))).toBe(name);
  });

  it("leave a module that other code, another words chunk or an import() also reaches", () => {
    const modules = linked(
      new Map<string, Info>([
        ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
        [wordsOf("s1"), lazyModule([], [`${DEFINE_PREFIX}${source("s1")}`])],
        [wordsOf("s2"), lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`])],
        ["/app/code.ts", lazyModule([wordsOf("s2"), "/app/main.ts"])],
        ["/app/both.ts", lazyModule([wordsOf("s1"), wordsOf("s2")])],
        ["/app/loaded.ts", lazyModule([wordsOf("s2")], ["/app/main.ts"])],
        [RUNTIME, lazyModule([wordsOf("s1"), wordsOf("s2"), "/app/main.ts"])],
      ]),
    );
    const group = withOwnImports(byFile, () => modules.keys());
    for (const id of ["/app/code.ts", "/app/both.ts", "/app/loaded.ts", RUNTIME, "/app/main.ts"]) {
      expect(group(id, info(modules))).toBeNull();
    }
  });

  it("leave two modules that import each other, when anything else imports one", () => {
    const modules = linked(
      new Map<string, Info>([
        ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
        [wordsOf("s2"), lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`])],
        ["/app/a.ts", lazyModule([wordsOf("s2"), "/app/b.ts"])],
        ["/app/b.ts", lazyModule(["/app/a.ts", "/app/main.ts"])],
      ]),
    );
    const group = withOwnImports(byFile, () => modules.keys());
    expect(group("/app/b.ts", info(modules))).toBeNull();
    expect(group("/app/a.ts", info(modules))).toBeNull();
  });

  it("hold a module two of their modules import, and never modules that import each other", () => {
    const modules = linked(
      new Map<string, Info>([
        ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
        [wordsOf("s2"), lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`])],
        ["/app/left.ts", lazyModule([wordsOf("s2")])],
        ["/app/right.ts", lazyModule([wordsOf("s2")])],
        ["/app/both.ts", lazyModule(["/app/left.ts", "/app/right.ts"])],
        ["/app/ring-a.ts", lazyModule([wordsOf("s2"), "/app/ring-b.ts"])],
        ["/app/ring-b.ts", lazyModule(["/app/ring-a.ts"])],
      ]),
    );
    const name = byFile(wordsOf("s2"));
    // Whichever module is asked for first: the answer is read from the words, not from it.
    for (const order of [[...modules.keys()], [...modules.keys()].toReversed()]) {
      const group = withOwnImports(byFile, () => modules.keys());
      const chunks = new Map(order.map((id) => [id, group(id, info(modules))]));
      expect(chunks.get("/app/both.ts")).toBe(name);
      expect(chunks.get("/app/left.ts")).toBe(name);
      expect(chunks.get("/app/ring-a.ts")).toBeNull();
      expect(chunks.get("/app/ring-b.ts")).toBeNull();
    }
  });

  it("read a chain of 50,000 modules without recursion, and nothing at all without words", () => {
    const length = 50_000;
    const chain = Array.from({ length }, (_, at) => `/app/chain/m${at}.ts`);
    const modules = new Map<string, Info>([
      ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
      [wordsOf("s2"), lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`])],
    ]);
    // Each imports the next, and the last few import the first: a ring only the app imports.
    for (const [at, id] of chain.entries()) {
      const importers = at === 0 ? ["/app/main.ts", chain.at(-1) ?? ""] : [chain[at - 1] ?? ""];
      modules.set(id, { ...lazyModule(importers), importedIds: [chain[(at + 1) % length] ?? ""] });
    }
    // And a chain as long that only the words import: all of it is theirs.
    const own = Array.from({ length }, (_, at) => `/app/own/m${at}.ts`);
    for (const [at, id] of own.entries()) {
      const importer = at === 0 ? wordsOf("s2") : (own[at - 1] ?? "");
      modules.set(id, { ...lazyModule([importer]), importedIds: own.slice(at + 1, at + 2) });
    }
    modules.set(wordsOf("s2"), {
      ...lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`]),
      importedIds: [own[0] ?? ""],
    });
    let reads = 0;
    const counted = (id: string): Info | null => {
      reads += 1;
      return modules.get(id) ?? null;
    };
    const group = withOwnImports(byFile, () => [wordsOf("s2")]);
    expect(group(chain[length - 1] ?? "", counted)).toBeNull();
    expect(group(own[length - 1] ?? "", counted)).toBe(byFile(wordsOf("s2")));
    // One pass over the words' own imports, whatever the app's modules are.
    expect(reads).toBeLessThan(length * 4);
    // No words that stay code: no module is read.
    reads = 0;
    const none = withOwnImports(byFile, () => []);
    for (const id of chain) expect(none(id, counted)).toBeNull();
    expect(reads).toBe(0);
  });

  it("are only of the words nothing imports statically, beside an app's own chunks", () => {
    const modules = linked(
      new Map<string, Info>([
        ["/app/main.ts", { isEntry: true, importers: [], dynamicImporters: [] }],
        [wordsOf("s1"), lazyModule(["/app/main.ts"], [`${DEFINE_PREFIX}${source("s1")}`])],
        [wordsOf("s2"), lazyModule([], [`${DEFINE_PREFIX}${source("s2")}`])],
      ]),
    );
    const group = onlyLoadedWords(byFile);
    // The entry imports these: in a chunk of their own they would import the runtime from the
    // app's chunk of the entry, which imports them.
    expect(group(wordsOf("s1"), info(modules))).toBeNull();
    expect(group(wordsOf("s2"), info(modules))).toBe(byFile(wordsOf("s2")));
  });
});

const warning = (module: string, by: string, from: string): string =>
  `${module} is dynamically imported by ${by} but also statically imported by ${from}, dynamic import will not move module into another chunk.`;
const shownDefinition = (file: string): string => String.raw`\0typedintl-def:${file}`;

describe("the bundler's warning that an import() moves nothing", () => {
  const catalogs = new Map([
    ["src/locales/en/page0.ts", { main: true }],
    ["src/locales/de/page0.ts", { main: false }],
    ["src/locales/de/base.ts", { main: false }],
  ]);
  const catalogOf = (shown: string): { main: boolean } | undefined =>
    catalogs.get(shown.replace(/\?.*$/u, ""));

  it("is dropped for main-language words the entry reads, as each bundler writes it", () => {
    const text = warning(
      "src/locales/en/page0.ts?typedintl-words",
      shownDefinition("src/locales/en/page0.ts"),
      "src/main.ts",
    );
    expect(ownImportWarning(`[INEFFECTIVE_DYNAMIC_IMPORT] ${text}`, catalogOf)).toBe(true);
    // Vite 8.3 colours the code, and Vite 6 and 7 report it from a plugin of Vite's.
    expect(
      ownImportWarning(`\u001B[33m[INEFFECTIVE_DYNAMIC_IMPORT] \u001B[0m${text}`, catalogOf),
    ).toBe(true);
    expect(ownImportWarning(`\n(!) ${text.replace(String.raw`\0`, "\0")}\n`, catalogOf)).toBe(true);
  });

  // The text each Vite version gives a plugin's `onLog`, for an app in a folder named `my app`.
  it.each([
    [
      "Vite 6 and 7 (Rollup, from Vite's reporter: whole ids)",
      "[plugin vite:reporter] \n(!) /work/my app/src/locales/en/page0.ts?typedintl-words is dynamically imported by \0typedintl-def:/work/my app/src/locales/en/page0.ts but also statically imported by /work/my app/src/main.ts, dynamic import will not move module into another chunk.\n",
    ],
    [
      "Vite 8.3 (Rolldown: a coloured code, paths from the working directory)",
      String.raw`\u001B[33m[INEFFECTIVE_DYNAMIC_IMPORT] \u001B[0mmy app/src/locales/en/page0.ts?typedintl-words is dynamically imported by \0typedintl-def:/work/my app/src/locales/en/page0.ts but also statically imported by my app/src/main.ts, dynamic import will not move module into another chunk.`.replaceAll(
        String.raw`\u001B`,
        "\u001B",
      ),
    ],
    [
      "Vite 8.4 (Rolldown)",
      String.raw`[INEFFECTIVE_DYNAMIC_IMPORT] my app/src/locales/en/page0.ts?typedintl-words is dynamically imported by \0typedintl-def:/work/my app/src/locales/en/page0.ts but also statically imported by my app/src/main.ts, dynamic import will not move module into another chunk.`,
    ],
  ])("is read in a path with a space, as written by %s", (_name, text) => {
    const shown: string[] = [];
    const inSpaced = (path: string): { main: boolean } | undefined => {
      shown.push(path);
      return /^(?:\/work\/)?my app\/src\/locales\/en\/page0\.ts(?:\?typedintl-words)?$/u.test(path)
        ? { main: true }
        : undefined;
    };
    expect(ownImportWarning(text, inSpaced)).toBe(true);
    expect(shown[0]).toMatch(
      /^(?:\/work\/)?my app\/src\/locales\/en\/page0\.ts\?typedintl-words$/u,
    );
    // The same text about another language's words is the app's to see.
    expect(ownImportWarning(text.replace("en/page0.ts?", "de/page0.ts?"), inSpaced)).toBe(false);
  });

  it("is dropped for words only typedintl's own modules import: a bundled definition, another catalog", () => {
    const module = "src/locales/de/base.ts";
    const from = `${shownDefinition("src/locales/de/bundled.ts")}, src/locales/de/page0.ts?typedintl-words`;
    expect(ownImportWarning(warning(module, shownDefinition(module), from), catalogOf)).toBe(true);
  });

  it("is kept when code of the app imports another language's words statically", () => {
    const module = "src/locales/de/page0.ts?typedintl-words";
    const by = shownDefinition("src/locales/en/page0.ts");
    expect(ownImportWarning(warning(module, by, "src/main.ts"), catalogOf)).toBe(false);
    expect(
      ownImportWarning(warning(module, by, `${shownDefinition("x")}, src/main.ts`), catalogOf),
    ).toBe(false);
  });

  it("is kept when an import() of the app's own loads the module, and for any other module or text", () => {
    const module = "src/locales/en/page0.ts?typedintl-words";
    const by = `${shownDefinition("src/locales/en/page0.ts")}, src/lazy.ts`;
    expect(ownImportWarning(warning(module, by, "src/main.ts"), catalogOf)).toBe(false);
    expect(ownImportWarning(warning("src/a.ts", "src/b.ts", "src/main.ts"), catalogOf)).toBe(false);
    expect(ownImportWarning("`advancedChunks` option is deprecated", catalogOf)).toBe(false);
  });
});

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

  it("holds the words loaders the descriptors import, and the runtime they import in a leaf chunk", () => {
    const modules = graph(names("a", 30), ["p"]);
    const importers = names("a", 30).map((name) => `${DEFINE_PREFIX}${source(name)}`);
    const loaders = [
      "\0typedintl-words-files",
      "\0typedintl-words-loader",
      "\0typedintl-words-loader-compiled",
    ];
    for (const id of loaders) {
      modules.set(id, { isEntry: false, importers, dynamicImporters: [], importedIds: [RUNTIME] });
    }
    modules.set(RUNTIME, {
      isEntry: false,
      importers: [...importers, ...loaders],
      dynamicImporters: [],
      importedIds: ["/node_modules/typedintl/parser.js"],
    });
    modules.set("/node_modules/typedintl/parser.js", {
      isEntry: false,
      importers: [RUNTIME],
      dynamicImporters: [],
    });
    const group = createDescriptorsGrouping(indexOf(modules));
    for (const id of loaders) expect(group(id, info(modules))).toBe(DESCRIPTORS_CHUNK);
    expect(group(RUNTIME, info(modules))).toBe(DESCRIPTOR_RUNTIME_CHUNK);
    expect(group("/node_modules/typedintl/parser.js", info(modules))).toBe(
      DESCRIPTOR_RUNTIME_CHUNK,
    );
    expect(group("/app/main.ts", info(modules))).toBeNull();
  });

  it("holds the words a descriptor imports with the descriptors, not in the runtime chunk", () => {
    const modules = graph(names("a", 30), []);
    const define = `${DEFINE_PREFIX}${source("a0")}`;
    const words = `${source("a0")}?typedintl-words`;
    modules.set(define, {
      isEntry: false,
      importers: ["/app/main.ts"],
      dynamicImporters: [],
      importedIds: [RUNTIME, words],
    });
    modules.set(words, { isEntry: false, importers: [define], dynamicImporters: [] });
    const group = createDescriptorsGrouping({
      ...indexOf(modules),
      catalogOf: (id: string) => (id === words ? { locale: "en", id: "a0" } : undefined),
    });
    expect(group(words, info(modules))).toBe(DESCRIPTORS_CHUNK);
    expect(group(RUNTIME, info(modules))).toBe(DESCRIPTOR_RUNTIME_CHUNK);
    // A module of the app that a catalog imports is never in the chunk, whoever imports it.
    const helper = "/app/helper.ts";
    modules.set(helper, {
      isEntry: false,
      importers: ["/app/main.ts", words],
      dynamicImporters: [],
      importedIds: [RUNTIME],
    });
    expect(group(helper, info(modules))).toBeNull();
    // The words a lazy page's descriptor imports stay with the page.
    const lazyWords = "/app/locales/en/lazy.ts";
    const lazyDefine = `${DEFINE_PREFIX}${lazyWords}`;
    modules.set(lazyDefine, {
      isEntry: false,
      importers: [],
      dynamicImporters: ["/app/main.ts"],
      importedIds: [lazyWords],
    });
    modules.set(lazyWords, { isEntry: false, importers: [lazyDefine], dynamicImporters: [] });
    expect(group(lazyWords, info(modules))).toBeNull();
  });

  it("holds Vite's preload helper in the runtime chunk when only a bundled namespace's descriptor calls it", () => {
    const modules = graph(names("a", 30), ["p"]);
    const helper = "\0vite/preload-helper.js";
    const loader = "\0typedintl-words-loader";
    // A bundled namespace is none the index plans from: its descriptor imports its main
    // language's words, and loads the others with an `import()`, which calls the helper.
    const define = `${DEFINE_PREFIX}${source("bundled")}`;
    const words = `${source("bundled")}?typedintl-words`;
    const later = "/app/locales/de/bundled.ts?typedintl-words";
    const planned = indexOf(modules);
    modules.set(define, {
      isEntry: false,
      importers: ["/app/main.ts"],
      dynamicImporters: [],
      importedIds: [loader, RUNTIME, words, helper],
      dynamicallyImportedIds: [later],
    });
    modules.set(loader, {
      isEntry: false,
      importers: [define],
      dynamicImporters: [],
      importedIds: [RUNTIME],
    });
    modules.set(words, { isEntry: false, importers: [define], dynamicImporters: [] });
    modules.set(later, { isEntry: false, importers: [], dynamicImporters: [define] });
    // The entry's own `import()` of a page calls the helper too.
    modules.set(helper, {
      isEntry: false,
      importers: [define, "/app/main.ts"],
      dynamicImporters: [],
    });
    const group = createDescriptorsGrouping(planned);
    expect(group(define, info(modules))).toBe(DESCRIPTORS_CHUNK);
    // Left to the entry, the descriptors' chunk would import the entry that imports it.
    expect(group(helper, info(modules))).toBe(DESCRIPTOR_RUNTIME_CHUNK);
    // The words are no runtime: they go with their descriptor, or load later.
    expect(group(words, info(modules))).toBe(DESCRIPTORS_CHUNK);
    expect(group(later, info(modules))).toBeNull();
  });

  it("leaves Vite's preload helper to the app when no descriptor calls it", () => {
    const modules = graph(names("a", 30), ["p"]);
    const helper = "\0vite/preload-helper.js";
    modules.set(helper, { isEntry: false, importers: ["/app/main.ts"], dynamicImporters: [] });
    const group = createDescriptorsGrouping(indexOf(modules));
    expect(group(helper, info(modules))).toBeNull();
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

  it.each([
    [2, 0],
    [24, 1],
    [60, 1],
  ])(
    "an app whose entry imports %i namespaces, and no lazy page, runs, with %i descriptors chunks",
    async (count, chunks) => {
      expect((await expectSmallApp("vite", count, 0)).descriptors).toBe(chunks);
    },
    120_000,
  );

  it.each([
    [2, 0],
    [60, 1],
  ])(
    "an app with %i lazy pages runs, with %i descriptors chunks",
    async (count, chunks) => {
      expect((await expectSmallApp("vite", 3, count)).descriptors).toBe(chunks);
    },
    120_000,
  );

  it.each([
    [24, 0],
    [60, 0],
    [24, 24],
    [3, 60],
  ])(
    "an app whose catalogs import a module that reads the i18n instance (%i entry namespaces, %i lazy pages) runs",
    async (statics, lazy) => {
      const built = await expectSmallApp("vite", statics, lazy, undefined, true);
      expect(built.descriptors).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  it("leaves an app's own manualChunks alone: no descriptors chunk, and it runs", async () => {
    const built = await expectSmallApp("vite", 3, 30, { manualChunks: vendorChunks });
    expect(built.descriptors).toBe(0);
  }, 120_000);

  it("keeps the runtime out of the descriptors chunk, and its name when the words change", async () => {
    const { runtime, descriptors } = await expectStableRuntime();
    expect(runtime.length).toBeGreaterThan(0);
    expect(descriptors).toHaveLength(1);
  }, 120_000);

  it("shares the build with the words groups: no module in two chunks, and the same names twice", async () => {
    expect((await expectWordsAndDescriptors()).length).toBeGreaterThan(0);
  }, 120_000);

  it.each([
    ["words", 25],
    ["words", 60],
    ["app", 25],
    ["app", 60],
  ] as const)(
    "a bundled namespace whose words import %s (%i entry namespaces) runs in both languages",
    async (kind, count) => {
      expect((await expectSmallApp("vite", count, 0, undefined, false, kind)).descriptors).toBe(1);
    },
    120_000,
  );

  // A browser build as it is by default (module preload on): every `import()` calls Vite's
  // preload helper, the one of a bundled namespace's other locale included. An app's own group
  // of the modules its entry reaches takes the helper along; the chunks of the descriptors and of
  // their runtime import nothing of that group back.
  it.each([
    ["its own group of the entry's modules", true, false],
    ["its own group of the entry's modules, and 100 namespaces more", true, true],
    ["no group of its own", false, false],
    ["no group of its own, and 100 namespaces more", false, true],
  ] as const)(
    "an app with module preload, a bundled namespace and %s builds without an import cycle, and runs",
    async (_label, initial, named) => {
      expect((await expectPreloadedApp("vite", { initial, named })).descriptors).toBe(1);
    },
    120_000,
  );

  // Three catalogs in a chain: a bundled namespace's words spread another namespace's catalog,
  // and a third catalog spreads the bundled one. The third's words are a chunk, and the bundled
  // catalog only they import goes with them, with any chunking of the app's own.
  it.each([
    [3, 0, false],
    [3, 0, true],
    [30, 30, false],
    [30, 30, true],
    [3, 60, false],
    [3, 60, true],
  ] as const)(
    "catalogs that import each other in a chain (%i entry namespaces, %i lazy pages, the app's own group of the entry's modules: %s) build without an import cycle, and run",
    async (statics, lazy, initial) => {
      const output = initial ? initialChunk(true) : undefined;
      const built = await expectSmallApp("vite", statics, lazy, output, false, "chain");
      expect(built.descriptors).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  it("words the entry imports go with an app's own chunk of the entry's modules: no import cycle", async () => {
    expect((await expectStartupWords("vite")).cycles).toEqual([]);
  }, 120_000);

  it("a module only one namespace's words import is in their chunk, with no chunking of the app's own", async () => {
    const holders = await expectOwnHelper("vite");
    expect(holders).toHaveLength(2);
    for (const file of holders) expect(file).toMatch(/^assets\/typedintl-(?:en|de)-/u);
  }, 120_000);

  it("says nothing of typedintl's own imports for an app in a folder whose name has a space", async () => {
    const { cycles } = await expectStartupWords("vite", undefined, true);
    expect(cycles).toEqual([]);
  }, 120_000);

  it("keeps the bundler's warning when the app's entry imports another language's words statically", async () => {
    const warnings = await foreignWordsWarnings("vite");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/de\/page3\.ts\?typedintl-words is dynamically imported by/u);
    expect(warnings[0]).toMatch(/statically imported by .*src\/main\.ts/u);
  }, 120_000);

  it("carries an app's advancedChunks groups into the build: they make their chunks, with no import cycle", async () => {
    expect((await expectAdvancedChunks("vite")).length).toBeGreaterThan(0);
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
