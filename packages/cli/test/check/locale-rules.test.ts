/**
 * The rules that keep a namespace project in the shared form: `locale-imports-entry` (the
 * package.json entries), `language-file-import` (code imports a namespace by its name) and
 * `language-file-form` (each language file has its role's form, and handles are detected).
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { checkWorkspace } from "../../src/check/workspace.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { CheckRuleId, Diagnostic } from "../../src/types.js";

const CONFIG: CliConfigInput = {
  defaultLocale: "en",
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: "src/locales/{namespace}/{locale}.ts",
  include: ["src/**/*.{ts,tsx}"],
  workers: false,
  rules: { "unused-key": "off" },
};

const IMPORTS = { "#locales/*": "./src/locales/*/en.ts" };

const main = (words: string): string =>
  `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words});\n`;

const other = (specifier: string, words: string): string =>
  [
    'import type { TranslationOf } from "@typedintl/core";',
    `import type ns from "${specifier}";`,
    "",
    `export default ${words} satisfies TranslationOf<typeof ns>;`,
    "",
  ].join("\n");

/** A namespace-first app in the shared form: `checkout` and `pages.home`, en (main) and th. */
const app = (extra: Record<string, string> = {}): Record<string, string> => ({
  "package.json": JSON.stringify({ name: "@acme/app", imports: IMPORTS }, undefined, 2),
  "src/locales/checkout/en.ts": main(`{ title: "Checkout" }`),
  "src/locales/checkout/th.ts": other("#locales/checkout", `{ title: "ชำระเงิน" }`),
  "src/locales/pages/home/en.ts": main(`{ hero: "Welcome" }`),
  "src/locales/pages/home/th.ts": other("#locales/pages/home", `{ hero: "ยินดีต้อนรับ" }`),
  "src/App.tsx": [
    'import checkout from "#locales/checkout";',
    'import home from "#locales/pages/home";',
    'export const a = useTranslations(checkout)("title");',
    'export const b = useTranslations(home)("hero");',
    "",
  ].join("\n"),
  ...extra,
});

const NEW_RULES: ReadonlySet<string> = new Set<CheckRuleId>([
  "locale-imports-entry",
  "language-file-import",
  "language-file-form",
]);

const findings = async (
  files: Record<string, string>,
  config: CliConfigInput = CONFIG,
): Promise<Diagnostic[]> => {
  const result = await checkProject(createMemorySourceProvider(files), config);
  return result.diagnostics.filter((d) => NEW_RULES.has(d.rule));
};

const at = (d: Diagnostic): string => `${d.rule}:${d.file ?? ""}:${d.line ?? ""}:${d.column ?? ""}`;

describe("a project in the shared form", () => {
  it("has no findings", async () => {
    const result = await checkProject(createMemorySourceProvider(app()), CONFIG);
    expect(result.diagnostics).toEqual([]);
  });
});

