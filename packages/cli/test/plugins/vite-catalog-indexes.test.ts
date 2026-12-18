import { execFile } from "node:child_process";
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
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";
import { describe, expect, it, vi } from "vitest";
import { catalogIndexLocale, typedintl } from "../../src/plugins/vite.js";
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

/** Runs `node` with `args`, without blocking the servers this process runs; its stdout. */
const node = (args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }) =>
  new Promise<string>((resolve, reject) => {
    execFile(process.execPath, args, { ...options, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error === null) resolve(stdout);
      else reject(new Error(`${error.message}\n${stdout}\n${stderr}`));
    });
  });
const REPO = fileURLToPath(new URL("../../../../", import.meta.url));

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
  const catalogs = field(mod, "catalogs");
  if (typeof catalogs !== "object" || catalogs === null) throw new TypeError("no catalogs");
  return { ...catalogs };
}

const SHARED_PATTERN = "../shared/locales/{namespace}/{locale}.ts";

/**
 * An app at `<workspace>/app`, a shared package's catalogs at `<workspace>/shared` (mounted at
 * `shared`, two of its namespaces selected) and overrides of them at `<workspace>/overrides`.
 */
function workspaceCopy(config: Readonly<Record<string, unknown>> = {}): {
  readonly app: string;
  readonly workspace: string;
} {
  const workspace = fixtureCopy();
  const app = path.join(workspace, "app");
  mkdirSync(app);
  for (const name of ["src", "typedintl.config.json"]) {
    renameSync(path.join(workspace, name), path.join(app, name));
  }
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(workspace, file)), { recursive: true });
    writeFileSync(path.join(workspace, file), text);
  };
  for (const [namespace, en, de] of [
    ["forms", "Form", "Formular"],
    ["forms.fields", "Field", "Feld"],
    ["errors", "Error", "Fehler"],
    ["unused", "Unused", "Unbenutzt"],
  ] as const) {
    for (const [locale, text] of [
      ["en", en],
      ["de", de],
    ] as const) {
      write(
        `shared/locales/${namespace.replaceAll(".", "/")}/${locale}.ts`,
        `export default { title: ${JSON.stringify(text)}, nested: { deep: { label: "x" } } } as const;\n`,
      );
    }
  }
  // A real module namespace among a catalog's exports (`export * as`), and an override.
  write("shared/parts/labels.ts", 'export const label = { text: "Label" };\n');
  write(
    "overrides/locales/forms/en.ts",
    'export * as parts from "../../../shared/parts/labels.ts";\nexport default { title: "Form (override)" } as const;\n',
  );
  writeFileSync(
    path.join(app, "typedintl.config.json"),
    JSON.stringify({
      locales: ["en", "de"],
      syntax: "icu",
      catalogs: [
        { pattern: "src/locales/{namespace}/{locale}.ts" },
        { pattern: SHARED_PATTERN, mount: "shared", namespaces: ["shared.forms", "shared.errors"] },
        { pattern: "../overrides/locales/{namespace}/{locale}.ts", mount: "shared" },
      ],
      catalogTypes: "src/typedintl-catalogs.d.ts",
      ...config,
    }),
  );
  return { app, workspace };
}

/** Sets keys of a fixture copy's config. */
function configure(root: string, config: Readonly<Record<string, unknown>>): void {
  const file = path.join(root, "typedintl.config.json");
  const current: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof current !== "object" || current === null) throw new TypeError("not a config");
  writeFileSync(file, JSON.stringify({ ...current, ...config }));
}

