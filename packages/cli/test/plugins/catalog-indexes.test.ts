import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  type CatalogModule,
  catalogDeclaration,
  catalogsModuleCode,
  generateCatalogTypes,
  indexLocales,
  listCatalogModules,
  localeIndexCode,
  typeSpecifier,
} from "../../src/plugins/catalog-indexes.js";
import { parseCliConfig } from "../../src/project/config.js";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A workspace with an app (`app/`) and other packages' catalogs beside it. */
function workspace(files: Readonly<Record<string, string>>): { root: string; app: string } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-indexes-")));
  dirs.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return { root, app: path.join(root, "app") };
}

const APP = "src/locales/{namespace}/{locale}.ts";
const SHARED = "../shared/locales/{namespace}/{locale}.ts";
const OVERRIDES = "../overrides/locales/{namespace}/{locale}.ts";

const configWith = (namespaces?: readonly string[]) =>
  parseCliConfig({
    locales: ["en", "de"],
    catalogs: [
      { pattern: APP },
      { pattern: SHARED, mount: "shared", ...(namespaces === undefined ? {} : { namespaces }) },
      { pattern: OVERRIDES },
    ],
  });

const catalog = (fields: Readonly<Record<string, unknown>>): string =>
  `export default ${JSON.stringify(fields)} as const;\n`;

const FILES = {
  "app/src/locales/auth/en.ts": catalog({ title: "Sign in", greet: "Hi {name}" }),
  "app/src/locales/auth/de.ts": catalog({ title: "Anmelden" }),
  "app/src/locales/pages/home/en.ts": catalog({ title: "Home" }),
  "app/src/locales/pages/home/fr.ts": catalog({ title: "Accueil" }),
  "shared/locales/forms/en.ts": catalog({ title: "Form", fields: { title: "Parent" } }),
  "shared/locales/forms/fields/en.ts": catalog({ title: "Field" }),
  "shared/locales/errors/en.ts": catalog({ title: "Error" }),
  "shared/locales/unused/en.ts": catalog({ title: "Unused" }),
  "overrides/locales/auth/en.ts": catalog({ title: "Log in" }),
};

const names = (modules: readonly CatalogModule[]): string[] =>
  modules.map((module) => `${module.entry}:${module.locale}:${module.namespace}`);

/** A catalog module for the pure functions (no file behind it). */
const catalogModule = (
  namespace: string,
  overrides: Partial<CatalogModule> = {},
): CatalogModule => ({
  file: `/x/${namespace}.ts`,
  rel: `${namespace}.ts`,
  locale: "en",
  namespace,
  entry: 0,
  ...overrides,
});

const typeOf = (specifier: string, leaf: string, attributes = ""): string =>
  `CatalogOf<typeof import("${specifier}"${attributes}), "${leaf}">`;

