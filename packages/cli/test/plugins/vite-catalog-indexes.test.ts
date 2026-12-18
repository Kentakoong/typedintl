import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "vite";
import { describe, expect, it, vi } from "vitest";
import { typedintl } from "../../src/plugins/vite.js";
import {
  buildFixture,
  buildServer,
  entryFile,
  expectRealChunks,
  exportsOf,
  filesOf,
  fixtureCopy,
  typedintlDist,
} from "../helpers/split-build.js";

/** The modules of a split catalog (the runtime's own key, `Symbol.for`). */
const SPLIT = Symbol.for("typedintl.split");

interface Entry {
  readonly locale: string;
  readonly namespace: string;
  readonly value: () => Promise<unknown>;
}

const isEntryList = (value: unknown): value is Entry[] =>
  Array.isArray(value) &&
  value.every(
    (entry: unknown) =>
      typeof entry === "object" && entry !== null && "namespace" in entry && "value" in entry,
  );

const isLoader = (value: unknown): value is () => Promise<unknown> => typeof value === "function";

/** `value[key]`, for an object; `undefined` otherwise. */
const field = (value: unknown, key: string | symbol): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The modules of the index a locale loader resolves to. */
async function indexOf(loader: unknown): Promise<Entry[]> {
  if (!isLoader(loader)) throw new TypeError("not a loader");
  const entries = field(field(await loader(), "default"), SPLIT);
  if (!isEntryList(entries)) throw new TypeError("not a split catalog");
  return entries;
}

/** The `catalogs` export of a built entry. */
async function catalogsOf(outDir: string, entry: string): Promise<Record<string, unknown>> {
  const url = `${pathToFileURL(path.join(outDir, entry)).href}?catalogs=${Math.random()}`;
  const mod: unknown = await import(url);
  const catalogs: unknown =
    typeof mod === "object" && mod !== null ? Reflect.get(mod, "catalogs") : undefined;
  if (typeof catalogs !== "object" || catalogs === null) throw new TypeError("no catalogs");
  return { ...catalogs };
}

/** An app at `<workspace>/app` and a shared package's catalogs at `<workspace>/shared`. */
function workspaceCopy(): { readonly app: string; readonly shared: string } {
  const workspace = fixtureCopy();
  const app = path.join(workspace, "app");
  mkdirSync(app);
  for (const name of ["src", "typedintl.config.json"]) {
    renameSync(path.join(workspace, name), path.join(app, name));
  }
  const shared = path.join(workspace, "shared", "locales");
  const write = (namespace: string, locale: string, text: string): void => {
    const dir = path.join(shared, ...namespace.split("."));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, `${locale}.ts`),
      `export default { title: ${JSON.stringify(text)}, nested: { deep: { label: "x" } } } as const;\n`,
    );
  };
  for (const [namespace, en, de] of [
    ["forms", "Form", "Formular"],
    ["forms.fields", "Field", "Feld"],
    ["errors", "Error", "Fehler"],
    ["unused", "Unused", "Unbenutzt"],
  ] as const) {
    write(namespace, "en", en);
    write(namespace, "de", de);
  }
  writeFileSync(
    path.join(app, "typedintl.config.json"),
    JSON.stringify({
      locales: ["en", "de"],
      syntax: "icu",
      catalogs: [
        { pattern: "src/locales/{namespace}/{locale}.ts" },
        { pattern: "../shared/locales/{namespace}/{locale}.ts", mount: "shared" },
      ],
    }),
  );
  return { app, shared };
}

const SHARED_PATTERN = "../shared/locales/{namespace}/{locale}.ts";

