import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { CheckResult } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

const rulesOf = (result: CheckResult, rule: string): readonly string[] =>
  result.diagnostics.filter((d) => d.rule === rule).map((d) => d.message);

describe("missing catalogs fail the check", () => {
  it("reports a default locale without a catalog, and compares the other locales", async () => {
    const sources = createMemorySourceProvider({
      "locales/fr.ts": catalogModule({ a: "A" }),
      "locales/de.ts": catalogModule({ b: "B" }),
      "src/a.ts": "export const x = 1;",
    });
    const result = await checkProject(sources, {
      catalogs: "locales/{locale}.ts",
      defaultLocale: "en",
    });
    expect(result.passed).toBe(false);
    expect(rulesOf(result, "invalid-catalog")).toEqual([
      'No catalog for the default locale "en" (found: de, fr). Add it, or set "defaultLocale" (or --default-locale) to a locale that has one.',
    ]);
    const missing = result.diagnostics.filter((d) => d.rule === "missing-key");
    expect(missing.map((d) => [d.locale, d.key])).toEqual([
      ["de", "a"],
      ["fr", "b"],
    ]);
  });

  it("reports a catalogs pattern that matches nothing (a path typo, or no config)", async () => {
    const typo = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ a: "A" }),
        "src/a.ts": 't("a");',
      }),
      { catalogs: ["locales/*.ts", "locale/*.ts"], defaultLocale: "en" },
    );
    expect(typo.passed).toBe(false);
    expect(rulesOf(typo, "invalid-catalog")).toEqual([
      'The catalogs pattern "locale/*.ts" matched no file. Fix the path in the config\'s "catalogs".',
    ]);

    const none = await checkProject(createMemorySourceProvider({ "src/a.ts": "export {};" }), {});
    expect(none.passed).toBe(false);
    expect(rulesOf(none, "invalid-catalog")).toHaveLength(2);

    const fine = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ a: "A" }),
        "src/a.ts": 't("a");',
      }),
      { catalogs: "locales/{locale}.ts", defaultLocale: "en" },
    );
    expect(fine.passed).toBe(true);
    expect(rulesOf(fine, "invalid-catalog")).toEqual([]);
  });
});

describe("translator imports", () => {
  it("follows an import renamed from t", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ used: "Used", unused: "Unused" }),
        "src/a.ts":
          'import { t as translate } from "./i18n";\ntranslate("used");\ntranslate("nope");',
      }),
      { catalogs: "locales/{locale}.ts", defaultLocale: "en" },
    );
    expect(result.diagnostics.filter((d) => d.rule === "undefined-key").map((d) => d.key)).toEqual([
      "nope",
    ]);
    expect(result.diagnostics.filter((d) => d.rule === "unused-key").map((d) => d.key)).toEqual([
      "unused",
    ]);
  });
});

describe("icu-parity compares argument types", () => {
  it("fails {d, date, short} against {d, number}, and allows a plain {d}", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ when: "On {d, date, short}", n: "{c, number} items" }),
        "locales/fr.ts": catalogModule({ when: "Le {d, number}", n: "{c} éléments" }),
        "src/a.ts": 't("when", { d: 1 }); t("n", { c: 1 });',
      }),
      { catalogs: "locales/{locale}.ts", defaultLocale: "en", locales: ["en", "fr"] },
    );
    expect(rulesOf(result, "icu-parity")).toEqual([
      'Placeholder/tag mismatch in "when" (fr vs en): argument {d} as number (expected date).',
    ]);
  });
});

describe("unsupported source files", () => {
  it("reports .vue and .svelte files once per extension instead of parse errors", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ a: "A" }),
        "src/a.ts": 't("a");',
        "src/A.vue": "<template><p>{{ t('a') }}</p></template>",
        "src/B.vue": "<template><p>B</p></template>",
        "src/C.svelte": "<p>{$t('a')}</p>",
      }),
      {
        catalogs: "locales/{locale}.ts",
        defaultLocale: "en",
        include: ["src/**/*.{ts,vue,svelte}"],
      },
    );
    expect(rulesOf(result, "source-parse-error")).toEqual([
      '.vue files are not supported (src/A.vue and 1 more): typedintl check reads only JavaScript and TypeScript, so they were not checked. Remove "**/*.vue" from "include", or move their translation calls into .ts/.tsx modules.',
      '.svelte files are not supported (src/C.svelte): typedintl check reads only JavaScript and TypeScript, so they were not checked. Remove "**/*.svelte" from "include", or move their translation calls into .ts/.tsx modules.',
    ]);
    expect(result.stats.filesScanned).toBe(1);
  });
});
