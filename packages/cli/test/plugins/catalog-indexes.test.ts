import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
import { catalogIndexLocale, isCatalogIndexId } from "../../src/plugins/vite.js";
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

describe("catalogIndexLocale", () => {
  it("names the locale of a generated index's id, with or without the null byte", () => {
    expect(catalogIndexLocale("\0virtual:typedintl/catalogs/typedintl-catalogs-zh-Hant")).toBe(
      "zh-Hant",
    );
    expect(catalogIndexLocale("virtual:typedintl/catalogs/typedintl-catalogs-en")).toBe("en");
    for (const id of [
      "\0virtual:typedintl/catalogs",
      "\0virtual:typedintl/catalogs/en",
      "/app/src/locales/en/typedintl-catalogs-en.ts",
    ]) {
      expect(catalogIndexLocale(id)).toBeUndefined();
      expect(isCatalogIndexId(id)).toBe(false);
    }
    expect(isCatalogIndexId("\0virtual:typedintl/catalogs/typedintl-catalogs-th")).toBe(true);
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

/** The helper types every declaration holds, as written. */
const HELPERS = [
  "  /** The catalog a module holds, as the runtime reads it: the export named like its namespace, else the default export. */",
  "  type CatalogOf<TModule, TLeaf extends string> = TLeaf extends keyof TModule",
  "    ? TModule[TLeaf]",
  "    : TModule extends { readonly default: infer TCatalog }",
  "      ? TCatalog",
  "      : TModule;",
  "  /** `TBase` deep-merged with `TNext`, whose keys win (a later module, as the runtime merges it). */",
  "  type Merge<TBase, TNext> = [TBase, TNext] extends [object, object]",
  "    ? {",
  "        readonly [TKey in keyof TBase | keyof TNext]: TKey extends keyof TNext",
  "          ? TKey extends keyof TBase",
  "            ? Merge<TBase[TKey], TNext[TKey]>",
  "            : TNext[TKey]",
  "          : TKey extends keyof TBase",
  "            ? TBase[TKey]",
  "            : never;",
  "      }",
  "    : TNext;",
  "  /** `TBase` with `TNext`'s keys assigned over it (a whole-locale module, merged shallowly). */",
  "  type Assign<TBase, TNext> = {",
  "    readonly [TKey in keyof TBase | keyof TNext]: TKey extends keyof TNext",
  "      ? TNext[TKey]",
  "      : TKey extends keyof TBase",
  "        ? TBase[TKey]",
  "        : never;",
  "  };",
];

/**
 * Lints `paths` with the repository's own strict, type-aware config; throws on a finding. The
 * tools run as Node scripts: `node_modules/.bin` holds `.cmd` shims on Windows.
 */
const lint = (paths: readonly string[]): string =>
  execFileSync(
    process.execPath,
    [
      path.join(REPO, "node_modules/oxlint/bin/oxlint"),
      "-c",
      path.join(REPO, ".oxlintrc.json"),
      ...paths,
    ],
    { cwd: REPO, encoding: "utf8" },
  );

/** Declarations of every shape: overlaps, JSON (short and long paths), long leaves, quoted keys. */
function sampleDeclarations(): string[] {
  const out = "/w/app/src/i18n/generated/catalogs.d.ts";
  return [
    catalogDeclaration(
      [
        catalogModule("", { file: "/w/app/src/locales/en.js" }),
        catalogModule("pages", { file: "/w/app/src/locales/pages/en.ts" }),
        catalogModule("pages.home", { file: "/w/app/src/locales/pages/home/en.ts" }),
        catalogModule("misc-items", { file: "/w/app/src/locales/misc-items/en.json" }),
        catalogModule("deep", {
          file: "/w/app/src/locales/a/very/long/path/that/keeps/going/and/going/on/deep/en.json",
        }),
        catalogModule("shared.forms.a-really-long-namespace-leaf-for-the-width-edge", {
          file: "/w/packages/shared/forms/a-really-long-namespace-leaf-for-the-width-edge/en.ts",
          entry: 1,
        }),
        catalogModule("", { file: "/w/o/en.ts", entry: 2 }),
      ],
      { out, sourceLocale: "en", locales: ["en", "zh-Hant"] },
    ),
    catalogDeclaration([], { out, sourceLocale: "en", locales: [] }),
  ];
}

describe("catalogDeclaration", () => {
  const options = { out: "/w/app/src/catalogs.d.ts", sourceLocale: "en", locales: ["en", "de"] };

  it("one plain nested type when no namespace is inside another, byte for byte", () => {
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
    expect(text).toBe(
      [
        "// @generated by typedintl from the `catalogs` of its config: do not edit.",
        "// `typedintl gen catalog-types` writes it (`--check` in CI); the Vite plugin keeps it current.",
        "// JSON catalogs: the app's tsconfig needs `resolveJsonModule`.",
        "/* eslint-disable */",
        "/* oxlint-disable */",
        "",
        'declare module "virtual:typedintl/catalogs" {',
        '  import type { SplitCatalog } from "@typedintl/core/split";',
        "",
        ...HELPERS,
        "",
        '  type File0 = typeof import("./locales/pages/home/en.js");',
        '  type Module0 = CatalogOf<File0, "home">;',
        '  type File1 = typeof import("./locales/meta/en.json", {',
        '    with: { type: "json" },',
        "  });",
        '  type Module1 = CatalogOf<File1, "meta">;',
        '  type File2 = typeof import("../../shared/locales/forms/en.js");',
        '  type Module2 = CatalogOf<File2, "forms">;',
        "",
        '  /** The catalog of the source locale ("en"), every namespace at its path: `lazyMessages<Catalog>()`. */',
        "  export type Catalog = {",
        "    readonly meta: Module1;",
        "    readonly pages: {",
        "      readonly home: Module0;",
        "    };",
        "    readonly shared: {",
        "      readonly forms: Module2;",
        "    };",
        "  };",
        "",
        "  /** A locale's namespace index, for `splitNamespaces(catalogs)`. */",
        "  type IndexLoader = () => Promise<{ readonly default: SplitCatalog }>;",
        "  /** Each locale's namespace index. */",
        "  const catalogs: {",
        "    readonly en: IndexLoader;",
        "    readonly de: IndexLoader;",
        "  };",
        "  export default catalogs;",
        "}",
        "",
      ].join("\n"),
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
    expect(text).toContain(
      [
        "  type Part0 = Module0;",
        "  type Part1 = {",
        "    readonly pages: Module1;",
        "  };",
        // `misc` cannot meet `pages.home`: same run.
        "  type Part2 = {",
        "    readonly misc: Module3;",
        "    readonly pages: {",
        "      readonly home: Module2;",
        "    };",
        "  };",
        "  type Part3 = Module4;",
        "  type Fold1 = Merge<Part0, Part1>;",
        "  type Fold2 = Merge<Fold1, Part2>;",
      ].join("\n"),
    );
    expect(text).toContain("  export type Catalog = Assign<Fold2, Part3>;");
    expect(text).toContain("allowJs");
  });

  it("is what Prettier-style formatters print (80 and 100 columns), and lint stays quiet", () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-format-")));
    dirs.push(dir);
    const files = sampleDeclarations().map((text, at) => {
      const file = path.join(dir, `sample${at}.d.ts`);
      writeFileSync(file, text);
      return { file, text };
    });
    for (const width of [80, 100]) {
      writeFileSync(path.join(dir, ".oxfmtrc.json"), JSON.stringify({ printWidth: width }));
      execFileSync(
        process.execPath,
        [
          path.join(REPO, "node_modules/oxfmt/bin/oxfmt"),
          "-c",
          path.join(dir, ".oxfmtrc.json"),
          ...files.map(({ file }) => file),
        ],
        { encoding: "utf8" },
      );
      for (const { file, text } of files) expect(readFileSync(file, "utf8")).toBe(text);
    }
    // The repository's own strict, type-aware lint config: nothing to report (exit 0), where the
    // same file without its header has errors.
    // A finding fails `lint` (non-zero exit); the summary, where the linter prints one, counts none.
    expect(lint(files.map(({ file }) => file))).not.toMatch(/\b[1-9]\d* (?:warning|error)s?\b/u);
    const bare = path.join(dir, "bare.d.ts");
    writeFileSync(
      bare,
      (files[0]?.text ?? "").replaceAll(/\/\* (?:es|ox)lint-disable \*\/\n/gu, ""),
    );
    expect(() => lint([bare])).toThrow(/Command failed/u);
  }, 60_000);

  it("an empty catalog", () => {
    const text = catalogDeclaration([], { ...options, locales: [] });
    expect(text).toContain("  export type Catalog = {};");
    expect(text).toContain("  const catalogs: {};");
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
