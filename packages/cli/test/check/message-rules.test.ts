/**
 * `empty-message`, `plural-invalid-category`, `count-without-plural` and `plural-parity`, per locale
 * (en, de, ru, ar, th, ja), over TypeScript catalog modules and namespace modules,
 * with and without scan workers.
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { CheckResult } from "../../src/types.js";

const LOCALES = ["en", "de", "ru", "ar", "th", "ja"];

type Catalogs = Record<string, Record<string, string>>;

function run(
  catalogs: Catalogs,
  keys: readonly string[],
  options: Record<string, unknown> = {},
): Promise<CheckResult> {
  const files: Record<string, string> = {
    "src/app.ts": keys.map((key) => `t("${key}", { count: 1, max: 1, n: 1 });`).join("\n"),
  };
  for (const [locale, messages] of Object.entries(catalogs)) {
    files[`locales/${locale}.ts`] = `export default ${JSON.stringify(messages)};\n`;
  }
  return checkProject(createMemorySourceProvider(files), {
    catalogs: "locales/{locale}.ts",
    defaultLocale: "en",
    locales: Object.keys(catalogs),
    workers: false,
    ...options,
  });
}

const ON = { rules: { "count-without-plural": "warning" } };

const sites = (result: CheckResult, rule: string): string[] =>
  result.diagnostics
    .filter((d) => d.rule === rule)
    .map((d) => `${d.locale}:${d.key}`)
    .toSorted();

const severities = (result: CheckResult, rule: string): string[] => [
  ...new Set(result.diagnostics.filter((d) => d.rule === rule).map((d) => d.severity)),
];

describe("empty-message", () => {
  it("reports an empty or whitespace-only translation in any locale", async () => {
    const catalogs: Catalogs = {};
    for (const locale of LOCALES) {
      catalogs[locale] = { empty: "", blank: " \t\n", ok: "Fine" };
    }
    const result = await run(catalogs, ["empty", "blank", "ok"]);
    expect(sites(result, "empty-message")).toEqual(
      LOCALES.flatMap((locale) => [`${locale}:blank`, `${locale}:empty`]).toSorted(),
    );
    expect(severities(result, "empty-message")).toEqual(["warning"]);
  });

  it("reports only the locale that is empty, and honours rules: off", async () => {
    const catalogs = { en: { a: "A" }, de: { a: "" }, ar: { a: "ا" } };
    expect(sites(await run(catalogs, ["a"]), "empty-message")).toEqual(["de:a"]);
    const off = await run(catalogs, ["a"], { rules: { "empty-message": "off" } });
    expect(sites(off, "empty-message")).toEqual([]);
  });

  it("applies to the simple and i18next syntaxes too", async () => {
    const results = await Promise.all(
      ["simple", "i18next"].map((syntax) =>
        run({ en: { a: "A" }, th: { a: "  " } }, ["a"], { syntax }),
      ),
    );
    for (const result of results) expect(sites(result, "empty-message")).toEqual(["th:a"]);
  });

  it("does not flag non-blank text, a lone placeholder or an ICU plural", async () => {
    const result = await run(
      {
        en: { a: "{x}", b: ".", c: "{count, plural, other {}}" },
      },
      ["a", "b", "c"],
    );
    expect(sites(result, "empty-message")).toEqual([]);
  });

  it("is a warning, so an app's intentional empty translation does not fail check", async () => {
    const result = await run({ en: { a: "A", suffix: "" }, de: { a: "A", suffix: "" } }, ["a"]);
    expect(sites(result, "empty-message")).toEqual(["de:suffix", "en:suffix"]);
    expect(severities(result, "empty-message")).toEqual(["warning"]);
    expect(result.passed).toBe(true);
    const strict = await run({ en: { a: "" } }, ["a"], { rules: { "empty-message": "error" } });
    expect(strict.passed).toBe(false);
  });

  it("reads TypeScript catalog modules", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": 'export default { a: "A", b: "" } as const;',
        "locales/ru.ts": 'export default { a: "", b: "Б" } as const;',
        "src/app.ts": 't("a"); t("b");',
      }),
      {
        catalogs: "locales/{locale}.ts",
        defaultLocale: "en",
        locales: ["en", "ru"],
        workers: false,
      },
    );
    expect(sites(result, "empty-message")).toEqual(["en:b", "ru:a"]);
  });

  it("reads namespace modules", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/locales/home/en.ts":
          'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ title: "Home", sub: "" });',
        "src/locales/home/de.ts":
          'import type { TranslationOf } from "@typedintl/core";\nimport type home from "#locales/home";\nexport default { title: " ", sub: "x" } satisfies TranslationOf<typeof home>;',
        "src/app.ts":
          'import home from "#locales/home";\nconst t = useTranslations(home);\nt("title"); t("sub");',
      }),
      {
        catalogs: "src/locales/{namespace}/{locale}.ts",
        defaultLocale: "en",
        locales: ["en", "de"],
        workers: false,
      },
    );
    expect(sites(result, "empty-message")).toEqual(["de:home.title", "en:home.sub"]);
  });
});

const pluralOf = (cases: string): Catalogs => ({
  en: { k: `{count, plural, ${cases}}` },
});

describe("plural-invalid-category", () => {
  it("flags a category the locale does not have", async () => {
    const cases = "zero {none} one {# x} two {# x} few {# x} many {# x} other {# x}";
    const result = await run(
      {
        en: { k: `{count, plural, ${cases}}` },
        de: { k: `{count, plural, ${cases}}` },
        ru: { k: `{count, plural, ${cases}}` },
        ar: { k: `{count, plural, ${cases}}` },
        th: { k: `{count, plural, ${cases}}` },
        ja: { k: `{count, plural, ${cases}}` },
      },
      ["k"],
    );
    const message = (locale: string): string =>
      result.diagnostics.find((d) => d.rule === "plural-invalid-category" && d.locale === locale)
        ?.message ?? "";
    // Only the categories each locale defines are accepted.
    expect(sites(result, "plural-invalid-category")).toEqual([
      "de:k",
      "en:k",
      "ja:k",
      "ru:k",
      "th:k",
    ]);
    expect(message("en")).toContain("'zero', 'two', 'few', 'many'");
    expect(message("de")).toContain("'zero', 'two', 'few', 'many'");
    expect(message("ru")).toContain("'zero', 'two'");
    expect(message("ja")).toContain("'zero', 'one', 'two', 'few', 'many'");
    expect(message("th")).toContain("'zero', 'one', 'two', 'few', 'many'");
    expect(severities(result, "plural-invalid-category")).toEqual(["warning"]);
  });

  it("is a warning, so a branch the runtime's plural data has dropped does not fail check", async () => {
    // Hebrew `many`: CLDR dropped it, and the ICU of Node 22.13 and later no longer picks it.
    const result = await run(
      {
        en: { k: "{count, plural, one {# file} other {# files}}" },
        he: { k: "{count, plural, one {קובץ} two {# קבצים} many {# קבצים} other {# קבצים}}" },
      },
      ["k"],
    );
    expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(result.passed).toBe(true);
    const zero = await run(pluralOf("zero {none} one {# x} other {# x}"), ["k"]);
    expect(severities(zero, "plural-invalid-category")).toEqual(["warning"]);
    expect(zero.passed).toBe(true);
  });

  it("accepts every category Arabic defines", async () => {
    const result = await run(
      {
        en: { k: "{count, plural, one {# x} other {# x}}" },
        ar: {
          k: "{count, plural, zero {a} one {b} two {c} few {d} many {e} other {f}}",
        },
      },
      ["k"],
    );
    expect(sites(result, "plural-invalid-category")).toEqual([]);
  });

  it("always allows explicit =N selectors", async () => {
    const result = await run(
      {
        ...pluralOf("=0 {none} =1 {one} =42 {answer} one {# x} other {# x}"),
        ja: { k: "{count, plural, =0 {なし} =1 {1個} other {#個}}" },
        th: { k: "{count, plural, =0 {ไม่มี} other {#}}" },
      },
      ["k"],
    );
    expect(sites(result, "plural-invalid-category")).toEqual([]);
  });

  it("checks selectordinal against the ordinal categories", async () => {
    // Russian and Japanese ordinals only have `other`; English has one, two, few, other.
    const result = await run(
      {
        en: { k: "{n, selectordinal, one {#st} two {#nd} few {#rd} many {#} other {#th}}" },
        ru: { k: "{n, selectordinal, one {#-й} other {#-й}}" },
        ja: { k: "{n, selectordinal, other {#番目}}" },
      },
      ["k"],
    );
    expect(sites(result, "plural-invalid-category")).toEqual(["en:k", "ru:k"]);
  });

  it("does not fire on i18next suffixes, and can be turned off", async () => {
    const i18next = await run({ en: { k_zero: "none", k_one: "one", k_other: "many" } }, ["k"], {
      syntax: "i18next",
    });
    expect(sites(i18next, "plural-invalid-category")).toEqual([]);
    const off = await run(pluralOf("few {x} other {y}"), ["k"], {
      rules: { "plural-invalid-category": "off" },
    });
    expect(sites(off, "plural-invalid-category")).toEqual([]);
  });

  it("keeps plural-completeness for the opposite direction", async () => {
    const result = await run(
      {
        en: { k: "{count, plural, one {a} other {b}}" },
        ar: { k: "{count, plural, one {a} other {b}}" },
      },
      ["k"],
    );
    expect(sites(result, "plural-completeness")).toEqual(["ar:k"]);
    expect(sites(result, "plural-invalid-category")).toEqual([]);
  });
});

const bare = async (message: string, locales = LOCALES): Promise<string[]> => {
  const catalogs: Catalogs = {};
  for (const locale of locales) catalogs[locale] = { k: message };
  return sites(await run(catalogs, ["k"], ON), "count-without-plural");
};

describe("count-without-plural", () => {
  it("warns in locales with plural forms, not in en-less single-category ones", async () => {
    expect(await bare("Up to {max} characters")).toEqual(["ar:k", "de:k", "en:k", "ru:k"]);
    expect(await bare("{count} items")).toEqual(["ar:k", "de:k", "en:k", "ru:k"]);
    expect(await bare("{total, number} files, {itemCount} left")).toEqual([
      "ar:k",
      "de:k",
      "en:k",
      "ru:k",
    ]);
  });

  it("is off by default, and a warning once enabled", async () => {
    const off = await run({ en: { k: "{count} items" } }, ["k"]);
    expect(sites(off, "count-without-plural")).toEqual([]);
    const on = await run({ en: { k: "{count} items" } }, ["k"], ON);
    expect(severities(on, "count-without-plural")).toEqual(["warning"]);
    expect(on.passed).toBe(true);
    const error = await run({ en: { k: "{count} items" } }, ["k"], {
      rules: { "count-without-plural": "error" },
    });
    expect(error.passed).toBe(false);
  });

  it("skips units, qualifiers, account-like names and plural branches", async () => {
    const messages = [
      "{total} MB",
      "{max} USD",
      "{n}x",
      "{count} more",
      "{count} or less",
      "{count} found",
      "{count} done",
      "{count} failed",
      "{count} active",
      "{count} off",
      "{account} accounts",
      "{discount} off today",
      "{count, plural, one {one item} other {{n} items}}",
      "{kind, plural, one {{count} item} other {{count} items}}",
    ];
    const found = await Promise.all(messages.map((message) => bare(message, ["en"])));
    expect(found).toEqual(messages.map(() => []));
  });

  it("skips an argument the default locale pluralises (plural-parity's)", async () => {
    const result = await run(
      {
        en: { k: "{count, plural, one {# item} other {# items}}" },
        de: { k: "{count} Artikel" },
      },
      ["k"],
      ON,
    );
    expect(sites(result, "count-without-plural")).toEqual([]);
    expect(sites(result, "plural-parity")).toEqual(["de:k"]);
  });

  it("is not computed or reported when off", async () => {
    const result = await run({ en: { k: "{count} items" } }, ["k"], {
      rules: { "count-without-plural": "off" },
    });
    expect(sites(result, "count-without-plural")).toEqual([]);
  });

  it("names an argument by the documented heuristic only", async () => {
    const names = ["count", "max", "min", "total", "n", "num", "itemCount"];
    const found = await Promise.all(
      names
        .flatMap((name) => [`{${name}} things`, `{${name}, number} things`])
        .map((m) => bare(m, ["en"])),
    );
    expect(found).toEqual(found.map(() => ["en:k"]));
    // Other names, formats with a style, and a word that is not beside the number.
    expect(await bare("{size} things", ["en"])).toEqual([]);
    expect(await bare("{count, number, percent} things", ["en"])).toEqual([]);
    expect(await bare("Count: {count}", ["en"])).toEqual([]);
    expect(await bare("Page {n}", ["en"])).toEqual([]);
    expect(await bare("{count}.", ["en"])).toEqual([]);
    expect(await bare("Total: {total} - done", ["en"])).toEqual([]);
  });

  it("skips a joiner between two values and an argument that has a plural", async () => {
    expect(await bare("{n} of {total}", ["en"])).toEqual([]);
    expect(await bare("{n} and {max}", ["en"])).toEqual([]);
    expect(
      await bare("{count, plural, one {# item} other {# items}} ({count} total items)", ["en"]),
    ).toEqual([]);
    expect(await bare("{count, plural, one {one item} other {{count} items}}", ["en"])).toEqual([]);
  });

  it("reads inside tags and select branches", async () => {
    expect(await bare("<b>{count} items</b>", ["en"])).toEqual(["en:k"]);
    expect(await bare("{kind, select, a {{count} items} other {none}}", ["en"])).toEqual(["en:k"]);
  });

  it("does not fire in the simple or i18next syntax", async () => {
    const result = await run({ en: { k: "{count} items" } }, ["k"], { syntax: "simple" });
    expect(sites(result, "count-without-plural")).toEqual([]);
  });

  // A real app's catalogs with the rule on: the words after a count that never inflect.
  it("skips English participles, adjectives, prepositions and percent after a count", async () => {
    const messages = [
      "{count} outdated",
      "{count} missing",
      "{count} trialing",
      "{count} unpaid",
      "{count} paused",
      "{count} in stock",
      "{count} new",
      "{max, number} selected, the most one change gives",
      "{count, number} skipped: {reason}",
      "{done} of {total} uploaded",
      "{completed} of {total} complete",
      "from {min, number} to {max, number} percent",
      "drafts up to {max, number} at a time",
      "{count} minutes",
    ];
    const found = await Promise.all(messages.map((message) => bare(message, ["en"])));
    expect(found).toEqual(messages.map(() => []));
    // A counted noun still is one, as the app's own character-count test reads it.
    const nouns = [
      "Use {max} characters or fewer.",
      "Use {max, number} characters or fewer.",
      "Add up to {max, number} tax IDs.",
      "Your access to {count} courses ends soon",
    ];
    const counted = await Promise.all(nouns.map((message) => bare(message, ["en"])));
    expect(counted).toEqual(nouns.map(() => ["en:k"]));
    expect(
      await bare(
        "{max, plural, one {Use # character or fewer.} other {Use # characters or fewer.}}",
        ["en"],
      ),
    ).toEqual([]);
  });

  it("reads -ing and -ed nouns as nouns, not participles", async () => {
    const nouns = [
      "{count} warning",
      "{count} meeting",
      "{count} building",
      "{count} booking",
      "{count} string",
      "{count} wedding",
      "{count} hundred",
      "{count} recording",
      "{count} setting",
    ];
    const found = await Promise.all(nouns.map((message) => bare(message, ["en"])));
    expect(found).toEqual(nouns.map(() => ["en:k"]));
  });

  it("reads -ed and -ing as a participle in English only", async () => {
    const dutch = await run({ nl: { k: "{count} bestelling" } }, ["k"], {
      ...ON,
      defaultLocale: "nl",
    });
    expect(sites(dutch, "count-without-plural")).toEqual(["nl:k"]);
  });

  it("reports a translation only where its default message prints a counted noun", async () => {
    const run3 = async (en: string, de: string, fr: string): Promise<string[]> =>
      sites(
        await run({ en: { k: en }, de: { k: de }, fr: { k: fr } }, ["k"], ON),
        "count-without-plural",
      );
    expect(await run3("{count} selected", "{count} ausgewählt", "{count} sélectionnés")).toEqual(
      [],
    );
    expect(
      await run3(
        "Enter {min, number} or more.",
        "Geben Sie {min, number} oder mehr ein.",
        "Saisissez {min, number} ou plus.",
      ),
    ).toEqual([]);
    expect(await run3("Files: {count}", "{count} Dateien", "{count} fichiers")).toEqual([]);
    expect(await run3("{count} files", "{count} Dateien", "{count} fichiers")).toEqual([
      "de:k",
      "en:k",
      "fr:k",
    ]);
    // With no default message to follow, a translation is read on its own.
    const alone = await run({ en: { other: "x" }, de: { k: "{count} Dateien" } }, ["k"], ON);
    expect(sites(alone, "count-without-plural")).toEqual(["de:k"]);
  });
});

const parity = async (en: string, translation: string, locales = LOCALES): Promise<string[]> => {
  const catalogs: Catalogs = { en: { k: en } };
  for (const locale of locales) if (locale !== "en") catalogs[locale] = { k: translation };
  return sites(await run(catalogs, ["k"]), "plural-parity");
};

describe("plural-parity", () => {
  const EN = "{count, plural, one {# item} other {# items}}";

  it("reports a locale with plural forms that prints the count plainly", async () => {
    expect(await parity(EN, "{count} Artikel")).toEqual(["ar:k", "de:k", "ru:k"]);
  });

  it("allows a plain {count} where the locale only has `other` (th, ja)", async () => {
    expect(await parity(EN, "{count} รายการ", ["en", "th"])).toEqual([]);
    expect(await parity(EN, "{count}個", ["en", "ja"])).toEqual([]);
    expect(await parity(EN, "{count, number}件", ["en", "ja", "th"])).toEqual([]);
  });

  it("passes when the translation uses plural on the same argument", async () => {
    expect(
      await parity(EN, "{count, plural, one {# Artikel} other {# Artikel}}", ["en", "de"]),
    ).toEqual([]);
    expect(
      await parity(EN, "{count, plural, one {#} few {#} many {#} other {#}}", ["en", "ru"]),
    ).toEqual([]);
  });

  it("reports a plural on another argument, or a select", async () => {
    expect(
      await parity("{a, plural, one {x} other {y}} {b}", "{a} Artikel, {b, plural, other {z}}", [
        "en",
        "de",
      ]),
    ).toEqual(["de:k"]);
  });

  it("reads the English qualifiers after a count in English only", async () => {
    const en = "{count, plural, one {# minute} other {# minutes}}";
    expect(await parity(en, "{count} minutes", ["en", "fr"])).toEqual(["fr:k"]);
    const words = ["new", "open", "total", "due", "complete", "seconds", "hours"];
    const found = await Promise.all(
      words.map((word) => parity(EN, `{count} ${word}`, ["en", "fr"])),
    );
    expect(found).toEqual(words.map(() => ["fr:k"]));
  });

  it("covers selectordinal, whose only-other locales are exempt (ru, ja)", async () => {
    const en = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    expect(await parity(en, "{n}e", ["en", "fr"])).toEqual(["fr:k"]);
    expect(await parity(en, "{n}", ["en", "ru", "ja", "th"])).toEqual([]);
    expect(await parity(en, "{n}.", ["en", "de", "ar"])).toEqual([]);
  });

  it("only reports a value printed next to a word", async () => {
    expect(await parity(EN, "Элементов: {count}", ["en", "ru"])).toEqual([]);
    expect(await parity(EN, "Artikel, {count}", ["en", "de"])).toEqual([]);
    expect(await parity(EN, "Artikel {count}", ["en", "de"])).toEqual(["de:k"]);
    expect(await parity(EN, "{count} МБ", ["en", "ru"])).toEqual(["ru:k"]);
    expect(await parity(EN, "{count} MB", ["en", "ru"])).toEqual([]);
  });

  it("ignores locale codes the runtime has no plural data for (jp, cn)", async () => {
    expect(await parity(EN, "{count} 個", ["en", "jp", "cn"])).toEqual([]);
    const invalid = await run(
      {
        en: { k: "{count, plural, one {a} other {b}}" },
        jp: { k: "{count, plural, few {a} other {b}}" },
      },
      ["k"],
    );
    expect(sites(invalid, "plural-invalid-category")).toEqual([]);
  });

  it("finds a plural nested in a tag or branch", async () => {
    const en = "<b>{count, plural, one {# item} other {# items}}</b>";
    expect(await parity(en, "<b>{count} Artikel</b>", ["en", "de"])).toEqual(["de:k"]);
  });

  it("leaves a dropped argument to icu-parity, and ignores a default locale without plurals", async () => {
    const dropped = await run({ en: { k: EN }, de: { k: "Artikel" } }, ["k"]);
    expect(sites(dropped, "plural-parity")).toEqual([]);
    expect(sites(dropped, "icu-parity")).toEqual(["de:k"]);
    expect(await parity("{count} items", "{count} Artikel", ["en", "de"])).toEqual([]);
  });

  it("can be raised to an error", async () => {
    const catalogs = { en: { k: EN }, de: { k: "{count} Artikel" } };
    const strict = await run(catalogs, ["k"], { rules: { "plural-parity": "error" } });
    expect(severities(strict, "plural-parity")).toEqual(["error"]);
    expect(strict.passed).toBe(false);
  });

  it("is a warning by default, so a noun with one form for every count does not fail check", async () => {
    // German `Fehler` is the same for 1 and 2: the plain count is right, and only a reader knows.
    const result = await run({ en: { k: EN }, de: { k: "{count} Fehler" } }, ["k"]);
    expect(severities(result, "plural-parity")).toEqual(["warning"]);
    expect(result.passed).toBe(true);
  });

  it("skips languages whose nouns stay singular after a number (tr, hu)", async () => {
    expect(await parity(EN, "{count} dosya seçildi", ["en", "tr"])).toEqual([]);
    expect(await parity(EN, "{count} fájl kiválasztva", ["en", "hu"])).toEqual([]);
    expect(await parity(EN, "{count} Artikel", ["en", "tr-TR", "hu-HU", "de"])).toEqual(["de:k"]);
  });

  it("reads an ordinal indicator (º, ª) as part of the number, not a word", async () => {
    const en = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    expect(await parity(en, "{n}º", ["en", "it"])).toEqual([]);
    expect(await parity(en, "{n}ª posizione", ["en", "it"])).toEqual([]);
    expect(await parity(en, "{n} posizione", ["en", "it"])).toEqual(["it:k"]);
  });

  it("works with scan workers, as `typedintl check` runs", async () => {
    const result = await run({ en: { k: EN }, de: { k: "{count} Artikel" } }, ["k"], {
      workers: undefined,
    });
    expect(sites(result, "plural-parity")).toEqual(["de:k"]);
  });
});
