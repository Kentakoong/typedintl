/**
 * `typedintl check` on disk, with scan workers: a workspace in the shared form (package imports
 * and exports, a sparse regional locale, a package whose own component reads its namespace) checks
 * clean, alone or as a workspace, and an app that breaks each form rule gets each finding.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { checkWorkspace } from "../../src/check/workspace.js";
import { loadCliConfig } from "../../src/project/config.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

/** Files by path, each a list of lines. */
type Tree = Record<string, readonly string[]>;

/** `apps/web` (en, de, de-CH) imports its own `home` and `@check/ui`'s `button`. */
const WORKSPACE: Tree = {
  "apps/web/package.json": [
    "{",
    '  "name": "@check/web",',
    '  "private": true,',
    '  "type": "module",',
    '  "imports": {',
    '    "#locales/*": "./src/locales/*/en.ts"',
    "  }",
    "}",
  ],
  "apps/web/src/i18n.ts": [
    'import { defineI18n } from "@typedintl/core";',
    'import { namespaces } from "@typedintl/core/namespace";',
    "",
    "export const i18n = defineI18n({",
    '  config: { locales: ["en", "de", "de-CH"], defaultLocale: "en" },',
    "  load: namespaces(),",
    "});",
  ],
  "apps/web/src/locales/home/de-CH.ts": [
    'import type { TranslationOf } from "@typedintl/core";',
    'import type home from "#locales/home";',
    "",
    "export default {",
    '  title: "Registriere dich",',
    '  intro: "Erstelle ein Konto in {minutes, number} Minuten",',
    "} satisfies TranslationOf<typeof home>;",
  ],
  "apps/web/src/locales/home/de.ts": [
    'import type { TranslationOf } from "@typedintl/core";',
    'import type home from "#locales/home";',
    "",
    "export default {",
    '  title: "Registrieren",',
    '  intro: "Erstelle ein Konto in {minutes, number} Minuten",',
    "} satisfies TranslationOf<typeof home>;",
  ],
  "apps/web/src/locales/home/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    'export default defineMessages({ title: "Sign up", intro: "Create an account in {minutes, number} minutes" });',
  ],
  "apps/web/src/main.ts": [
    'import button from "@check/ui/locales/button";',
    'import home from "#locales/home";',
    'import { i18n } from "./i18n";',
    "",
    "/** The app's words and the ui package's, loaded together. de-CH has no `button` file: de fills in. */",
    "export async function render(): Promise<string> {",
    "  const [tHome, tButton] = await Promise.all([",
    "    i18n.intl.loadNamespace(home),",
    "    i18n.intl.loadNamespace(button),",
    "  ]);",
    '  return [tHome("title"), tHome("intro", { minutes: 2 }), tButton("ok")].join(" | ");',
    "}",
  ],
  "apps/web/typedintl.config.json": [
    "{",
    '  "locales": ["en", "de", "de-CH"],',
    '  "syntax": "icu",',
    '  "catalogs": "src/locales/{namespace}/{locale}.ts",',
    '  "include": ["src/**/*.ts"]',
    "}",
  ],
  "package.json": ["{", '  "name": "check-ns-workspace",', '  "private": true', "}"],
  "packages/ui/locales/button/de.ts": [
    'import type { TranslationOf } from "@typedintl/core";',
    'import type button from "#locales/button";',
    "",
    'export default { ok: "OK", cancel: "Abbrechen" } satisfies TranslationOf<typeof button>;',
  ],
  "packages/ui/locales/button/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    'export default defineMessages({ ok: "OK", cancel: "Cancel" });',
  ],
  "packages/ui/package.json": [
    "{",
    '  "name": "@check/ui",',
    '  "private": true,',
    '  "type": "module",',
    '  "imports": {',
    '    "#locales/*": "./locales/*/en.ts"',
    "  },",
    '  "exports": {',
    '    "./locales/*": "./locales/*/en.ts",',
    '    "./button": "./src/button.ts"',
    "  }",
    "}",
  ],
  "packages/ui/src/button.ts": [
    'import { useTranslations } from "@typedintl/react";',
    'import button from "#locales/button";',
    "",
    "/** The package's own component reads `cancel`; the app reads `ok`. */",
    "export function cancelLabel(): string {",
    '  return useTranslations(button)("cancel");',
    "}",
  ],
  "packages/ui/typedintl.config.json": [
    "{",
    '  "locales": ["en", "de", "de-CH"],',
    '  "syntax": "icu",',
    '  "catalogs": "locales/{namespace}/{locale}.ts",',
    '  "include": ["src/**/*.ts"]',
    "}",
  ],
  "pnpm-workspace.yaml": ["packages:", '  - "apps/*"', '  - "packages/*"'],
};

