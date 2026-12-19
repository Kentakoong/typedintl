import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { typedintl } from "../../src/plugins/vite.js";
import { fixtures, loadVite, type ViteName } from "../helpers/namespace-build.js";

// What the namespace runtime costs a page, against 0.3.1's split runtime (`splitNamespaces` with
// `import.meta.glob`): an app of 20 namespaces in 12 locales, 6 lazy routes that share some, and an
// entry that uses two. Measured on 0.3.1 built from its tag, the same app written for that API
// (`lazyMessages`, `i18n.preload`, plain locale objects), built the way `build` builds this one:
//
// - the entry's static closure, the files a first load needs before anything runs: 1 (the entry);
// - the entry's gzip size: 13429 bytes on Vite 8, 13936 on Vite 6, 13729 on Vite 7; on Vite 8 its
//   namespace loader map is 3190 of them.
//
// The plugin must not add root files (each namespace's handle, or a runtime chunk the words split
// off, was one), nor make the loader tables cost more than 0.3.1's map, nor give a words import
// anything to preload but its own chunk: on Vite 8, a words chunk that groups several namespaces
// hands each over as a namespace object, built by a helper of Rolldown's runtime that lives in a
// chunk of its own unless the build copies it into the words chunk, and every import of that chunk
// then preloads the runtime too, from a table of the URLs in the entry (`__vite__mapDeps`, ~760
// bytes). `ENTRY_CEILING` keeps the whole at or under 0.3.1's.

const LOCALES = ["en", "de", "fr", "es", "it", "pt", "nl", "sv", "pl", "cs", "ja", "th"];
const NAMESPACES = 20;
const ROUTES = 6;
const TIMEOUT = 300_000;

/** 0.3.1's numbers (see above). */
const V031 = { rootFiles: 1, tablesGzip: 3190 };
/**
 * The entry's gzip size may reach 0.3.1's on each Vite major, and no more (measured now: 13393 on
 * Vite 8, 13858 on Vite 6, 13626 on Vite 7).
 */
const ENTRY_CEILING: Readonly<Record<ViteName, number>> = {
  vite: 13_429,
  vite6: 13_936,
  vite7: 13_729,
};

const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

const nameOf = (index: number): string => `n${String(index).padStart(2, "0")}`;

/** Writes the app (next to the fixtures, so it resolves the workspace's packages). */
function writeApp(): string {
  const root = mkdtempSync(path.join(fixtures, ".vite-size-"));
  created.push(root);
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write(
    "package.json",
    JSON.stringify({
      name: "@fixture/size",
      private: true,
      type: "module",
      imports: { "#locales/*": "./src/locales/en/*.ts" },
    }),
  );
  write(
    "typedintl.config.ts",
    `import { defineConfig } from "@typedintl/core/config";\nexport default defineConfig({ locales: ${JSON.stringify(LOCALES)}, catalogs: "src/locales/{locale}/{namespace}.ts" });\n`,
  );
  for (let index = 0; index < NAMESPACES; index++) {
    for (const locale of LOCALES) {
      const words = `{ title: "${locale} title ${index}", body: "${locale} body {name} ${index}", nested: { a: "${locale} a ${index}", b: "${locale} b ${index}" } }`;
      write(
        `src/locales/${locale}/${nameOf(index)}.ts`,
        locale === "en"
          ? `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words});\n`
          : `import { defineMessages, type TranslationOf } from "@typedintl/core";\nimport type source from "#locales/${nameOf(index)}";\n\nexport default defineMessages(${words}) satisfies TranslationOf<typeof source>;\n`,
      );
    }
  }
  write(
    "src/i18n.ts",
    `import { defineI18n } from "@typedintl/core";\nimport { namespaces } from "@typedintl/core/namespace";\nimport config from "../typedintl.config";\nexport const i18n = defineI18n({ config, load: namespaces() });\n`,
  );
  const routes: string[] = [];
  for (let route = 0; route < ROUTES; route++) {
    const used = [0, 2 + 3 * route, 3 + 3 * route, 4 + 3 * route, 2 + 3 * ((route + 1) % ROUTES)];
    routes.push(`  r${route}: () => import("./routes/r${route}"),`);
    write(
      `src/routes/r${route}.ts`,
      `${used.map((index) => `import ${nameOf(index)} from "#locales/${nameOf(index)}";`).join("\n")}\nimport { i18n } from "../i18n";\n\nexport async function render(): Promise<string> {\n  const ts = await Promise.all([${used.map((index) => `i18n.intl.loadNamespace(${nameOf(index)})`).join(", ")}]);\n  return ts.map((t) => t("title")).join(" | ");\n}\n`,
    );
  }
  write(
    "src/main.ts",
    `import n00 from "#locales/n00";\nimport n01 from "#locales/n01";\nimport { i18n } from "./i18n";\n\nconst routes = {\n${routes.join("\n")}\n};\n\nexport async function render(locale: string, page: keyof typeof routes): Promise<string> {\n  await i18n.intl.setLocale(locale as never);\n  const [a, b] = await Promise.all([i18n.intl.loadNamespace(n00), i18n.intl.loadNamespace(n01)]);\n  const route = await routes[page]();\n  return [a("title"), b("title"), await route.render()].join(" | ");\n}\n(globalThis as { render?: unknown }).render = render;\n`,
  );
  write(
    "index.html",
    '<!doctype html><html><body><script type="module" src="/src/main.ts"></script></body></html>\n',
  );
  return root;
}

