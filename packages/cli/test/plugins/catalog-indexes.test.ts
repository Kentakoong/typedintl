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
  selectNamespaces,
} from "../../src/plugins/catalog-indexes.js";
import { parseCliConfig } from "../../src/project/config.js";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A workspace with an app (`app/`) and a shared package's catalogs (`shared/locales/`). */
function workspace(files: Readonly<Record<string, string>>): { root: string; app: string } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-indexes-")));
  dirs.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return { root, app: path.join(root, "app") };
}

const SHARED = "../shared/locales/{namespace}/{locale}.ts";
const config = parseCliConfig({
  locales: ["en", "de"],
  catalogs: [
    { pattern: "src/locales/{namespace}/{locale}.ts" },
    { pattern: SHARED, mount: "shared" },
  ],
});

const catalog = (text: string): string =>
  `export default { title: ${JSON.stringify(text)}, greet: "Hi {name}" } as const;\n`;

const FILES = {
  "app/src/locales/auth/en.ts": catalog("Sign in"),
  "app/src/locales/auth/de.ts": catalog("Anmelden"),
  "app/src/locales/pages/home/en.ts": catalog("Home"),
  "app/src/locales/pages/home/fr.ts": catalog("Accueil"),
  "shared/locales/forms/en.ts": catalog("Form"),
  "shared/locales/forms/fields/en.ts": catalog("Field"),
  "shared/locales/errors/en.ts": catalog("Error"),
  "shared/locales/unused/en.ts": catalog("Unused"),
};

const names = (modules: readonly CatalogModule[]): string[] =>
  modules.map((module) => `${module.locale}:${module.namespace}`);

describe("listCatalogModules", () => {
  it("names every catalog file by the config, mounts and outside the root included", async () => {
    const { app } = workspace(FILES);
    const modules = await listCatalogModules({ config, root: app });
    // `fr` is not a configured locale.
    expect(names(modules)).toEqual([
      "en:shared.errors",
      "en:shared.forms",
      "en:shared.forms.fields",
      "en:shared.unused",
      "de:auth",
      "en:auth",
      "en:pages.home",
    ]);
    expect(modules[0]).toEqual({
      file: path.join(app, "../shared/locales/errors/en.ts"),
      rel: "../shared/locales/errors/en.ts",
      locale: "en",
      namespace: "shared.errors",
      pattern: SHARED,
    });
    expect(modules.at(-1)?.pattern).toBe("src/locales/{namespace}/{locale}.ts");
  });

  it("a per-locale glob map: names from the folders, and unnamed files are reported", async () => {
    const { app } = workspace({
      "app/locales/en/common.json": "{}",
      "app/locales/en/nested/deep.json": "{}",
      "app/other/de-messages.json": "{}",
    });
    const warnings: string[] = [];
    const modules = await listCatalogModules(
      {
        config: parseCliConfig({
          locales: ["en", "de"],
          catalogs: { en: "locales/en/**/*.json", de: "other/*-messages.json" },
        }),
        root: app,
      },
      (message) => {
        warnings.push(message);
      },
    );
    expect(names(modules)).toEqual(["en:common", "en:nested.deep"]);
    expect(modules.every((module) => module.pattern === undefined)).toBe(true);
    expect(warnings).toEqual([
      "[typedintl] other/de-messages.json is left out of virtual:typedintl/catalogs: its path does not tell its namespace.",
    ]);
  });
});

/** A catalog module for the pure functions (no file behind it). */
const catalogModule = (
  namespace: string,
  overrides: Partial<CatalogModule> = {},
): CatalogModule => ({
  file: `/x/${namespace}.ts`,
  rel: `${namespace}.ts`,
  locale: "en",
  namespace,
  pattern: SHARED,
  ...overrides,
});

const typeOf = (specifier: string, leaf: string): string =>
  `CatalogOf<typeof import("${specifier}"), "${leaf}">`;

describe("selectNamespaces", () => {
  const all = [
    catalogModule(""),
    catalogModule("shared"),
    catalogModule("shared.forms"),
    catalogModule("shared.forms.fields"),
    catalogModule("shared.formsy"),
    catalogModule("shared.errors"),
    catalogModule("auth", { pattern: "src/locales/{namespace}/{locale}.ts" }),
    catalogModule("glob", { pattern: undefined }),
  ];

  it("keeps the listed namespaces' own, parent and child modules, and other patterns' all", () => {
    const { modules, warnings } = selectNamespaces(all, { [SHARED]: ["shared.forms"] }, config);
    expect(modules.map((module) => module.namespace)).toEqual([
      "",
      "shared",
      "shared.forms",
      "shared.forms.fields",
      "auth",
      "glob",
    ]);
    expect(warnings).toEqual([]);
  });

  it("keeps everything without a selection, and reports listed names no module holds", () => {
    expect(selectNamespaces(all, undefined, config).modules).toEqual(all);
    expect(selectNamespaces(all, { [SHARED]: ["shared.nope"] }, config).warnings).toEqual([
      `[typedintl] catalogs.namespaces: no catalog of ${JSON.stringify(SHARED)} holds the namespace "shared.nope".`,
    ]);
  });

  it("refuses a pattern the config does not have", () => {
    expect(() => selectNamespaces(all, { "x/{namespace}/{locale}.ts": [] }, config)).toThrow(
      /not a pattern of the config's `catalogs` \("src\/locales/u,
    );
    expect(() =>
      selectNamespaces(all, { x: [] }, parseCliConfig({ catalogs: ["locales/**/*.json"] })),
    ).toThrow(/\(they are not patterns\)/u);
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
      { file: "/app/a/en.ts", rel: "a/en.ts", locale: "en", namespace: "a", pattern: undefined },
      { file: "/app/a/de.ts", rel: "a/de.ts", locale: "de", namespace: "a", pattern: undefined },
      { file: String.raw`C:\app\b "q"\en.ts`, rel: "", locale: "en", namespace: "", pattern: "" },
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
    expect(indexLocales(config, modules)).toEqual(["en", "de"]);
    expect(indexLocales(parseCliConfig({}), modules)).toEqual(["en", "th"]);
  });
});

