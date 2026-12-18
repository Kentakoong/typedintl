import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  type BuiltChunk,
  catalogModuleName,
  collectNamespaceChunks,
  type NamespaceChunks,
} from "../../src/plugins/namespace-chunks.js";
import { typedintl } from "../../src/plugins/vite.js";
import { parseCliConfig } from "../../src/project/config.js";

const fixture = fileURLToPath(new URL("../fixtures/vite-split-app/", import.meta.url));
const typedintlDist = fileURLToPath(
  new URL("../../../typedintl/dist/split/chunks/index.js", import.meta.url),
);
const created: string[] = [];

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the fixture next to it (so it resolves the same packages), with its own root. */
function fixtureCopy(): string {
  const dir = mkdtempSync(path.join(path.dirname(fixture), ".split-"));
  created.push(dir);
  cpSync(fixture, dir, { recursive: true });
  return dir;
}

interface BuildRun {
  readonly outDir: string;
  readonly warnings: readonly string[];
}

async function buildFixture(root: string, mode: "client" | "ssr", base = "/"): Promise<BuildRun> {
  const { build } = await import("vite");
  const outDir = path.join(root, `.out-${mode}`);
  const warnings: string[] = [];
  await build({
    root,
    base,
    configFile: false,
    logLevel: "silent",
    plugins: [typedintl()],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      rolldownOptions: {
        onLog: (level, log) => {
          if (level === "warn") warnings.push(log.message);
        },
      },
      ...(mode === "ssr"
        ? { ssr: "src/entry.ts" }
        : { lib: { entry: "src/entry.ts", formats: ["es"], fileName: "entry" } }),
    },
  });
  return { outDir, warnings };
}

const isChunks = (value: unknown): value is NamespaceChunks =>
  typeof value === "object" && value !== null && "files" in value && "locales" in value;

/** The `namespaceChunks` export of a built entry. */
async function chunksOf(run: BuildRun): Promise<NamespaceChunks> {
  const entry = readdirSync(run.outDir).find((name) => /^entry\.m?js$/u.test(name));
  if (entry === undefined) throw new Error(`no entry in ${run.outDir}`);
  const mod: unknown = await import(pathToFileURL(path.join(run.outDir, entry)).href);
  const chunks: unknown =
    typeof mod === "object" && mod !== null ? Reflect.get(mod, "namespaceChunks") : undefined;
  if (!isChunks(chunks)) throw new TypeError("the bundle does not export namespaceChunks");
  return chunks;
}

const STATIC_IMPORT_RE = /(?:^|\n)\s*(?:import|export)\b[^"'()]*?["'](\.{1,2}\/[^"']+)["']/gu;

/** The files a built chunk imports statically, relative to the output directory. */
function staticImports(outDir: string, file: string): string[] {
  const code = readFileSync(path.join(outDir, file), "utf8");
  return [...code.matchAll(STATIC_IMPORT_RE)].map((match) =>
    path.posix.join(path.posix.dirname(file), match[1] ?? ""),
  );
}

/** `files` and everything they import statically. */
function withImports(outDir: string, files: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const imported of staticImports(outDir, file)) visit(imported);
  };
  for (const file of files) visit(file);
  return seen;
}

