/**
 * `typedintl check` with regional locales: `de-CH` is sparse on purpose, as at run time, where its
 * BCP 47 parents (`de`) load with it. A key it lacks is missing only when no parent has it either.
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import { catalogModule } from "../helpers/catalog-module.js";

const CONFIG: CliConfigInput = {
  defaultLocale: "en",
  locales: ["en", "de", "de-CH"],
  syntax: "icu",
  catalogs: "locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
  workers: false,
  rules: { "unused-key": "off" },
};

const ts = (words: Record<string, unknown>): string => catalogModule(words, 2);

const missing = async (files: Record<string, string>, config: CliConfigInput = CONFIG) => {
  const result = await checkProject(createMemorySourceProvider(files), config);
  return result.diagnostics
    .filter((d) => d.rule === "missing-key")
    .map((d) => ({ locale: d.locale, key: d.key, file: d.file, message: d.message }));
};

describe("missing keys of a regional locale", () => {
  it("reports nothing a parent locale has: a key, or a whole namespace", async () => {
    expect(
      await missing({
        "locales/en/checkout.ts": ts({ title: "Checkout", total: "Total" }),
        "locales/de/checkout.ts": ts({ title: "Kasse", total: "Summe" }),
        "locales/de-CH/checkout.ts": ts({ title: "Chasse" }),
        "locales/en/errors.ts": ts({ required: "Required" }),
        "locales/de/errors.ts": ts({ required: "Pflichtfeld" }),
      }),
    ).toEqual([]);
  });

  it("reports a key no locale of the chain but the default has, at the regional locale's file", async () => {
    expect(
      await missing({
        "locales/en/legal.ts": ts({ terms: "Terms", privacy: "Privacy" }),
        "locales/de/legal.ts": ts({ terms: "AGB" }),
        "locales/de-CH/legal.ts": ts({ terms: "AGB (CH)" }),
        "locales/en/faq.ts": ts({ question: "Why?" }),
      }),
    ).toEqual([
      {
        locale: "de",
        key: "faq.question",
        file: "locales/de/faq.ts",
        message:
          'Missing key "faq.question" in locale "de" (present in "en"). There is no "de" file for namespace "faq".',
      },
      {
        locale: "de",
        key: "legal.privacy",
        file: "locales/de/legal.ts",
        message: 'Missing key "legal.privacy" in locale "de" (present in "en").',
      },
      {
        locale: "de-CH",
        key: "faq.question",
        file: "locales/de-CH/faq.ts",
        message:
          'Missing key "faq.question" in locale "de-CH" (present in "en"), and in its parent locale "de". There is no "de-CH" file for namespace "faq".',
      },
      {
        locale: "de-CH",
        key: "legal.privacy",
        file: "locales/de-CH/legal.ts",
        message:
          'Missing key "legal.privacy" in locale "de-CH" (present in "en"), and in its parent locale "de".',
      },
    ]);
  });

  it("lands on the regional locale's file, so overrides can turn it off there", async () => {
    expect(
      await missing(
        {
          "locales/en/legal.ts": ts({ terms: "Terms", privacy: "Privacy" }),
          "locales/de/legal.ts": ts({ terms: "AGB" }),
          "locales/de-CH/legal.ts": ts({ terms: "AGB (CH)" }),
        },
        {
          ...CONFIG,
          overrides: [{ files: ["locales/de-CH/**"], rules: { "missing-key": "off" } }],
        },
      ),
    ).toEqual([
      {
        locale: "de",
        key: "legal.privacy",
        file: "locales/de/legal.ts",
        message: 'Missing key "legal.privacy" in locale "de" (present in "en").',
      },
    ]);
  });

  it("still reports what a plain (not regional) locale lacks", async () => {
    expect(
      await missing(
        {
          "locales/en.ts": ts({ a: "A", b: "B" }),
          "locales/de.ts": ts({ a: "A" }),
          "locales/fr.ts": ts({ a: "A", b: "B" }),
        },
        { ...CONFIG, locales: ["en", "de", "fr"], catalogs: "locales/{locale}.ts" },
      ),
    ).toEqual([
      {
        locale: "de",
        key: "b",
        file: "locales/de.ts",
        message: 'Missing key "b" in locale "de" (present in "en").',
      },
    ]);
  });
});
