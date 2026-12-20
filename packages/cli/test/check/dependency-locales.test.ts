/** `dependency-locale-missing`: a package's namespace the app imports lacks one of the app's locales. */
import { describe, expect, it } from "vitest";
import { checkWorkspace } from "../../src/check/workspace.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const main = (words: string): string =>
  `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words});\n`;
const other = (words: string): string =>
  `import type { TranslationOf } from "@typedintl/core";\nimport type button from "#locales/button";\n\nexport default ${words} satisfies TranslationOf<typeof button>;\n`;

/** `packages/ui` has `button` in `uiLocales`; `apps/web` runs in en, th and pt-BR. */
function workspace(uiLocales: readonly string[]): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "root", private: true }),
    "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
    "packages/ui/package.json": JSON.stringify({
      name: "@acme/ui",
      imports: { "#locales/*": "./locales/*/en.ts" },
      exports: { "./locales/*": "./locales/*/en.ts" },
    }),
    "packages/ui/typedintl.config.json": JSON.stringify({
      defaultLocale: "en",
      locales: ["en", ...uiLocales],
      catalogs: "locales/{namespace}/{locale}.ts",
      include: ["src/**/*.tsx"],
      rules: { "unused-key": "off" },
    }),
    "packages/ui/locales/button/en.ts": main(`{ ok: "OK" }`),
    ...Object.fromEntries(
      uiLocales.map((l) => [`packages/ui/locales/button/${l}.ts`, other(`{ ok: "${l}" }`)]),
    ),
    "apps/web/package.json": JSON.stringify({ name: "web" }),
    "apps/web/typedintl.config.json": JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th", "pt-BR"],
      catalogs: [],
      include: ["src/**/*.tsx"],
      rules: { "unused-key": "off", "unused-namespace": "off" },
    }),
    "apps/web/src/App.tsx": [
      'import button from "@acme/ui/locales/button";',
      'export const ok = useTranslations(button)("ok");',
      "",
    ].join("\n"),
  };
}

const check = (files: Record<string, string>, rule?: "error" | "off") =>
  checkWorkspace(createMemorySourceProvider(files), {
    configure: (config, dir) => ({
      ...config,
      workers: false,
      ...(rule !== undefined && dir === "apps/web"
        ? { rules: { ...config.rules, "dependency-locale-missing": rule } }
        : {}),
    }),
  });

const coverage = (result: Awaited<ReturnType<typeof check>>) =>
  result.diagnostics.filter((diagnostic) => diagnostic.rule === "dependency-locale-missing");

describe("dependency-locale-missing", () => {
  it("reports the locales a dependency's namespace lacks, at the import, as info", async () => {
    const result = await check(workspace(["th"]));
    const [finding, ...rest] = coverage(result);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: "info",
      file: "apps/web/src/App.tsx",
      line: 1,
    });
    expect(finding?.message).toContain('"pt-BR"');
    expect(finding?.message).not.toContain('"th"');
    expect(result.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual(
      [],
    );
    expect(result.passed).toBe(true);
  });

  it("counts a parent locale as coverage, as the runtime falls back through it", async () => {
    const result = await check(workspace(["th", "pt"]));
    expect(coverage(result)).toEqual([]);
  });

  it("is quiet when every locale is covered", async () => {
    expect(coverage(await check(workspace(["th", "pt-BR"])))).toEqual([]);
  });

  it("follows the configured severity", async () => {
    const failing = await check(workspace(["th"]), "error");
    expect(coverage(failing)[0]?.severity).toBe("error");
    expect(failing.passed).toBe(false);
    expect(coverage(await check(workspace(["th"]), "off"))).toEqual([]);
  });
});