describe("catalogDeclaration", () => {
  it("nests the source locale's modules at their namespaces, relative to the file", () => {
    const text = catalogDeclaration(
      [
        catalogModule("", { file: "/w/app/src/locales/en.json", pattern: undefined }),
        catalogModule("pages.home", {
          file: "/w/app/src/locales/pages/home/en.tsx",
          pattern: undefined,
        }),
        catalogModule("pages", { file: "/w/app/src/locales/pages/en.mts", pattern: undefined }),
        catalogModule("pages", {
          file: "/w/app/src/locales/pages/de.ts",
          pattern: undefined,
          locale: "de",
        }),
        catalogModule("shared.forms", {
          file: "/w/shared/locales/forms/en.ts",
          pattern: undefined,
        }),
      ],
      { out: "/w/app/src/catalogs.d.ts", sourceLocale: "en", locales: ["en", "de"] },
    );
    expect(text).toContain(
      [
        `  export type Catalog = ${typeOf("./locales/en.json", "")} & {`,
        `    readonly "pages": ${typeOf("./locales/pages/en.mjs", "pages")} & {`,
        `      readonly "home": ${typeOf("./locales/pages/home/en.js", "home")};`,
        "    };",
        '    readonly "shared": {',
        `      readonly "forms": ${typeOf("../../shared/locales/forms/en.js", "forms")};`,
        "    };",
        "  };",
      ].join("\n"),
    );
    expect(text).not.toContain("de.js");
    expect(text).toContain(
      '    readonly "de": () => Promise<{ readonly default: SplitCatalog }>;\n  };',
    );
    expect(catalogDeclaration([], { out: "/x.d.ts", sourceLocale: "en", locales: [] })).toContain(
      "export type Catalog = {};",
    );
  });

  it("type-checks: keys and `as const` text per namespace, mounts, loaders by locale", async () => {
    const { app } = workspace({
      ...FILES,
      "shared/locales/forms/en.ts": `export const forms = { title: "Form", greet: "Hi {name}" } as const;\nexport default { wrong: true };\n`,
      "app/src/use.ts": [
        'import catalogs, { type Catalog } from "virtual:typedintl/catalogs";',
        'import { lazyMessages } from "@typedintl/core";',
        "export const messages = lazyMessages<Catalog>();",
        'export const greet: Catalog["auth"]["greet"] = "Hi {name}";',
        "// The export named like the namespace wins over the default export, as at runtime.",
        'export const form: Catalog["shared"]["forms"]["title"] = "Form";',
        'export const field: Catalog["shared"]["forms"]["fields"]["title"] = "Field";',
        'export const home: Catalog["pages"]["home"]["title"] = "Home";',
        "export const loaders = [catalogs.en, catalogs.de];",
        "// @ts-expect-error -- `as const` text",
        'export const other: Catalog["auth"]["title"] = "Log in";',
        "// @ts-expect-error -- not a configured locale",
        "export const fr = catalogs.fr;",
        "// @ts-expect-error -- the default export is not the catalog",
        'export const wrong: Catalog["shared"]["forms"]["wrong"] = true;',
        "",
      ].join("\n"),
    });
    const out = path.join(app, "src/typedintl-catalogs.d.ts");
    writeFileSync(out, await generateCatalogTypes({ config, root: app }, out));
    const src = (file: string): string[] => [path.join(REPO, "packages", file)];
    writeFileSync(
      path.join(app, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: "ESNext",
          moduleResolution: "bundler",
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
          path.join(REPO, "packages/typedintl/src/env.d.ts"),
          path.join(REPO, "packages/typedintl/src/providers/env.d.ts"),
        ],
      }),
    );
    const tsc = path.join(REPO, "node_modules/typescript/bin/tsc");
    let output = "";
    try {
      execFileSync(process.execPath, [tsc, "-p", path.join(app, "tsconfig.json")], {
        encoding: "utf8",
      });
    } catch (error) {
      output = error instanceof Error && "stdout" in error ? String(error.stdout) : String(error);
    }
    expect(output).toBe("");
  }, 60_000);
});