/** One app breaking each form rule. */
const MISTAKES: Tree = {
  "package.json": [
    "{",
    '  "name": "check-ns-mistakes",',
    '  "private": true,',
    '  "type": "module"',
    "}",
  ],
  "src/app.ts": [
    'import checkout from "./locales/checkout/en";',
    'import legal from "#locales/legal";',
    "",
    'export const title = useTranslations(checkout)("title");',
    'export const terms = useTranslations(legal)("terms");',
    'export const lazy = () => import("./locales/legal/th");',
  ],
  "src/locales/checkout/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    'export default defineMessages({ title: "Checkout" });',
  ],
  "src/locales/checkout/th.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    'export default defineMessages({ title: "ชำระเงิน" });',
  ],
  "src/locales/legal/en.ts": [
    'import { defineMessages, type TranslationOf } from "@typedintl/core";',
    'import type legal from "#locales/legal";',
    "",
    'export default defineMessages({ terms: "Terms" }) satisfies TranslationOf<typeof legal>;',
  ],
  "src/locales/legal/th.ts": [
    'import type { TranslationOf } from "@typedintl/core";',
    'import type checkout from "#locales/checkout";',
    "",
    'export default { terms: "ข้อกำหนด" } satisfies TranslationOf<typeof checkout>;',
  ],
  "typedintl.config.json": [
    "{",
    '  "locales": ["en", "th"],',
    '  "syntax": "icu",',
    '  "catalogs": "src/locales/{namespace}/{locale}.ts",',
    '  "include": ["src/**/*.ts"]',
    "}",
  ],
};

let root: string;

function write(dir: string, tree: Tree): void {
  for (const [file, lines] of Object.entries(tree)) {
    const full = path.join(root, dir, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, `${lines.join("\n")}\n`);
  }
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "typedintl-check-ns-"));
  write("workspace", WORKSPACE);
  write("mistakes", MISTAKES);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const summary = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.rule}:${d.file ?? ""}:${d.line ?? ""}`).toSorted();

const checkDir = async (dir: string) => {
  const sources = createDiskSourceProvider(path.join(root, dir));
  return checkProject(sources, await loadCliConfig(sources));
};

describe("a workspace in the shared form, on disk", () => {
  it("checks clean as a workspace", async () => {
    const result = await checkWorkspace(createDiskSourceProvider(path.join(root, "workspace")));
    expect(result.packages.map((pkg) => pkg.dir)).toEqual(["apps/web", "packages/ui"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("checks the app clean alone: the package's own reads count, de fills in for de-CH", async () => {
    const result = await checkDir("workspace/apps/web");
    expect(result.diagnostics).toEqual([]);
    expect(result.stats.locales).toEqual(["de", "de-CH", "en"]);
  });

  it("checks the package alone: only the app reads `ok`, and a run of the package does not see it", async () => {
    expect(summary((await checkDir("workspace/packages/ui")).diagnostics)).toEqual([
      "unused-key:locales/button/en.ts:3",
    ]);
  });
});

describe("an app whose include pulls in another project's files, on disk", () => {
  // The app has a `button` of its own: `#locales/button` in the package's file is the package's.
  const tree: Tree = {
    ...WORKSPACE,
    "apps/web/typedintl.config.json": [
      "{",
      '  "locales": ["en", "de", "de-CH"],',
      '  "syntax": "icu",',
      '  "catalogs": "src/locales/{namespace}/{locale}.ts",',
      '  "include": ["src/**/*.ts", "../../packages/ui/src/**/*.ts"]',
      "}",
    ],
    "packages/ui/src/nested/label.ts": [
      'import { useTranslations } from "@typedintl/react";',
      'import button from "#locales/button";',
      "",
      'export const okLabel = (): string => useTranslations(button)("ok");',
    ],
  };

  it("resolves #locales/… through the importing file's nearest package.json", async () => {
    write("included", tree);
    const result = await checkDir("included/apps/web");
    expect(result.diagnostics).toEqual([]);
  });

  it("does not take the app's namespace of the same name for the package's", async () => {
    write("included-same", {
      ...tree,
      "apps/web/src/locales/button/en.ts": [
        'import { defineMessages } from "@typedintl/core";',
        "",
        'export default defineMessages({ own: "Own" });',
      ],
      "apps/web/src/own.ts": [
        'import button from "#locales/button";',
        "",
        'export const own = (): string => useTranslations(button)("own");',
      ],
    });
    const result = await checkDir("included-same/apps/web");
    expect(summary(result.diagnostics).filter((line) => !line.startsWith("missing-key"))).toEqual(
      [],
    );
  });
});

describe("an app that breaks the form rules, on disk", () => {
  it("reports each rule", async () => {
    const result = await checkDir("mistakes");
    // `#locales/legal` still resolves (as the missing entry would map it), so its keys are checked.
    expect(summary(result.diagnostics)).toEqual([
      "language-file-form:src/locales/checkout/th.ts:3",
      "language-file-form:src/locales/checkout/th.ts:3",
      "language-file-form:src/locales/legal/en.ts:4",
      "language-file-form:src/locales/legal/th.ts:4",
      "language-file-import:src/app.ts:1",
      "language-file-import:src/app.ts:6",
      "locale-imports-entry:package.json:1",
    ]);
    expect(result.diagnostics.map((d) => d.message)).toEqual(
      expect.arrayContaining([
        "src/locales/checkout/th.ts calls defineMessages, which only the main language's file does: it default-exports its words as a plain object.",
        'src/locales/checkout/th.ts lacks `satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/checkout"`.',
        "src/locales/legal/en.ts (the main language, en) is the main language, which the others are checked against: it carries no `satisfies TranslationOf` (checking it against itself is circular).",
        'src/locales/legal/th.ts is checked against "#locales/checkout", not its namespace "#locales/legal".',
      ]),
    );
    expect(result.diagnostics.find((d) => d.rule === "locale-imports-entry")?.message).toContain(
      'package.json needs "imports": { "#locales/*": "./src/locales/*/en.ts" }',
    );
  });
});