describe.skipIf(!existsSync(typedintlDist))("typedintl() catalog indexes (vite.build)", () => {
  it("each locale's generated index is its own chunk, each namespace too, and hints resolve", async () => {
    const root = fixtureCopy();
    const client = await buildFixture(root, { mode: "client", entry: "virtual-entry" });
    const server = await buildServer(root, { entry: "virtual-entry" });
    expect([...client.warnings, ...server.warnings]).toEqual([]);

    const { namespaceChunks: chunks } = await exportsOf(server);
    expect(Object.keys(chunks.locales)).toEqual(["de", "en"]);
    for (const locale of ["de", "en"]) {
      // `""`: the generated index is recognized as the locale's index chunk.
      expect(Object.keys(chunks.locales[locale] ?? {})).toEqual(["", "common", "pages.checkout"]);
      const [index] = filesOf(chunks, locale, "");
      const code = readFileSync(path.join(client.outDir, index ?? ""), "utf8");
      expect(code).toContain("splitCatalogByNamespace");
      for (const namespace of ["common", "pages.checkout"]) {
        const [own] = filesOf(chunks, locale, namespace);
        expect(own).not.toBe(index);
        expect(code).toContain(path.posix.basename(own ?? "?"));
      }
    }
    expectRealChunks(client, chunks);
    // The entry holds the loaders only, not any locale's index or namespace.
    const entry = readFileSync(path.join(client.outDir, entryFile(client)), "utf8");
    expect(entry).not.toContain("Zur Kasse");
    expect(entry).not.toContain("splitCatalogByNamespace(");

    // The server build loads the same catalogs, deep-frozen by default.
    const catalogs = await catalogsOf(server.outDir, entryFile(server));
    expect(Object.keys(catalogs)).toEqual(["en", "de"]);
    const entries = await indexOf(catalogs["de"]);
    expect(entries.map((module) => [module.locale, module.namespace])).toEqual([
      ["de", "common"],
      ["de", "pages.checkout"],
    ]);
    const checkout: unknown = await entries[1]?.value();
    const catalog: unknown =
      typeof checkout === "object" && checkout !== null ? Reflect.get(checkout, "default") : 0;
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(JSON.stringify(catalog)).toContain("Zur Kasse");
  }, 60_000);

  it("a shared package outside the root: mounted, only the listed namespaces, and typed", async () => {
    const { app } = workspaceCopy();
    const plugin = {
      catalogs: {
        namespaces: { [SHARED_PATTERN]: ["shared.forms", "shared.errors", "shared.missing"] },
        types: "src/typedintl-catalogs.d.ts",
      },
    };
    const client = await buildFixture(app, { mode: "client", entry: "virtual-entry", plugin });
    const server = await buildServer(app, { entry: "virtual-entry", plugin });
    // The listed namespace no catalog holds is reported, once a build.
    for (const run of [client, server]) {
      expect(run.warnings.join("\n")).toContain('holds the namespace "shared.missing"');
      expect(run.warnings).toHaveLength(1);
    }
    const { namespaceChunks: chunks } = await exportsOf(server);
    expect(Object.keys(chunks.locales["en"] ?? {})).toEqual([
      "",
      "common",
      "pages.checkout",
      "shared.errors",
      "shared.forms",
      "shared.forms.fields",
    ]);
    expectRealChunks(client, chunks);
    const entries = await indexOf((await catalogsOf(server.outDir, entryFile(server)))["en"]);
    expect(entries.map((entry) => entry.namespace)).not.toContain("shared.unused");

    // Freezing reaches every level of a module's catalog.
    const forms: unknown = await entries
      .find((entry) => entry.namespace === "shared.forms")
      ?.value();
    const nested: unknown = JSON.parse(JSON.stringify(forms));
    expect(nested).toEqual({ default: { title: "Form", nested: { deep: { label: "x" } } } });
    const deep = field(field(field(forms, "default"), "nested"), "deep");
    expect(typeof deep).toBe("object");
    expect(Object.isFrozen(deep)).toBe(true);

    // The declaration types every namespace of the source locale, the unlisted one included.
    const types = readFileSync(path.join(app, "src/typedintl-catalogs.d.ts"), "utf8");
    expect(types).toContain('declare module "virtual:typedintl/catalogs"');
    expect(types).toContain('readonly "shared": {');
    expect(types).toContain('typeof import("../../shared/locales/unused/en.js")');
    expect(types).toContain('readonly "en": () => Promise');
  }, 60_000);

  it("freeze: false leaves loaded catalogs as they are", async () => {
    const root = fixtureCopy();
    const server = await buildFixture(root, {
      mode: "ssr",
      entry: "virtual-entry",
      plugin: { catalogs: { freeze: false } },
    });
    const entries = await indexOf((await catalogsOf(server.outDir, entryFile(server)))["en"]);
    const common: unknown = await entries[0]?.value();
    expect(Object.isFrozen(field(common, "default"))).toBe(false);
  }, 60_000);

  it("a namespace selection for a pattern the config does not have fails the build", async () => {
    const root = fixtureCopy();
    await expect(
      buildFixture(root, {
        mode: "client",
        entry: "virtual-entry",
        plugin: { catalogs: { namespaces: { "nope/{namespace}/{locale}.ts": ["x"] } } },
      }),
    ).rejects.toThrow(/not a pattern of the config's `catalogs`/u);
  }, 60_000);
});

describe("typedintl() catalog indexes (dev server)", () => {
  it("serves the indexes, and a catalog added or removed reloads them and the types", async () => {
    const root = fixtureCopy();
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [typedintl({ catalogs: { types: "src/typedintl-catalogs.d.ts" } })],
    });
    try {
      await server.pluginContainer.buildStart({});
      const load = async (): Promise<string[]> => {
        const mod = await server.ssrLoadModule("virtual:typedintl/catalogs");
        const entries = await indexOf(field(mod["default"], "en"));
        return entries.map((entry) => entry.namespace);
      };
      expect(await load()).toEqual(["common", "pages.checkout"]);
      const types = path.join(root, "src/typedintl-catalogs.d.ts");
      expect(readFileSync(types, "utf8")).not.toContain('"help"');

      const added = path.join(root, "src/locales/help/en.ts");
      mkdirSync(path.dirname(added));
      const seen = new Promise((resolve) => {
        server.watcher.once("add", resolve);
      });
      writeFileSync(added, 'export default { title: "Help" };\n');
      await seen;
      expect(await load()).toEqual(["common", "help", "pages.checkout"]);
      await vi.waitFor(() => {
        expect(readFileSync(types, "utf8")).toContain('readonly "help":');
      });

      const gone = new Promise((resolve) => {
        server.watcher.once("unlink", resolve);
      });
      unlinkSync(added);
      await gone;
      expect(await load()).toEqual(["common", "pages.checkout"]);
      expect(readdirSync(path.dirname(added))).toEqual([]);
    } finally {
      await server.close();
    }
  }, 60_000);
});