interface Manifest {
  readonly [key: string]: { readonly file: string; readonly imports?: readonly string[] };
}

const isManifest = (value: unknown): value is Manifest =>
  typeof value === "object" && value !== null && "index.html" in value;

interface Measured {
  readonly rootFiles: string[];
  readonly entry: string;
}

const builds = new Map<ViteName, Promise<Measured>>();

/** The app built once per Vite major (see `build`). */
function measure(vite: ViteName): Promise<Measured> {
  let found = builds.get(vite);
  if (found === undefined) builds.set(vite, (found = build(vite)));
  return found;
}

/** A production client build of the app: its entry, and the files the entry imports statically. */
async function build(vite: ViteName): Promise<Measured> {
  const root = writeApp();
  const outDir = path.join(root, ".out-size");
  await (
    await loadVite(vite)
  ).build({
    root,
    configFile: false,
    logLevel: "silent",
    // A production build, as an app's (Vitest sets NODE_ENV=test, which keeps development code).
    mode: "production",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [typedintl()],
    build: { outDir, emptyOutDir: true, manifest: true },
  });
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(outDir, ".vite/manifest.json"), "utf8"),
  );
  if (!isManifest(manifest)) throw new TypeError("no manifest");
  const seen = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    for (const imported of manifest[key]?.imports ?? []) visit(imported);
  };
  visit("index.html");
  const rootFiles = [...seen].map((key) => manifest[key]?.file ?? key);
  const entry = readFileSync(path.join(outDir, manifest["index.html"]?.file ?? ""), "utf8");
  return { rootFiles, entry };
}

const gzip = (code: string): number => gzipSync(code).length;

/**
 * The entry without its namespace definitions (minified `defineNamespace("<id>:nNN", { ... })`, its
 * loaders wrapped or not).
 */
const withoutTables = (entry: string): string =>
  entry.replaceAll(/[\w$]+\((?:`[^`]*:n\d\d`|"[^"]*:n\d\d"),(?:[\w$]+\()?\{[^{}]*\}\)?\)/gu, "0");

describe("the namespace runtime's cost to a page (20 namespaces, 12 locales)", () => {
  it.each(["vite", "vite6", "vite7"] as const)(
    "%s: the first load needs the entry alone, as with 0.3.1",
    async (vite) => {
      const { rootFiles } = await measure(vite);
      expect(rootFiles).toHaveLength(V031.rootFiles);
    },
    TIMEOUT,
  );

  it.each(["vite", "vite6", "vite7"] as const)(
    "%s: a words import preloads nothing but its own chunk",
    async (vite) => {
      const { entry } = await measure(vite);
      expect(entry).not.toContain("__vite__mapDeps");
    },
    TIMEOUT,
  );

  it.each(["vite", "vite6", "vite7"] as const)(
    "%s: the entry stays at or under 0.3.1's",
    async (vite) => {
      const { entry } = await measure(vite);
      expect(gzip(entry)).toBeLessThanOrEqual(ENTRY_CEILING[vite]);
    },
    TIMEOUT,
  );

  it(
    "vite: the loader tables cost no more than 0.3.1's map",
    async () => {
      const { entry } = await measure("vite");
      const tables = gzip(entry) - gzip(withoutTables(entry));
      // All 20 definitions were found and removed.
      expect(/:n\d\d[`"]/u.test(withoutTables(entry))).toBe(false);
      expect(tables).toBeGreaterThan(0);
      expect(tables).toBeLessThanOrEqual(V031.tablesGzip);
    },
    TIMEOUT,
  );
});