describe("locale-imports-entry", () => {
  it("reports a package.json without the #locales/* entry, with the line to add", async () => {
    const [finding, ...rest] = await findings(
      app({ "package.json": JSON.stringify({ name: "@acme/app" }) }),
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      rule: "locale-imports-entry",
      severity: "error",
      file: "package.json",
      line: 1,
      message:
        'package.json has no "imports" entry "#locales/*": "./src/locales/*/en.ts". package.json needs "imports": { "#locales/*": "./src/locales/*/en.ts" }, so code imports a namespace as "#locales/<namespace>".',
    });
  });

  it("reports an entry that points at another locale's files, at the entry", async () => {
    const [finding] = await findings(
      app({
        "package.json": JSON.stringify(
          { name: "@acme/app", imports: { "#locales/*": "./src/locales/*/th.ts" } },
          undefined,
          2,
        ),
      }),
    );
    expect(finding && at(finding)).toBe("locale-imports-entry:package.json:4:5");
    expect(finding?.message).toBe(
      '"#locales/*" points at the th files ("./src/locales/*/th.ts"), not the default locale en\'s ("./src/locales/*/en.ts"). package.json needs "imports": { "#locales/*": "./src/locales/*/en.ts" }, so code imports a namespace as "#locales/<namespace>".',
    );
  });

  it("reports an entry that does not follow the catalogs pattern", async () => {
    const [finding] = await findings(
      app({
        "package.json": JSON.stringify({
          name: "@acme/app",
          imports: { "#locales/*": { default: "./locales/*.ts" } },
        }),
      }),
    );
    expect(finding?.message).toContain(
      '"#locales/*" maps to "./locales/*.ts", not the catalogs pattern\'s "./src/locales/*/en.ts"',
    );
  });

  it("reports a project with namespace modules and no package.json", async () => {
    const files = app();
    delete files["package.json"];
    const result = await findings(files);
    expect(result.map((d) => at(d))).toContain("locale-imports-entry:package.json:1:1");
    expect(result.find((d) => d.rule === "locale-imports-entry")?.message).toContain(
      'no package.json: add one with "imports": { "#locales/*": "./src/locales/*/en.ts" }',
    );
  });

  it("reports a catalogs pattern no entry can follow", async () => {
    const result = await findings(app(), {
      ...CONFIG,
      catalogs: [
        { pattern: "src/locales/{namespace}/{locale}.ts" },
        { pattern: "src/legacy/{locale}.ts" },
      ],
    });
    expect(result.map((d) => d.message)).toContain(
      'The project has namespace modules, which code imports through package.json "imports" ("#locales/<namespace>"), but namespaces are imported through package imports, which needs one catalogs pattern with {locale} and {namespace} (as "src/locales/{locale}/{namespace}.ts").',
    );
  });

  it("leaves projects without namespace modules alone", async () => {
    const result = await findings(
      {
        "locales/en.json": JSON.stringify({ title: "Title" }),
        "locales/th.json": JSON.stringify({ title: "หัวข้อ" }),
        "src/App.tsx": 'export const a = t("title");\n',
      },
      { ...CONFIG, catalogs: "locales/{locale}.json" },
    );
    expect(result).toEqual([]);
  });
});

/** A workspace: `apps/web` imports `packages/ui`'s `button` namespace. */
function workspace(uiManifest: Record<string, unknown>): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "root", private: true }),
    "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
    "packages/ui/package.json": JSON.stringify({ name: "@acme/ui", ...uiManifest }, undefined, 2),
    "packages/ui/typedintl.config.json": JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th"],
      catalogs: "locales/{namespace}/{locale}.ts",
      include: ["src/**/*.tsx"],
    }),
    "packages/ui/locales/button/en.ts": main(`{ ok: "OK" }`),
    "packages/ui/locales/button/th.ts": other("#locales/button", `{ ok: "ตกลง" }`),
    "packages/ui/src/Button.tsx": [
      'import button from "#locales/button";',
      'export const ok = useTranslations(button)("ok");',
      "",
    ].join("\n"),
    "apps/web/package.json": JSON.stringify({ name: "web" }),
    // The app has no catalogs of its own: it shows the package's words only.
    "apps/web/typedintl.config.json": JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th"],
      catalogs: "locales/{namespace}/{locale}.ts",
      include: ["src/**/*.tsx"],
      rules: { "invalid-catalog": "off" },
    }),
    "apps/web/src/App.tsx": [
      'import button from "@acme/ui/locales/button";',
      'export const ok = useTranslations(button)("ok");',
      "",
    ].join("\n"),
  };
}

const UI_IMPORTS = { "#locales/*": "./locales/*/en.ts" };

describe("locale-imports-entry for a package whose namespaces others import", () => {
  it("passes with exports ./locales/* at the #locales/* target", async () => {
    const result = await checkWorkspace(
      createMemorySourceProvider(
        workspace({ imports: UI_IMPORTS, exports: { "./locales/*": "./locales/*/en.ts" } }),
      ),
    );
    expect(result.diagnostics).toEqual([]);
  });

  it("reports a package without the export once, and still checks the namespace", async () => {
    const files = workspace({ imports: UI_IMPORTS });
    files["apps/web/src/Other.tsx"] = [
      'import button from "@acme/ui/locales/button";',
      'export const nope = useTranslations(button)("nope");',
      "",
    ].join("\n");
    const result = await checkWorkspace(createMemorySourceProvider(files));
    expect(result.diagnostics.map((d) => at(d))).toEqual([
      "locale-imports-entry:packages/ui/package.json:1:1",
      "undefined-key:apps/web/src/Other.tsx:2:45",
    ]);
    expect(result.diagnostics[0]?.message).toBe(
      '@acme/ui has no "exports" entry "./locales/*", which other packages import its namespaces through ("@acme/ui/locales/button" in src/App.tsx). Its package.json needs "exports": { "./locales/*": "./locales/*/en.ts" }.',
    );
  });

  it("reports an export at another target", async () => {
    const result = await checkWorkspace(
      createMemorySourceProvider(
        workspace({
          imports: UI_IMPORTS,
          exports: { "./locales/*": { types: "./types/*.d.ts", default: "./locales/*/th.ts" } },
        }),
      ),
    );
    const entry = result.diagnostics.filter((d) => d.rule === "locale-imports-entry");
    expect(entry.map((d) => at(d))).toEqual(["locale-imports-entry:packages/ui/package.json:7:5"]);
    expect(entry[0]?.message).toBe(
      '"./locales/*" in the "exports" of @acme/ui maps to "./locales/*/th.ts", not its "#locales/*" target "./locales/*/en.ts". Its package.json needs "exports": { "./locales/*": "./locales/*/en.ts" }.',
    );
  });
});

