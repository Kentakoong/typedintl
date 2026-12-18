import { cpSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type BuiltChunk,
  CHUNKS_FILE,
  collectNamespaceChunks,
  createCatalogNamer,
  isNamespaceChunks,
} from "../../src/plugins/namespace-chunks.js";
import { parseCliConfig } from "../../src/project/config.js";
import {
  buildFixture,
  buildServer,
  EMPTY,
  entryFile,
  expectRealChunks,
  exportsOf,
  filesOf,
  fixtureCopy,
  typedintlDist,
} from "../helpers/split-build.js";

describe.skipIf(!existsSync(typedintlDist))("typedintl() namespace chunks (vite.build)", () => {
  it("the server build gets the client chunks of each namespace, and they are real files", async () => {
    const root = fixtureCopy();
    const client = await buildFixture(root, { mode: "client", base: "/app/" });
    expect(client.warnings).toEqual([]);
    // The browser gets the stub: no map, no helper, no links.
    const browser = await exportsOf(client);
    expect(browser.namespaceChunks).toEqual(EMPTY);
    expect(browser.namespacePreloadLinks({ de: ["common"] })).toEqual([]);
    // (Its comment names the link; the helper's code would hold the `rel` as a string.)
    expect(readFileSync(path.join(client.outDir, entryFile(client)), "utf8")).not.toMatch(
      /rel:\s*["']modulepreload/u,
    );

    const server = await buildServer(root);
    expect(server.warnings).toEqual([]);
    const { namespaceChunks: chunks, namespacePreloadLinks } = await exportsOf(server);
    expect(chunks.base).toBe("/app/");
    expect(Object.keys(chunks.locales)).toEqual(["de", "en"]);
    for (const locale of ["de", "en"]) {
      expect(Object.keys(chunks.locales[locale] ?? {})).toEqual(["", "common", "pages.checkout"]);
    }
    expectRealChunks(client, chunks);

    // `""` is the locale's index chunk (the module that calls `splitCatalog`), and only that: the
    // page that `import()`s `en`'s `common` itself is not one.
    const read = (file: string): string => readFileSync(path.join(client.outDir, file), "utf8");
    for (const locale of ["de", "en"]) {
      const [index, ...rest] = filesOf(chunks, locale, "");
      expect(rest.filter((file) => !filesOf(chunks, locale, "common").includes(file))).toEqual([]);
      for (const namespace of ["common", "pages.checkout"]) {
        expect(read(index ?? "")).toContain(
          path.posix.basename(filesOf(chunks, locale, namespace)[0] ?? "?"),
        );
      }
    }
    // The namespace chunks share the precompiled-message runtime, which the entry does not load:
    // its chunk comes with each of them.
    const shared = filesOf(chunks, "de", "common").filter((file) =>
      filesOf(chunks, "en", "pages.checkout").includes(file),
    );
    expect(shared.some((file) => read(file).includes("registerCompiled"))).toBe(true);

    // The server's helper is bound to the map: one call gives the page's links.
    const links = namespacePreloadLinks({ de: ["pages.checkout"] });
    expect(links.map((link) => link.href).toSorted()).toEqual(
      [...new Set([...filesOf(chunks, "de", "pages.checkout"), ...filesOf(chunks, "de", "")])]
        .map((file) => `/app/${file}`)
        .toSorted(),
    );
    expect(links.every((link) => link.rel === "modulepreload")).toBe(true);
  }, 60_000);

  it("a lazy glob in the entry has no index chunk: each namespace lists its own chunks", async () => {
    const root = fixtureCopy();
    const client = await buildFixture(root, { mode: "client", entry: "glob-entry" });
    const server = await buildServer(root, { entry: "glob-entry" });
    expect([...client.warnings, ...server.warnings]).toEqual([]);
    const { namespaceChunks: chunks } = await exportsOf(server);
    for (const locale of ["de", "en"]) {
      expect(Object.keys(chunks.locales[locale] ?? {})).toEqual(["common", "pages.checkout"]);
    }
    expectRealChunks(client, chunks);
  }, 60_000);

  it("a server build in another process reads the map the client build wrote", async () => {
    const root = fixtureCopy();
    const client = await buildFixture(root, { mode: "client" });
    const written: unknown = JSON.parse(
      readFileSync(path.join(client.outDir, CHUNKS_FILE), "utf8"),
    );
    expect(isNamespaceChunks(written)).toBe(true);
    // A copy of the output: this process built nothing there, so only the file can answer.
    cpSync(client.outDir, path.join(root, "published"), { recursive: true });
    const server = await buildServer(root, { plugin: { clientOutDir: "published" } });
    expect(server.warnings).toEqual([]);
    expect((await exportsOf(server)).namespaceChunks).toEqual(written);
  }, 60_000);

  it("a server build without a client build warns and gets no chunks", async () => {
    const root = fixtureCopy();
    const server = await buildServer(root);
    expect(server.warnings.join("\n")).toContain("@typedintl/core/split/chunks is empty");
    expect(server.warnings.join("\n")).toContain("clientOutDir");
    const built = await exportsOf(server);
    expect(built.namespaceChunks).toEqual(EMPTY);
    expect(built.namespacePreloadLinks({ de: ["common"] })).toEqual([]);
  }, 60_000);

  it.each(["./", ""])(
    "a relative base (%j) gives no hints, warns, and replaces an earlier build's map",
    async (base) => {
      const root = fixtureCopy();
      await buildFixture(root, { mode: "client" });
      expect((await exportsOf(await buildServer(root))).namespaceChunks.files).not.toEqual([]);
      // The same output directory, built again: the earlier map must not survive.
      const client = await buildFixture(root, { mode: "client", base });
      expect(client.warnings.join("\n")).toContain(
        "No namespace preload hints: `base` is relative",
      );
      expect(JSON.parse(readFileSync(path.join(client.outDir, CHUNKS_FILE), "utf8"))).toEqual(
        EMPTY,
      );
      const server = await buildServer(root);
      expect((await exportsOf(server)).namespaceChunks).toEqual(EMPTY);
    },
    60_000,
  );
});

describe("collectNamespaceChunks", () => {
  const root = path.resolve("/project");
  const setupOf = (config: Parameters<typeof parseCliConfig>[0]) => ({
    root,
    workspaceRoot: root,
    config: parseCliConfig(config),
  });
  const setup = setupOf({ locales: ["en", "th"], catalogs: "src/locales/{locale}/{namespace}.ts" });
  const chunk = (
    fileName: string,
    modules: readonly string[],
    extra: Partial<BuiltChunk> = {},
  ): BuiltChunk => ({
    fileName,
    isEntry: false,
    imports: [],
    dynamicImports: [],
    moduleIds: modules.map((file) => path.join(root, file)),
    ...extra,
  });
  const bundle: BuiltChunk[] = [
    chunk("assets/main.js", ["src/main.ts"], {
      isEntry: true,
      imports: ["assets/runtime.js"],
      dynamicImports: ["assets/home-th.js", "assets/cart-th.js", "assets/home-en.js"],
    }),
    chunk("assets/runtime.js", ["src/runtime.ts"]),
    chunk("assets/home-th.js", ["src/locales/th/home.ts?v=1"], {
      imports: ["assets/runtime.js", "assets/terms.js"],
    }),
    chunk("assets/cart-th.js", ["src/locales/th/cart.ts"], { imports: ["assets/terms.js"] }),
    chunk("assets/terms.js", ["src/terms.ts"], { imports: ["assets/deep.js"] }),
    chunk("assets/deep.js", ["src/deep.ts"], { imports: ["assets/terms.js"] }),
    chunk("assets/home-en.js", ["src/locales/en/home.ts", "src/locales/en/cart.ts"]),
    // Not catalogs: a barrel, an undeclared locale.
    chunk("assets/barrel.js", ["src/locales/en/index.ts", "src/locales/fr/home.ts"]),
    // A lazy route that `import()`s the only lazy chunk of `en`, and one of `th`.
    chunk("assets/page.js", ["src/page.ts"], { dynamicImports: ["assets/home-en.js"] }),
    chunk("assets/other.js", ["src/other.ts"], { dynamicImports: ["assets/home-th.js"] }),
  ];

  it("lists each namespace's chunk with its imports, without what the entry loads", () => {
    expect(collectNamespaceChunks(bundle, setup, { base: "/" })).toEqual({
      base: "/",
      files: [
        "assets/home-en.js",
        "assets/cart-th.js",
        "assets/terms.js",
        "assets/deep.js",
        "assets/home-th.js",
      ],
      locales: {
        en: { cart: [0], home: [0] },
        th: { cart: [1, 2, 3], home: [4, 2, 3] },
      },
    });
  });

  it("is the same for any order of the bundle", () => {
    expect(collectNamespaceChunks(bundle.toReversed(), setup, { base: "/" })).toEqual(
      collectNamespaceChunks(bundle, setup, { base: "/" }),
    );
  });

  it("only a chunk that holds an index module is a locale's index", () => {
    const withIndex = [
      ...bundle,
      chunk("assets/th.js", ["src/catalogs/th.ts", "src/helper.ts"], {
        imports: ["assets/terms.js"],
        dynamicImports: ["assets/home-th.js", "assets/cart-th.js"],
      }),
    ];
    const indexModules = new Set([path.join(root, "src/catalogs/th.ts")]);
    const { files, locales } = collectNamespaceChunks(withIndex, setup, {
      base: "/",
      indexModules,
    });
    expect((locales["th"]?.[""] ?? []).map((index) => files[index])).toEqual([
      "assets/th.js",
      "assets/terms.js",
      "assets/deep.js",
    ]);
    // `page.js` imports all of `en`'s lazy chunks (the only one), `other.js` one of `th`'s:
    // neither calls `splitCatalog`, so neither is hinted on every page.
    expect(locales["en"]?.[""]).toBeUndefined();
    expect(files).not.toContain("assets/page.js");
    expect(files).not.toContain("assets/other.js");
    const unmarked = collectNamespaceChunks(withIndex, setup, { base: "/" });
    expect(unmarked.locales["th"]?.[""]).toBeUndefined();
  });

  it("an index module that imports two locales' namespaces belongs to neither", () => {
    const both = [
      ...bundle,
      chunk("assets/all.js", ["src/catalogs/all.ts"], {
        dynamicImports: ["assets/home-th.js", "assets/home-en.js"],
      }),
    ];
    const indexModules = new Set([path.join(root, "src/catalogs/all.ts")]);
    const { locales } = collectNamespaceChunks(both, setup, { base: "/", indexModules });
    expect(locales["th"]?.[""]).toBeUndefined();
    expect(locales["en"]?.[""]).toBeUndefined();
  });

  it("an index that imports a chunk shared across locales: a generated one's id names its locale", () => {
    // An app's chunk groups put one namespace of every locale in one chunk.
    const shared = chunk("assets/locale-static.js", [
      "src/locales/en/static.ts",
      "src/locales/th/static.ts",
    ]);
    const id = "\0virtual:typedintl/catalogs/typedintl-catalogs-th";
    const generated = {
      ...chunk("assets/typedintl-catalogs-th.js", []),
      moduleIds: [id],
      dynamicImports: ["assets/locale-static.js"],
    };
    const handWritten = chunk("assets/catalogs-th.js", ["src/catalogs/th.ts"], {
      dynamicImports: ["assets/locale-static.js", "assets/home-th.js"],
    });
    for (const [index, module] of [
      [generated, id],
      [handWritten, path.join(root, "src/catalogs/th.ts")],
    ] as const) {
      const { files, locales } = collectNamespaceChunks([...bundle, shared, index], setup, {
        base: "/",
        indexModules: new Set([module]),
      });
      expect((locales["th"]?.[""] ?? []).map((at) => files[at])).toEqual([index.fileName]);
      expect(locales["en"]?.[""]).toBeUndefined();
    }
  });

  it("namespace modules in the entry need no hint", () => {
    const eager = [chunk("assets/main.js", ["src/locales/en/home.ts"], { isEntry: true })];
    expect(collectNamespaceChunks(eager, setup, { base: "/" })).toEqual(EMPTY);
    // Next to lazy ones it is listed with no files: known to the map, with nothing to hint.
    const mixed = [...eager, chunk("assets/cart.js", ["src/locales/en/cart.ts"])];
    expect(collectNamespaceChunks(mixed, setup, { base: "/" })).toEqual({
      base: "/",
      files: ["assets/cart.js"],
      locales: { en: { cart: [0], home: [] } },
    });
  });

  it("names catalog modules as the config's pattern or globs do", () => {
    const nested = createCatalogNamer(
      setupOf({ locales: ["en", "th"], catalogs: "src/locales/{namespace}/{locale}.ts" }),
    );
    expect(nested(path.join(root, "src/locales/pages/auth/th.ts"))).toEqual({
      locale: "th",
      namespace: "pages.auth",
    });
    expect(nested(path.join(root, "src/pages/auth.ts"))).toBeUndefined();
    const globs = createCatalogNamer(setupOf({ catalogs: ["locales/**/*.json"] }));
    expect(globs(path.join(root, "locales/th/pages/auth.json"))).toEqual({
      locale: "th",
      namespace: "pages.auth",
    });
  });

  it("a per-locale map names a namespace by the path under the locale's folder", () => {
    const nameOf = createCatalogNamer(
      setupOf({
        catalogs: {
          en: "messages/en.json",
          th: ["messages/th/*.json", "more/th/**/*.json"],
          de: "flat/*.de.json",
        },
      }),
    );
    // One whole-locale file: every namespace needs it.
    expect(nameOf(path.join(root, "messages/en.json"))).toEqual({ locale: "en", namespace: "" });
    expect(nameOf(path.join(root, "messages/th/home.json"))).toEqual({
      locale: "th",
      namespace: "home",
    });
    expect(nameOf(path.join(root, "more/th/pages/auth.json"))).toEqual({
      locale: "th",
      namespace: "pages.auth",
    });
    // No folder of the locale: the path does not tell the namespace.
    expect(nameOf(path.join(root, "flat/home.de.json"))).toEqual({
      locale: "de",
      glob: "flat/*.de.json",
    });
    expect(nameOf(path.join(root, "messages/fr/home.json"))).toBeUndefined();
    // A glob without a wildcard is one whole-locale file, even inside the locale's folder.
    const single = createCatalogNamer(setupOf({ catalogs: { en: "locales/en/messages.json" } }));
    expect(single(path.join(root, "locales/en/messages.json"))).toEqual({
      locale: "en",
      namespace: "",
    });
  });

  it("a chunk map needs an absolute base", () => {
    const map = { files: ["a.js"], locales: { en: { home: [0] } } };
    expect(isNamespaceChunks({ ...map, base: "/app/" })).toBe(true);
    expect(isNamespaceChunks({ ...map, base: "https://cdn.example/" })).toBe(true);
    for (const base of ["./", "", "assets/"])
      expect(isNamespaceChunks({ ...map, base })).toBe(false);
    expect(isNamespaceChunks({ ...map, base: "/", locales: { en: { home: ["0"] } } })).toBe(false);
  });

  it("a per-locale map hints each namespace's own chunk, and nothing it cannot name", () => {
    const perLocale = setupOf({
      catalogs: { th: "messages/th/*.json", de: "flat/*.de.json" },
    });
    const warnings: string[] = [];
    const built = collectNamespaceChunks(
      [
        chunk("assets/main.js", ["src/main.ts"], { isEntry: true }),
        chunk("assets/home.js", ["messages/th/home.json"]),
        chunk("assets/cart.js", ["messages/th/cart.json"]),
        chunk("assets/home-de.js", ["flat/home.de.json"]),
        chunk("assets/cart-de.js", ["flat/cart.de.json"]),
      ],
      perLocale,
      {
        base: "/",
        onWarning: (message) => {
          warnings.push(message);
        },
      },
    );
    // Not `th: { "": [everything] }`: a page hints only the namespaces it loads.
    expect(built).toEqual({
      base: "/",
      files: ["assets/cart.js", "assets/home.js"],
      locales: { th: { cart: [0], home: [1] } },
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('No preload hints for the "de" catalogs of flat/*.de.json');
  });
});