describe.skipIf(!existsSync(typedintlDist))("typedintl() namespace chunks (vite.build)", () => {
  it("the server build gets the client chunks of each namespace, and they are real files", async () => {
    const root = fixtureCopy();
    const client = await buildFixture(root, "client", "/app/");
    // The client's own copy stays empty: the browser renders no hints.
    expect(await chunksOf(client)).toEqual({ base: "/", files: [], locales: {} });

    const server = await buildFixture(root, "ssr");
    expect(server.warnings).toEqual([]);
    const chunks = await chunksOf(server);
    expect(chunks.base).toBe("/app/");
    expect(Object.keys(chunks.locales)).toEqual(["de", "en"]);
    for (const locale of ["de", "en"]) {
      expect(Object.keys(chunks.locales[locale] ?? {})).toEqual(["", "common", "pages.checkout"]);
    }
    for (const file of chunks.files) {
      expect(existsSync(path.join(client.outDir, file))).toBe(true);
    }

    const filesOf = (locale: string, namespace: string): string[] =>
      (chunks.locales[locale]?.[namespace] ?? []).map((index) => chunks.files[index] ?? "");
    const read = (file: string): string => readFileSync(path.join(client.outDir, file), "utf8");
    // The first file is the namespace's own chunk.
    expect(read(filesOf("de", "pages.checkout")[0] ?? "")).toContain("Zur Kasse");
    expect(read(filesOf("en", "common")[0] ?? "")).toContain("Hello, ");
    // `""` is the locale's index chunk: it imports the locale's namespace chunks.
    const index = read(filesOf("de", "")[0] ?? "");
    for (const namespace of ["common", "pages.checkout"]) {
      expect(index).toContain(path.posix.basename(filesOf("de", namespace)[0] ?? "?"));
    }
    expect(filesOf("de", "")).not.toEqual(filesOf("en", ""));

    // Every chunk a namespace chunk imports is listed with it, or loads with the entry anyway.
    const initial = withImports(client.outDir, ["entry.js"]);
    for (const locale of ["de", "en"]) {
      for (const namespace of ["", "common", "pages.checkout"]) {
        const listed = filesOf(locale, namespace);
        expect(listed.length).toBeGreaterThan(0);
        for (const needed of withImports(client.outDir, listed)) {
          expect(listed.includes(needed) || initial.has(needed)).toBe(true);
        }
        for (const file of listed) expect(initial.has(file)).toBe(false);
      }
    }
    // The namespace chunks share the precompiled-message runtime, which the entry does not load:
    // its chunk comes with each of them.
    const shared = filesOf("de", "common").filter((file) =>
      filesOf("en", "pages.checkout").includes(file),
    );
    expect(shared.some((file) => read(file).includes("registerCompiled"))).toBe(true);
  }, 60_000);

  it("a server build without the client build warns and gets no chunks", async () => {
    const root = fixtureCopy();
    const server = await buildFixture(root, "ssr");
    expect(server.warnings.join("\n")).toContain("@typedintl/core/split/chunks is empty");
    expect(await chunksOf(server)).toEqual({ base: "/", files: [], locales: {} });
  }, 60_000);
});

describe("collectNamespaceChunks", () => {
  const root = path.resolve("/project");
  const setup = {
    root,
    workspaceRoot: root,
    config: parseCliConfig({
      locales: ["en", "th"],
      catalogs: "src/locales/{locale}/{namespace}.ts",
    }),
  };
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
    // Not catalogs: a barrel, an undeclared locale, a page that imports one namespace itself.
    chunk("assets/barrel.js", ["src/locales/en/index.ts", "src/locales/fr/home.ts"]),
    chunk("assets/page.js", ["src/page.ts"], { dynamicImports: ["assets/home-th.js"] }),
  ];

  it("lists each namespace's chunk with its imports, without what the entry loads", () => {
    expect(collectNamespaceChunks(bundle, setup, "/")).toEqual({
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
    expect(collectNamespaceChunks(bundle.toReversed(), setup, "/")).toEqual(
      collectNamespaceChunks(bundle, setup, "/"),
    );
  });

  it("a chunk that imports all of one locale's namespace chunks is its index", () => {
    const withIndex = [
      ...bundle,
      chunk("assets/th.js", ["src/catalogs/th.ts"], {
        dynamicImports: ["assets/home-th.js", "assets/cart-th.js"],
      }),
    ];
    const { files, locales } = collectNamespaceChunks(withIndex, setup, "/");
    expect((locales["th"]?.[""] ?? []).map((index) => files[index])).toEqual(["assets/th.js"]);
    expect(locales["en"]?.[""]).toBeUndefined();
  });

  it("namespace modules in the entry need no hint", () => {
    const eager = [chunk("assets/main.js", ["src/locales/en/home.ts"], { isEntry: true })];
    expect(collectNamespaceChunks(eager, setup, "/")).toEqual({
      base: "/",
      files: [],
      locales: {},
    });
  });

  it("names catalog modules as the config's pattern does", () => {
    const nested = {
      ...setup,
      config: parseCliConfig({
        locales: ["en", "th"],
        catalogs: "src/locales/{namespace}/{locale}.ts",
      }),
    };
    expect(catalogModuleName(path.join(root, "src/locales/pages/auth/th.ts"), nested)).toEqual({
      locale: "th",
      namespace: "pages.auth",
    });
    expect(catalogModuleName(path.join(root, "src/pages/auth.ts"), nested)).toBeUndefined();
    const globs = { ...setup, config: parseCliConfig({ catalogs: ["locales/**/*.json"] }) };
    expect(catalogModuleName(path.join(root, "locales/th/pages/auth.json"), globs)).toEqual({
      locale: "th",
      namespace: "pages.auth",
    });
    const perLocale = {
      ...setup,
      config: parseCliConfig({ catalogs: { en: "messages/en.json", th: "messages/th/*.json" } }),
    };
    expect(catalogModuleName(path.join(root, "messages/en.json"), perLocale)).toEqual({
      locale: "en",
      namespace: "",
    });
    // A per-locale map merges a locale's files whole, as `typedintl check` reads them.
    expect(catalogModuleName(path.join(root, "messages/th/home.json"), perLocale)).toEqual({
      locale: "th",
      namespace: "",
    });
  });
});