describe("language-file-import", () => {
  it("reports a language file imported by its path, any locale, naming the specifier", async () => {
    const result = await findings(
      app({
        "src/Paths.tsx": [
          'import a from "./locales/checkout/en";',
          'import b from "@/locales/checkout/th";',
          'import c from "../src/locales/pages/home/en.ts";',
          'import d from "#locales/checkout";',
          "export const all = [a, b, c, d];",
          'export const lazy = () => import("./locales/checkout/th");',
          'export { default as checkout } from "./locales/checkout/en";',
          "",
        ].join("\n"),
      }),
    );
    expect(result.map((d) => at(d))).toEqual([
      "language-file-import:src/Paths.tsx:1:15",
      "language-file-import:src/Paths.tsx:2:15",
      "language-file-import:src/Paths.tsx:3:15",
      "language-file-import:src/Paths.tsx:6:34",
      "language-file-import:src/Paths.tsx:7:37",
    ]);
    expect(result.map((d) => d.message)).toEqual([
      '"./locales/checkout/en" imports the main language\'s file (en) of namespace "checkout" by its path: import "#locales/checkout" instead, a name that holds no language (the active language\'s words are loaded for it).',
      '"@/locales/checkout/th" imports the "th" file of namespace "checkout" by its path: import "#locales/checkout" instead, a name that holds no language (the active language\'s words are loaded for it).',
      '"../src/locales/pages/home/en.ts" imports the main language\'s file (en) of namespace "pages.home" by its path: import "#locales/pages/home" instead, a name that holds no language (the active language\'s words are loaded for it).',
      '"./locales/checkout/th" imports the "th" file of namespace "checkout" by its path: import "#locales/checkout" instead, a name that holds no language (the active language\'s words are loaded for it).',
      '"./locales/checkout/en" imports the main language\'s file (en) of namespace "checkout" by its path: import "#locales/checkout" instead, a name that holds no language (the active language\'s words are loaded for it).',
    ]);
  });

  it("accepts the package's own exported name for its namespace", async () => {
    const result = await findings(
      app({
        "package.json": JSON.stringify({
          name: "@acme/app",
          imports: IMPORTS,
          exports: { "./locales/*": "./src/locales/*/en.ts" },
        }),
        "src/Self.tsx":
          'import checkout from "@acme/app/locales/checkout";\nexport const a = useTranslations(checkout)("title");\n',
      }),
    );
    expect(result).toEqual([]);
  });

  it("reports another package's language file imported by its path", async () => {
    const files = workspace({
      imports: UI_IMPORTS,
      exports: { "./locales/*": "./locales/*/en.ts" },
    });
    files["apps/web/src/App.tsx"] = [
      'import button from "../../../packages/ui/locales/button/en";',
      'import thai from "@acme/ui/locales/button/th";',
      'export const ok = [useTranslations(button)("ok"), thai];',
      "",
    ].join("\n");
    files["packages/ui/package.json"] = JSON.stringify({
      name: "@acme/ui",
      imports: UI_IMPORTS,
      exports: {
        "./locales/*": "./locales/*/en.ts",
        "./locales/button/th": "./locales/button/th.ts",
      },
    });
    const result = await checkWorkspace(createMemorySourceProvider(files));
    const imports = result.diagnostics.filter((d) => d.rule === "language-file-import");
    expect(imports.map((d) => at(d))).toEqual([
      "language-file-import:apps/web/src/App.tsx:1:20",
      "language-file-import:apps/web/src/App.tsx:2:18",
    ]);
    expect(imports[0]?.message).toContain('import "@acme/ui/locales/button" instead');
  });

  it("accepts the relative path to a namespace another package closes with null", async () => {
    // `migrate` keeps the relative path: the subpath it would suggest cannot resolve.
    const files = workspace({});
    files["packages/ui/package.json"] = JSON.stringify({
      name: "@acme/ui",
      imports: UI_IMPORTS,
      exports: { "./locales/*": "./locales/*/en.ts", "./locales/button": null },
    });
    files["apps/web/package.json"] = JSON.stringify({
      name: "web",
      dependencies: { "@acme/ui": "workspace:*" },
    });
    files["apps/web/src/App.tsx"] = [
      'import button from "../../../packages/ui/locales/button/en";',
      'export const ok = useTranslations(button)("ok");',
      "",
    ].join("\n");
    const result = await checkWorkspace(createMemorySourceProvider(files));
    expect(result.diagnostics.filter((d) => d.rule === "language-file-import")).toEqual([]);
  });

  it("still reports the relative path when only the namespace's folder is closed", async () => {
    // `"./locales/*"` still opens `@acme/ui/locales/button`: that is the name to import.
    const files = workspace({});
    files["packages/ui/package.json"] = JSON.stringify({
      name: "@acme/ui",
      imports: UI_IMPORTS,
      exports: { "./locales/*": "./locales/*/en.ts", "./locales/button/*": null },
    });
    files["apps/web/src/App.tsx"] = [
      'import button from "../../../packages/ui/locales/button/en";',
      'export const ok = useTranslations(button)("ok");',
      "",
    ].join("\n");
    const result = await checkWorkspace(createMemorySourceProvider(files));
    const imports = result.diagnostics.filter((d) => d.rule === "language-file-import");
    expect(imports.map((d) => at(d))).toEqual(["language-file-import:apps/web/src/App.tsx:1:20"]);
    expect(imports[0]?.message).toContain('import "@acme/ui/locales/button" instead');
  });
});