describe.skipIf(!existsSync(typedintlDist))("typedintl() catalog indexes (vite.build)", () => {
  it("each locale's generated index is its own named chunk, each namespace too, and hints resolve", async () => {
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
      expect(path.posix.basename(index ?? "")).toMatch(
        new RegExp(`^typedintl-catalogs-${locale}-[\\w-]+\\.js$`, "u"),
      );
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
    const catalog = field(checkout, "default");
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(JSON.stringify(catalog)).toContain("Zur Kasse");
  }, 60_000);

  it("a shared package outside the root: mounted, selected namespaces only, config order, typed", async () => {
    const { app } = workspaceCopy();
    const client = await buildFixture(app, { mode: "client", entry: "virtual-entry" });
    const server = await buildServer(app, { entry: "virtual-entry" });
    // The re-export keeps the override's module from being precompiled; nothing else warns.
    const warnings = [...client.warnings, ...server.warnings].filter(
      (warning) => !warning.includes("cannot be precompiled statically: re-export"),
    );
    expect(warnings).toEqual([]);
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
    // Config order: the override entry's module comes last, so it wins the merge.
    expect(entries.map((entry) => entry.namespace)).toEqual([
      "common",
      "pages.checkout",
      "shared.errors",
      "shared.forms",
      "shared.forms.fields",
      "shared.forms",
    ]);

    // Freezing reaches every level of a module's catalog.
    const forms: unknown = await entries[3]?.value();
    expect(JSON.parse(JSON.stringify(forms))).toEqual({
      default: { title: "Form", nested: { deep: { label: "x" } } },
    });
    const deep = field(field(field(forms, "default"), "nested"), "deep");
    expect(typeof deep).toBe("object");
    expect(Object.isFrozen(deep)).toBe(true);
    // A re-exported namespace (`export * as`) is walked, not frozen.
    const override: unknown = await entries[5]?.value();
    expect(Object.isFrozen(field(field(override, "parts"), "label"))).toBe(true);

    // The declaration (the config's `catalogTypes`) types the selected namespaces only.
    const types = readFileSync(path.join(app, "src/typedintl-catalogs.d.ts"), "utf8");
    expect(types).toContain('declare module "virtual:typedintl/catalogs"');
    expect(types).toContain("readonly shared: {");
    expect(types).toContain('typeof import("../../shared/locales/forms/fields/en.js")');
    expect(types).not.toContain("unused");
    expect(types).toContain("  type Fold1 = Merge<Part0, Part1>;");
    expect(types).toContain("  export type Catalog = Merge<Fold1, Part2>;");
    expect(types).toContain("    readonly en: IndexLoader;");
  }, 60_000);

  it("chunk groups shared across locales keep each locale's index and its hints", async () => {
    const root = fixtureCopy();
    // An app's grouping: one namespace of every locale in one chunk, the indexes left alone.
    const output = {
      manualChunks: (id: string) =>
        catalogIndexLocale(id) === undefined && id.includes("/locales/common/")
          ? "locale-static"
          : undefined,
    };
    const client = await buildFixture(root, { mode: "client", entry: "virtual-entry", output });
    const server = await buildServer(root, { entry: "virtual-entry" });
    const { namespaceChunks: chunks } = await exportsOf(server);
    expect(readdirSync(client.outDir).some((file) => file.startsWith("locale-static-"))).toBe(true);
    // Each index imports the shared group, which holds both locales: still its locale's index.
    for (const locale of ["de", "en"]) {
      const [index] = filesOf(chunks, locale, "");
      expect(path.posix.basename(index ?? "")).toBe(
        readdirSync(client.outDir).find((file) => file.startsWith(`typedintl-catalogs-${locale}-`)),
      );
    }
    for (const file of chunks.files) expect(existsSync(path.join(client.outDir, file))).toBe(true);
  }, 60_000);

  it("freezeCatalogs: false leaves loaded catalogs as they are", async () => {
    const root = fixtureCopy();
    const server = await buildFixture(root, {
      mode: "ssr",
      entry: "virtual-entry",
      plugin: { freezeCatalogs: false },
    });
    const entries = await indexOf((await catalogsOf(server.outDir, entryFile(server)))["en"]);
    const common: unknown = await entries[0]?.value();
    expect(Object.isFrozen(field(common, "default"))).toBe(false);
  }, 60_000);

  it("a listed namespace no file holds fails the build, even when no code imports the indexes", async () => {
    const { app } = workspaceCopy({
      catalogs: [{ pattern: SHARED_PATTERN, mount: "shared", namespaces: ["forms"] }],
    });
    await expect(buildFixture(app, { mode: "client", entry: "entry" })).rejects.toThrow(
      /lists the namespace "forms", which none of its files holds \(namespaces carry the mount: "shared\.forms"\?\)/u,
    );
  }, 60_000);

  it("importing the index of a locale the config does not have fails the build", async () => {
    const root = fixtureCopy();
    writeFileSync(
      path.join(root, "src/bad-locale.ts"),
      'export { default } from "virtual:typedintl/catalogs/fr";\n',
    );
    await expect(buildFixture(root, { mode: "client", entry: "bad-locale" })).rejects.toThrow(
      /virtual:typedintl\/catalogs\/fr: "fr" is not one of the config's locales \(en, de\)/u,
    );
  }, 60_000);

  it("loads through the plugin in a real Vitest run", async () => {
    const root = fixtureCopy();
    writeFileSync(
      path.join(root, "vitest.config.ts"),
      [
        'import { defineConfig } from "vitest/config";',
        `import { typedintl } from ${JSON.stringify(path.join(REPO, "packages/cli/src/plugins/vite.ts"))};`,
        'export default defineConfig({ plugins: [typedintl()], test: { include: ["src/**/*.vitest.ts"] } });',
        "",
      ].join("\n"),
    );
    writeFileSync(
      path.join(root, "src/catalogs.vitest.ts"),
      [
        'import { expect, it } from "vitest";',
        'import { defineI18n, lazyMessages } from "@typedintl/core";',
        'import { splitNamespaces } from "@typedintl/core/split";',
        'import catalogs from "virtual:typedintl/catalogs";',
        'it("loads a namespace of a locale", async () => {',
        "  const i18n = defineI18n({",
        '    locales: ["en", "de"],',
        "    messages: lazyMessages<{ pages: { checkout: { title: string } } }>(),",
        "    load: splitNamespaces(catalogs),",
        "  });",
        '  const de = await i18n.preload("de", { namespaces: ["pages.checkout"] });',
        '  expect(de.t("pages.checkout.title")).toBe("Zur Kasse");',
        "});",
        "",
      ].join("\n"),
    );
    const stdout = await node(
      [path.join(REPO, "node_modules/vitest/vitest.mjs"), "run", "--root", root],
      { cwd: root, env: { ...process.env, NO_COLOR: "1", CI: "1" } },
    );
    expect(stdout).toMatch(/Tests\s+1 passed/u);
  }, 60_000);
});