describe("listCatalogModules", () => {
  it("names every file, mounts and outside the root included, in merge order", async () => {
    const { app } = workspace(FILES);
    const modules = await listCatalogModules({ config: configWith(), root: app });
    // Config order, then a namespace before its children; `fr` is not a configured locale.
    expect(names(modules)).toEqual([
      "0:de:auth",
      "0:en:auth",
      "0:en:pages.home",
      "1:en:shared.errors",
      "1:en:shared.forms",
      "1:en:shared.forms.fields",
      "1:en:shared.unused",
      "2:en:auth",
    ]);
    expect(modules[3]).toEqual({
      file: path.join(app, "../shared/locales/errors/en.ts"),
      rel: "../shared/locales/errors/en.ts",
      locale: "en",
      namespace: "shared.errors",
      entry: 1,
    });
  });

  it("an entry's namespaces keep the files holding their keys: their own, parents', children's", async () => {
    const { app } = workspace(FILES);
    const modules = await listCatalogModules({ config: configWith(["shared.forms"]), root: app });
    expect(names(modules).filter((name) => name.startsWith("1:"))).toEqual([
      "1:en:shared.forms",
      "1:en:shared.forms.fields",
    ]);
    // Other entries keep every file.
    expect(names(modules)).toContain("0:en:pages.home");
  });

  it("a listed namespace no file holds is an error, with the mount hint", async () => {
    const { app } = workspace(FILES);
    await expect(
      listCatalogModules({ config: configWith(["shared.nope", "forms"]), root: app }),
    ).rejects.toThrow(
      [
        `[typedintl] catalogs entry ${JSON.stringify(SHARED)} lists the namespace "shared.nope", which none of its files holds.`,
        `[typedintl] catalogs entry ${JSON.stringify(SHARED)} lists the namespace "forms", which none of its files holds (namespaces carry the mount: "shared.forms"?).`,
      ].join("\n"),
    );
  });

  it("a file whose path does not tell its namespace, or with #, is an error", async () => {
    const { app } = workspace({
      "app/locales/en/common.json": "{}",
      "app/locales/en/nested/deep.json": "{}",
      "app/other/de-messages.json": "{}",
    });
    const config = parseCliConfig({
      locales: ["en", "de"],
      catalogs: { en: "locales/en/**/*.json", de: "other/*-messages.json" },
    });
    await expect(listCatalogModules({ config, root: app })).rejects.toThrow(
      "[typedintl] other/de-messages.json: its path does not tell its namespace (glob other/*-messages.json).",
    );
    const hash = workspace({ "app/src/locales/c#/en.ts": catalog({}) });
    await expect(
      listCatalogModules({
        config: parseCliConfig({ locales: ["en"], catalogs: APP }),
        root: hash.app,
      }),
    ).rejects.toThrow(/src\/locales\/c#\/en\.ts: a catalog path with "\?" or "#"/u);
  });

  // Windows file names cannot hold "?", so only other systems can meet such a path.
  it.skipIf(process.platform === "win32")("a file with ? in its path is an error", async () => {
    const query = workspace({ "app/src/locales/what?/en.ts": catalog({}) });
    await expect(
      listCatalogModules({
        config: parseCliConfig({ locales: ["en"], catalogs: APP }),
        root: query.app,
      }),
    ).rejects.toThrow(/src\/locales\/what\?\/en\.ts: a catalog path with "\?" or "#"/u);
  });
});

describe("generated modules", () => {
  it("the loader map imports each locale's index module", () => {
    expect(catalogsModuleCode(["en", "zh-Hant"])).toBe(
      [
        "export default {",
        '  "en": () => import("virtual:typedintl/catalogs/en"),',
        '  "zh-Hant": () => import("virtual:typedintl/catalogs/zh-Hant"),',
        "};",
        "",
      ].join("\n"),
    );
  });

  it("a locale's index: one dynamic import per module of the locale, in order, frozen or not", () => {
    const modules: CatalogModule[] = [
      catalogModule("a", { file: "/app/a/en.ts" }),
      catalogModule("a", { file: "/app/a/de.ts", locale: "de" }),
      catalogModule("", { file: String.raw`C:\app\b "q"\en.ts` }),
    ];
    expect(localeIndexCode("en", modules, true)).toBe(
      [
        'import { splitCatalogByNamespace } from "@typedintl/core/split";',
        'export default splitCatalogByNamespace("en", [',
        '  ["a", () => import("/app/a/en.ts")],',
        String.raw`  ["", () => import("C:/app/b \"q\"/en.ts")],`,
        "], { freeze: true });",
        "",
      ].join("\n"),
    );
    expect(localeIndexCode("fr", modules, false)).toBe(
      [
        'import { splitCatalogByNamespace } from "@typedintl/core/split";',
        'export default splitCatalogByNamespace("fr", [',
        "]);",
        "",
      ].join("\n"),
    );
  });

  it("the locales are the config's, else the files'", () => {
    const modules = ["th", "en", "th"].map((locale) => catalogModule("x", { locale }));
    expect(indexLocales(configWith(), modules)).toEqual(["en", "de"]);
    expect(indexLocales(parseCliConfig({}), modules)).toEqual(["en", "th"]);
  });
});

describe("typeSpecifier", () => {
  it("is relative with the extension TypeScript resolves, and refuses another drive", () => {
    expect(typeSpecifier("/w/app/src", "/w/shared/x/en.mts")).toBe("../../shared/x/en.mjs");
    expect(typeSpecifier(String.raw`C:\w\app`, String.raw`C:\w\app\l\en.tsx`, path.win32)).toBe(
      "./l/en.js",
    );
    expect(() => typeSpecifier(String.raw`C:\w\app`, String.raw`D:\l\en.ts`, path.win32)).toThrow(
      /D:\\l\\en\.ts is on another drive than the catalog declaration/u,
    );
  });
});

describe("catalogDeclaration", () => {
  const options = { out: "/w/app/src/catalogs.d.ts", sourceLocale: "en", locales: ["en", "de"] };

  it("one plain nested type when no namespace is inside another", () => {
    const text = catalogDeclaration(
      [
        catalogModule("pages.home", { file: "/w/app/src/locales/pages/home/en.tsx" }),
        catalogModule("pages.about", {
          file: "/w/app/src/locales/pages/about/de.ts",
          locale: "de",
        }),
        catalogModule("meta", { file: "/w/app/src/locales/meta/en.json" }),
        catalogModule("shared.forms", { file: "/w/shared/locales/forms/en.ts", entry: 1 }),
      ],
      options,
    );
    expect(text).toContain(
      [
        "  export type Catalog = {",
        `    readonly "meta": ${typeOf("./locales/meta/en.json", "meta", ', { with: { type: "json" } }')};`,
        '    readonly "pages": {',
        `      readonly "home": ${typeOf("./locales/pages/home/en.js", "home")};`,
        "    };",
        '    readonly "shared": {',
        `      readonly "forms": ${typeOf("../../shared/locales/forms/en.js", "forms")};`,
        "    };",
        "  };",
      ].join("\n"),
    );
    expect(text).not.toContain("Part0");
    expect(text).toContain(
      "// JSON catalogs: the app's tsconfig needs `resolveJsonModule`, and a `module` that takes",
    );
    expect(text).not.toContain("allowJs");
    expect(text).toContain(
      '    readonly "de": () => Promise<{ readonly default: SplitCatalog }>;\n  };',
    );
  });

  it("overlapping modules fold in merge order: Merge for namespaces, Assign for a whole locale", () => {
    const text = catalogDeclaration(
      [
        catalogModule("", { file: "/w/app/src/locales/en.js" }),
        catalogModule("pages", { file: "/w/app/src/locales/pages/en.ts" }),
        catalogModule("pages.home", { file: "/w/app/src/locales/pages/home/en.ts" }),
        catalogModule("misc", { file: "/w/app/src/locales/misc/en.ts" }),
        catalogModule("", { file: "/w/o/en.ts", entry: 1 }),
      ],
      options,
    );
    expect(text).toContain(`  type Part0 = ${typeOf("./locales/en.js", "")};`);
    expect(text).toContain(
      `  type Part1 = {\n    readonly "pages": ${typeOf("./locales/pages/en.js", "pages")};\n  };`,
    );
    // `misc` cannot meet `pages.home`: same run.
    expect(text).toContain(
      [
        "  type Part2 = {",
        `    readonly "misc": ${typeOf("./locales/misc/en.js", "misc")};`,
        '    readonly "pages": {',
        `      readonly "home": ${typeOf("./locales/pages/home/en.js", "home")};`,
      ].join("\n"),
    );
    expect(text).toContain(
      "  export type Catalog = Assign<Merge<Merge<Part0, Part1>, Part2>, Part3>;",
    );
    expect(text).toContain("allowJs");
  });

  it("an empty catalog", () => {
    expect(catalogDeclaration([], { ...options, locales: [] })).toContain(
      "export type Catalog = {};",
    );
  });

  it("type-checks: selected namespaces only, later modules win, mounts, JSON, locales", async () => {
    const { app } = workspace({
      ...FILES,
      "shared/locales/forms/en.ts": `export const forms = { title: "Form", fields: { title: "Parent", hint: "Hint" } } as const;\nexport default { wrong: true };\n`,
      "app/src/locales/meta/en.json": '{ "title": "Meta" }',
      "app/src/use.ts": [
        'import catalogs, { type Catalog } from "virtual:typedintl/catalogs";',
        'import { lazyMessages } from "@typedintl/core";',
        "export const messages = lazyMessages<Catalog>();",
        "// The override entry comes later in the config: its title wins, the rest merges.",
        'export const title: Catalog["auth"]["title"] = "Log in";',
        'export const greet: Catalog["auth"]["greet"] = "Hi {name}";',
        "// The child module wins over its parent's subtree, which still adds its other keys.",
        'export const field: Catalog["shared"]["forms"]["fields"]["title"] = "Field";',
        'export const hint: Catalog["shared"]["forms"]["fields"]["hint"] = "Hint";',
        "// The export named like the namespace wins over the default export, as at runtime.",
        'export const form: Catalog["shared"]["forms"]["title"] = "Form";',
        'export const meta: Catalog["meta"]["title"] = "anything";',
        "export const loaders = [catalogs.en, catalogs.de];",
        "// @ts-expect-error -- `as const` text",
        'export const other: Catalog["auth"]["title"] = "Sign in";',
        "// @ts-expect-error -- not selected by the shared entry's namespaces",
        'export type Unused = Catalog["shared"]["unused"];',
        "// @ts-expect-error -- not a configured locale",
        "export const fr = catalogs.fr;",
        "// @ts-expect-error -- the default export is not the catalog",
        'export const wrong: Catalog["shared"]["forms"]["wrong"] = true;',
        "",
      ].join("\n"),
    });
    const config = parseCliConfig({
      locales: ["en", "de"],
      catalogs: [
        { pattern: "src/locales/{namespace}/{locale}.{ts,json}" },
        { pattern: SHARED, mount: "shared", namespaces: ["shared.forms"] },
        { pattern: OVERRIDES },
      ],
    });
    const out = path.join(app, "src/typedintl-catalogs.d.ts");
    writeFileSync(out, await generateCatalogTypes({ config, root: app }, out));
    const src = (file: string): string[] => [path.join(REPO, "packages", file)];
    const tsc = path.join(REPO, "node_modules/typescript/bin/tsc");
    const check = (module: string, moduleResolution: string): string => {
      writeFileSync(
        path.join(app, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noEmit: true,
            module,
            moduleResolution,
            resolveJsonModule: true,
            target: "ES2022",
            lib: ["ES2024", "DOM"],
            types: ["node"],
            typeRoots: [path.join(REPO, "node_modules/@types")],
            skipLibCheck: true,
            paths: {
              "@typedintl/core/*": src("typedintl/src/*/index.ts"),
              "@typedintl/core": src("typedintl/src/core/index.ts"),
              "@typedintl/shared": src("shared/src/index.ts"),
            },
          },
          include: [
            "src",
            "../shared",
            "../overrides",
            path.join(REPO, "packages/typedintl/src/env.d.ts"),
            path.join(REPO, "packages/typedintl/src/providers/env.d.ts"),
          ],
        }),
      );
      try {
        execFileSync(process.execPath, [tsc, "-p", path.join(app, "tsconfig.json")], {
          encoding: "utf8",
        });
        return "";
      } catch (error) {
        return error instanceof Error && "stdout" in error ? String(error.stdout) : String(error);
      }
    };
    expect(check("ESNext", "bundler")).toBe("");
    // The JSON import attribute is what `nodenext` asks for (the declaration has no errors there).
    writeFileSync(path.join(app, "package.json"), '{ "type": "module" }');
    const nodenext = check("NodeNext", "NodeNext")
      .split("\n")
      .filter((line) => line.includes("typedintl-catalogs.d.ts"));
    expect(nodenext).toEqual([]);
  }, 60_000);
});