describe("language-file-form", () => {
  it("reports the main language checked against itself (circular)", async () => {
    const result = await findings(
      app({ "src/locales/checkout/en.ts": other("#locales/checkout", `{ title: "Checkout" }`) }),
    );
    expect(result.map((d) => at(d))).toEqual([
      "language-file-form:src/locales/checkout/en.ts:4:1",
      "language-file-form:src/locales/checkout/en.ts:4:1",
    ]);
    expect(result.map((d) => d.message)).toEqual([
      "src/locales/checkout/en.ts (the main language, en) does not default-export defineMessages({ ... }) from @typedintl/core.",
      "src/locales/checkout/en.ts (the main language, en) is the main language, which the others are checked against: it carries no `satisfies TranslationOf` (checking it against itself is circular).",
    ]);
  });

  it("reports another language that calls defineMessages, unchecked", async () => {
    const result = await findings(
      app({ "src/locales/checkout/th.ts": main(`{ title: "ชำระเงิน" }`) }),
    );
    expect(result.map((d) => at(d))).toEqual([
      "language-file-form:src/locales/checkout/th.ts:3:1",
      "language-file-form:src/locales/checkout/th.ts:3:1",
    ]);
    expect(result.map((d) => d.message)).toEqual([
      "src/locales/checkout/th.ts calls defineMessages, which only the main language's file does: it default-exports its words as a plain object.",
      'src/locales/checkout/th.ts lacks `satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/checkout"`.',
    ]);
  });

  it("reports another language that calls defineMessages, checked (the form before 0.4's release)", async () => {
    const result = await findings(
      app({
        "src/locales/checkout/th.ts": [
          'import { defineMessages, type TranslationOf } from "@typedintl/core";',
          'import type ns from "#locales/checkout";',
          "",
          'export default defineMessages({ title: "ชำระเงิน" }) satisfies TranslationOf<typeof ns>;',
          "",
        ].join("\n"),
      }),
    );
    expect(result.map((d) => d.message)).toEqual([
      "src/locales/checkout/th.ts calls defineMessages, which only the main language's file does: it default-exports its words as a plain object.",
    ]);
  });

  it("reports a language checked against another namespace", async () => {
    const result = await findings(
      app({ "src/locales/checkout/th.ts": other("#locales/pages/home", `{ title: "ชำระเงิน" }`) }),
    );
    expect(result.map((d) => d.message)).toEqual([
      'src/locales/checkout/th.ts is checked against "#locales/pages/home", not its namespace "#locales/checkout".',
    ]);
  });

  it("reports another language's plain words without their check", async () => {
    const result = await findings(
      app({ "src/locales/checkout/th.ts": 'export default { title: "ชำระเงิน" };\n' }),
    );
    expect(result.map((d) => d.message)).toEqual([
      'src/locales/checkout/th.ts lacks `satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/checkout"`.',
    ]);
  });

  it("reads `{ bundled: true }` on the main language only, and reports options it cannot read", async () => {
    const written = (call: string): string =>
      main(`{ title: "Checkout" }`).replace(/defineMessages\((.*)\);/u, call);
    const en = "src/locales/checkout/en.ts";
    expect(
      await findings(app({ [en]: written("defineMessages($1, { bundled: true });") })),
    ).toEqual([]);
    for (const options of [
      "{ bundled: false }",
      "{ bundled: flag }",
      "options",
      "{ ...options }",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one app after the other
      const result = await findings(app({ [en]: written(`defineMessages($1, ${options});`) }));
      expect(result.map((d) => d.message)).toEqual([
        `${en} (the main language, en) gives defineMessages options that cannot be read from the source: write them as \`{ bundled: true }\`, or leave them out (anything else is read as a namespace that loads).`,
      ]);
    }
    const th = "src/locales/checkout/th.ts";
    const extra = await findings(app({ [th]: main(`{ title: "ชำระเงิน" }, { bundled: true }`) }));
    expect(extra.map((d) => d.message)).toContain(
      `${th} calls defineMessages, which only the main language's file does: it default-exports its words as a plain object.`,
    );
  });

  it("names the files to swap once per namespace when the default locale changed", async () => {
    // The default locale moved from en to th: th.ts is still checked plain words, en.ts the handle.
    const files = app({
      "package.json": JSON.stringify({
        name: "@acme/app",
        imports: { "#locales/*": "./src/locales/*/th.ts" },
      }),
      "src/locales/checkout/en.ts": main(`{ title: "Checkout" }`),
      "src/locales/checkout/th.ts": other("#locales/checkout", `{ title: "ชำระเงิน" }`),
      "src/locales/pages/home/en.ts": main(`{ hero: "Welcome" }`),
      "src/locales/pages/home/th.ts": other("#locales/pages/home", `{ hero: "ยินดีต้อนรับ" }`),
    });
    const result = await findings(files, { ...CONFIG, defaultLocale: "th" });
    expect(result.map((d) => `${at(d)} ${d.message}`)).toEqual([
      'language-file-form:src/locales/checkout/th.ts:4:1 Namespace "checkout": the default locale is th: th.ts becomes defineMessages({ ... }) with no "satisfies TranslationOf", en.ts becomes plain words with one ("typedintl migrate --to namespaces" swaps them).',
      'language-file-form:src/locales/pages/home/th.ts:4:1 Namespace "pages.home": the default locale is th: th.ts becomes defineMessages({ ... }) with no "satisfies TranslationOf", en.ts becomes plain words with one ("typedintl migrate --to namespaces" swaps them).',
    ]);
  });

  it("names the files to swap in a locale-first layout", async () => {
    const result = await findings(
      {
        "package.json": JSON.stringify({
          name: "a",
          imports: { "#locales/*": "./src/locales/de/*.ts" },
        }),
        "src/locales/en/checkout.ts": main(`{ title: "Checkout" }`),
        "src/locales/de/checkout.ts": other("#locales/checkout", `{ title: "Kasse" }`),
        "src/App.tsx":
          'import checkout from "#locales/checkout";\nuseTranslations(checkout)("title");\n',
      },
      {
        ...CONFIG,
        defaultLocale: "de",
        locales: ["de", "en"],
        catalogs: "src/locales/{locale}/{namespace}.ts",
      },
    );
    expect(result.map((d) => d.message)).toEqual([
      'Namespace "checkout": the default locale is de: de/checkout.ts becomes defineMessages({ ... }) with no "satisfies TranslationOf", en/checkout.ts becomes plain words with one ("typedintl migrate --to namespaces" swaps them).',
    ]);
  });
});

/** The new rules' findings for `app(files)`, as `line:column message`. */
const messages = async (
  files: Record<string, string>,
  config: CliConfigInput = CONFIG,
): Promise<string[]> =>
  (await findings(app(files), config)).map((d) => `${d.line ?? ""}:${d.column ?? ""} ${d.message}`);

describe("language-file-form: a language file holds words, nothing that runs", () => {
  const en = "src/locales/checkout/en.ts";
  const th = "src/locales/checkout/th.ts";

  it("reports values only running the file gives, prototype keys and statements that run", async () => {
    const result = await messages({
      [en]: [
        'import { defineMessages } from "@typedintl/core";',
        'console.log("loaded");',
        "export function helper(): string {",
        '  return "x";',
        "}",
        "let count = 1;",
        "export default defineMessages({",
        '  title: "Checkout",',
        "  total: helper(),",
        '  [key]: "Key",',
        "  note: `${count} items`,",
        '  constructor: "Build",',
        "});",
        "",
      ].join("\n"),
    });
    expect(result).toEqual([
      `2:1 ${en} (the main language, en) holds code, not words (an expression statement): a language file holds imports, constants, types and its default export.`,
      `3:1 ${en} (the main language, en) holds code, not words (a function): a language file holds imports, constants, types and its default export.`,
      `6:1 ${en} (the main language, en) holds code, not words (a \`let\` declaration): a language file holds imports, constants, types and its default export.`,
      `9:10 ${en} (the main language, en) holds a value typedintl cannot read without running the file (call that is not composeCatalogs/errorMessages/variableList): its words are not checked. Write the words themselves.`,
      `10:3 ${en} (the main language, en) holds a value typedintl cannot read without running the file (computed key or accessor): its words are not checked. Write the words themselves.`,
      `11:9 ${en} (the main language, en) holds a value typedintl cannot read without running the file (template literal with expressions): its words are not checked. Write the words themselves.`,
      `12:3 ${en} (the main language, en) has the key "constructor", which names a part of every object, not a word: rename it.`,
    ]);
  });

  it("reports functions, classes and methods among the words, and code a constant runs", async () => {
    const result = await messages({
      [en]: [
        'import { defineMessages } from "@typedintl/core";',
        'import "./evil.js";',
        'const pwn = execSync("id");',
        "const once = (() => 1)();",
        "const a = { b };",
        "const b = { a };",
        "export default defineMessages({",
        '  title: "Checkout",',
        '  c: class { static { fetch("x"); } },',
        "  d: () => 1,",
        '  hero() { return "x"; },',
        "  loop: a,",
        "});",
        "",
      ].join("\n"),
    });
    expect(result).toEqual([
      `2:1 ${en} (the main language, en) holds code, not words (a side-effect import): a language file holds imports, constants, types and its default export.`,
      `3:13 ${en} (the main language, en) holds a value typedintl cannot read without running the file (call that is not composeCatalogs/errorMessages/variableList): its words are not checked. Write the words themselves.`,
      `4:14 ${en} (the main language, en) holds a value typedintl cannot read without running the file (call that is not composeCatalogs/errorMessages/variableList): its words are not checked. Write the words themselves.`,
      `6:13 ${en} (the main language, en) holds a constant that refers to itself ("a"), which typedintl cannot read: its words are not checked. Write the words themselves.`,
      `9:6 ${en} (the main language, en) holds code, not words (a class): a language file holds imports, constants, types and its default export.`,
      `10:6 ${en} (the main language, en) holds code, not words (a function): a language file holds imports, constants, types and its default export.`,
      `11:3 ${en} (the main language, en) holds code, not words (a function): a language file holds imports, constants, types and its default export.`,
    ]);
  });

  it("reports a destructuring constant as code: words never need one", async () => {
    const result = await messages({
      [en]: [
        'import { defineMessages } from "@typedintl/core";',
        'const { a } = fetch("x");',
        'const { b = fetch("x") } = {};',
        'const [c = fetch("x")] = [];',
        'const { [fetch("x")]: d } = {};',
        'export const [e] = ["E"];',
        'export default defineMessages({ title: "Checkout" });',
        "",
      ].join("\n"),
    });
    const code = (line: number): string =>
      `${line}:1 ${en} (the main language, en) holds code, not words (a destructuring \`const\`): a language file holds imports, constants, types and its default export.`;
    expect(result).toEqual([code(2), code(3), code(4), code(5), code(6)]);
  });

  it("refuses a language file nested too deep to parse safely, and goes on", async () => {
    const deep = `${"{ a: ".repeat(6000)}"x"${" }".repeat(6000)}`;
    const result = await checkProject(
      createMemorySourceProvider(app({ [th]: other("#locales/checkout", deep) })),
      CONFIG,
    );
    const invalid = result.diagnostics.filter((d) => d.rule === "invalid-catalog");
    expect(invalid.map((d) => d.file)).toEqual([th]);
    expect(invalid[0]?.message).toMatch(
      new RegExp(
        `^Cannot parse catalog ${th}: (nested too deep to parse safely: .*|could not be checked for nesting that crashes the parser: .*|timed out after \\d+ s parsing in a separate process)\\. Its messages were skipped\\.$`,
        "u",
      ),
    );
  }, 60_000);

  it("with `wordsOnly`, reports numbers, booleans and null among the words", async () => {
    const strict: CliConfigInput = {
      ...CONFIG,
      rules: { ...CONFIG.rules, "language-file-form": ["error", { wordsOnly: true }] },
    };
    const result = await messages(
      { [th]: other("#locales/checkout", `{ title: "ชำระเงิน", a: 1, b: true, c: null }`) },
      strict,
    );
    expect(result).toEqual([
      `4:40 ${th} holds a number, not words: a language file's values are strings, lists and objects of them (wordsOnly).`,
      `4:46 ${th} holds a boolean, not words: a language file's values are strings, lists and objects of them (wordsOnly).`,
      `4:55 ${th} holds null, not words: a language file's values are strings, lists and objects of them (wordsOnly).`,
    ]);
    expect(
      await messages({ [th]: other("#locales/checkout", `{ title: "ชำระเงิน", a: 1 }`) }),
    ).toEqual([]);
  });

  it("reports `__proto__`, which sets an object's prototype, in another language too", async () => {
    const result = await messages({
      [th]: other("#locales/checkout", `{ title: "ชำระเงิน", __proto__: { x: "y" } }`),
    });
    expect(result).toEqual([
      `4:37 ${th} has the key "__proto__", which names a part of every object, not a word: rename it.`,
    ]);
  });

  it("reads constants, types, spreads and error catalogs as words", async () => {
    const result = await messages({
      [en]: [
        'import { defineMessages } from "@typedintl/core";',
        'import { errorMessages } from "@typedintl/core/errors";',
        'import { registry } from "../../registry";',
        "",
        "type Words = Record<string, string>;",
        'const base = { title: "Checkout" } satisfies Words;',
        "export default defineMessages({",
        "  ...base,",
        '  errors: errorMessages(registry, "icu")({ auth: { locked: { message: "Locked." } } }),',
        "} as const);",
        "",
      ].join("\n"),
    });
    expect(result).toEqual([]);
  });

  it("with `wordsOnly`, holds only type imports, defineMessages and its words written inline", async () => {
    const strict: CliConfigInput = {
      ...CONFIG,
      rules: { ...CONFIG.rules, "language-file-form": ["error", { wordsOnly: true }] },
    };
    const result = await messages(
      {
        [en]: [
          'import { defineMessages } from "@typedintl/core";',
          'import { registry } from "../../registry";',
          "",
          "type Words = Record<string, string>;",
          'const base = { title: "Checkout" } satisfies Words;',
          "export default defineMessages({",
          "  ...base,",
          '  steps: ["Cart", "Pay"],',
          "} as const);",
          "",
        ].join("\n"),
        [th]: other("#locales/checkout", `{ title: "ชำระเงิน", steps: ["ตะกร้า", "จ่าย"] }`),
      },
      strict,
    );
    expect(result).toEqual([
      `2:1 ${en} (the main language, en) imports "../../registry" as a value: a language file imports only types and defineMessages from @typedintl/core (wordsOnly).`,
      `4:1 ${en} (the main language, en) has a statement besides its imports and default export (a type): it writes its words inline in the default export (wordsOnly).`,
      `5:1 ${en} (the main language, en) has a statement besides its imports and default export (a \`const\` declaration): it writes its words inline in the default export (wordsOnly).`,
      `7:3 ${en} (the main language, en) spreads words in: it writes its words inline in the default export (wordsOnly).`,
      `9:6 ${en} (the main language, en) marks its words \`as const\`: defineMessages keeps their literal types, and a translation is checked against them (wordsOnly).`,
    ]);
    // The shared form passes, lists included.
    expect(await messages({}, strict)).toEqual([]);
  });
});

/** A project without namespace modules whose en `checkout` file is `en`. */
const plainApp = (en: string): Record<string, string> => ({
  "src/locales/checkout/en.ts": en,
  "src/locales/checkout/th.ts": 'export default { title: "ชำระเงิน" };\n',
  "src/App.tsx": 'export const a = t("checkout.title");\n',
});

describe("language-file-form: undetected namespace modules", () => {
  it("reports defineMessages imported from another module", async () => {
    const result = await findings(
      plainApp(
        'import { defineMessages } from "./my-intl";\n\nexport default defineMessages({ title: "Checkout" });\n',
      ),
    );
    expect(result.map((d) => at(d))).toEqual(["language-file-form:src/locales/checkout/en.ts:3:1"]);
    expect(result[0]?.message).toBe(
      'src/locales/checkout/en.ts mentions defineMessages but is not read as a namespace: a namespace module default-exports defineMessages({ ... }) imported from "@typedintl/core" (called in the export, or in a top-level const the export names). As written, check, the bundler plugins and the runtime read it as plain words.',
    );
  });

  it("reports defineMessages that is not the default export", async () => {
    const result = await findings(
      plainApp(
        'import { defineMessages } from "@typedintl/core";\n\nexport const words = defineMessages({ title: "Checkout" });\nexport default { title: "Checkout" };\n',
      ),
    );
    expect(result.map((d) => at(d))).toEqual(["language-file-form:src/locales/checkout/en.ts:4:1"]);
  });

  it("detects a const the default export names, under an alias", async () => {
    const files = app({
      "src/locales/checkout/en.ts":
        'import { defineMessages as words } from "@typedintl/core";\n\nconst checkout = words({ title: "Checkout" });\nexport default checkout;\n',
    });
    // Its form is right; only its words, behind the alias, are more than the check reads.
    expect((await findings(files)).map((d) => d.message)).toEqual([
      "src/locales/checkout/en.ts (the main language, en) holds a value typedintl cannot read without running the file (call that is not composeCatalogs/errorMessages/variableList): its words are not checked. Write the words themselves.",
    ]);
  });

  it("says nothing of plain catalogs", async () => {
    expect(await findings(plainApp('export default { title: "Checkout" };\n'))).toEqual([]);
  });
});

const diagnostics = async (files: Record<string, string>): Promise<readonly Diagnostic[]> =>
  (await checkProject(createMemorySourceProvider(files), CONFIG)).diagnostics;

describe("orphan-language-file", () => {
  it("reports a language file whose main language's file is gone", async () => {
    const all = await diagnostics(
      app({ "src/locales/promo/th.ts": other("#locales/promo", `{ banner: "ลดราคา" }`) }),
    );
    // Before, only `extra-key` (a warning) named its keys, and the check passed.
    expect(all.map((d) => d.rule)).toEqual(["orphan-language-file", "extra-key"]);
    const result = all.filter((d) => d.rule === "orphan-language-file");
    expect(result.map((d) => at(d))).toEqual(["orphan-language-file:src/locales/promo/th.ts:4:1"]);
    expect(result[0]?.severity).toBe("error");
    expect(result[0]?.message).toBe(
      'src/locales/promo/th.ts is the "th" file of namespace "promo", which has no file in the main language (en): nothing loads or checks its words. Restore the main language\'s file, or delete this one.',
    );
  });

  it("reports it when the main language's file of the only namespace is gone", async () => {
    const files = app();
    Reflect.deleteProperty(files, "src/locales/checkout/en.ts");
    Reflect.deleteProperty(files, "src/locales/pages/home/en.ts");
    files["src/App.tsx"] = "export const a = 1;\n";
    const result = await diagnostics(files);
    expect(result.filter((d) => d.rule === "orphan-language-file").map((d) => at(d))).toEqual([
      "orphan-language-file:src/locales/checkout/th.ts:4:1",
      "orphan-language-file:src/locales/pages/home/th.ts:4:1",
    ]);
  });

  it("says nothing of plain words without a check (another rule's concern)", async () => {
    const result = await diagnostics({
      "src/locales/checkout/th.ts": 'export default { title: "ชำระเงิน" };\n',
      "src/App.tsx": "export const a = 1;\n",
    });
    expect(result.filter((d) => d.rule === "orphan-language-file")).toEqual([]);
  });
});