describe("typedintl() catalog indexes (dev server)", () => {
  it("serves the indexes, and a catalog added or removed reloads them and the types", async () => {
    const root = fixtureCopy();
    configure(root, { catalogTypes: "src/typedintl-catalogs.d.ts" });
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [typedintl()],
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
      expect(readFileSync(types, "utf8")).not.toContain("help");

      const added = path.join(root, "src/locales/help/en.ts");
      mkdirSync(path.dirname(added));
      const seen = new Promise((resolve) => {
        server.watcher.once("add", resolve);
      });
      writeFileSync(added, 'export default { title: "Help" };\n');
      await seen;
      expect(await load()).toEqual(["common", "help", "pages.checkout"]);
      await vi.waitFor(() => {
        expect(readFileSync(types, "utf8")).toContain("readonly help:");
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

  it("a declaration with CRLF line endings that matches is not rewritten", async () => {
    const root = fixtureCopy();
    configure(root, { catalogTypes: "src/typedintl-catalogs.d.ts" });
    const start = async (): Promise<void> => {
      const server = await createServer({
        root,
        configFile: false,
        logLevel: "silent",
        appType: "custom",
        server: { middlewareMode: true, hmr: false, ws: false },
        plugins: [typedintl()],
      });
      await server.pluginContainer.buildStart({});
      await server.close();
    };
    const types = path.join(root, "src/typedintl-catalogs.d.ts");
    await start();
    const crlf = readFileSync(types, "utf8").replaceAll("\n", "\r\n");
    writeFileSync(types, crlf);
    await start();
    expect(readFileSync(types, "utf8")).toBe(crlf);
  }, 60_000);
});

/**
 * Node's own ES module loader, fetching modules from a dev server as a browser does: real module
 * namespace objects, which is where freezing a re-exported namespace once threw.
 */
const BROWSER_LOADER = `
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("http:")) return { url: specifier, shortCircuit: true };
  if (context.parentURL?.startsWith("http:")) {
    return { url: new URL(specifier, context.parentURL).href, shortCircuit: true };
  }
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (!url.startsWith("http:")) return next(url, context);
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ": " + response.status + " " + (await response.text()));
  return { format: "module", source: await response.text(), shortCircuit: true };
}
`;

const BROWSER_SCRIPT = `
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(process.env.LOADER));
const SPLIT = Symbol.for("typedintl.split");
const { catalogs } = await import(new URL("src/virtual-entry.ts", process.argv[2]).href);
const index = (await catalogs.en()).default;
const out = [];
for (const entry of index[SPLIT]) {
  const mod = await entry.value();
  const parts = mod.parts;
  out.push({
    namespace: entry.namespace,
    frozen: Object.isFrozen(mod.default),
    parts: parts === undefined ? null : { frozen: Object.isFrozen(parts), label: Object.isFrozen(parts.label) },
  });
}
console.log(JSON.stringify(out));
`;

/** What the browser script reports of a loaded module. */
const module = (namespace: string, parts: unknown = null) => ({ namespace, frozen: true, parts });

describe.skipIf(!existsSync(typedintlDist))("typedintl() catalog indexes (browser path)", () => {
  it("the client environment's modules load as native ES modules, deep-frozen", async () => {
    const { app, workspace } = workspaceCopy();
    const server = await createServer({
      root: app,
      configFile: false,
      logLevel: "silent",
      server: { host: "127.0.0.1", port: 0, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [typedintl()],
    });
    try {
      await server.listen();
      const base = server.resolvedUrls?.local[0];
      if (base === undefined) throw new Error("no server URL");
      const script = path.join(workspace, "browser.mjs");
      writeFileSync(script, BROWSER_SCRIPT);
      const stdout = await node([script, base], {
        env: { ...process.env, LOADER: BROWSER_LOADER },
      });
      expect(JSON.parse(stdout)).toEqual([
        module("common"),
        module("pages.checkout"),
        module("shared.errors"),
        module("shared.forms"),
        module("shared.forms.fields"),
        module("shared.forms", { frozen: false, label: true }),
      ]);
    } finally {
      await server.close();
    }
  }, 60_000);
});
