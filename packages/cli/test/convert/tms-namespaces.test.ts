import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { languageFile } from "../../src/convert/namespaces/catalogs.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const FORMATS = ["po", "xliff", "json"] as const;

const main = (namespace: string, words: unknown): string =>
  languageFile(words, { main: true, namespace, specifier: `#locales/${namespace}` });
const other = (namespace: string, words: unknown): string =>
  languageFile(words, {
    main: false,
    namespace,
    specifier: `#locales/${namespace.replaceAll(".", "/")}`,
  });

/** A namespace-first app: a parent namespace, its child, and a locale-first sibling layout. */
function project(): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "app", imports: { "#locales/*": "./locales/*/en.ts" } }),
    "typedintl.config.json": JSON.stringify({
      locales: ["en", "de", "fr"],
      catalogs: "locales/{namespace}/{locale}.ts",
    }),
    "locales/checkout/en.ts": main("checkout", {
      title: "Checkout",
      items: "{count, plural, one {# item} other {# items}}",
      steps: ["Cart", "Pay"],
      nav: { back: "Back" },
    }),
    "locales/checkout/de.ts": other("checkout", {
      title: "Kasse",
      items: "{count, plural, one {# Artikel} other {# Artikel}}",
      steps: ["Korb", "Zahlen"],
      nav: { back: "Zurück" },
    }),
    "locales/checkout/payment/en.ts": main("checkout.payment", { card: "Card <b>{last4}</b>" }),
    "locales/checkout/payment/de.ts": other("checkout.payment", { card: "Karte <b>{last4}</b>" }),
  };
}

function makeIo(files: Record<string, string>) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const memory = createMemorySourceProvider(files);
  const io = {
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
    createProvider: () => memory,
  };
  return { io, stdout, stderr, memory };
}

const run = (io: ReturnType<typeof makeIo>["io"], args: string[]) => runCli(args, io);

describe("export and import on TypeScript namespace catalogs", () => {
  it.each(FORMATS)("a %s round trip leaves the language files byte for byte", async (format) => {
    const files = project();
    const { io, memory, stderr } = makeIo(files);
    expect(await run(io, ["export", "-f", format, "-l", "de", "--out", `de.${format}`])).toBe(0);
    expect(await run(io, ["import", "-f", format, "--in", `de.${format}`, "-l", "de"])).toBe(0);
    expect(stderr).toEqual([]);
    for (const file of ["locales/checkout/de.ts", "locales/checkout/payment/de.ts"]) {
      // oxlint-disable-next-line no-await-in-loop -- two files
      expect(await memory.readFile(file)).toBe(files[file]);
    }
  });

  it("exports every namespace below its path, the default locale as the source", async () => {
    const { io, memory } = makeIo(project());
    expect(await run(io, ["export", "-f", "po", "-l", "de", "--out", "de.po"])).toBe(0);
    const po = await memory.readFile("de.po");
    expect(po).toContain('#. source: Checkout\nmsgid "checkout.title"\nmsgstr "Kasse"');
    expect(po).toContain('msgid "checkout.steps.1"\nmsgstr "Zahlen"');
    expect(po).toContain('msgid "checkout.payment.card"\nmsgstr "Karte <b>{last4}</b>"');
  });

  it("creates a new locale's language files where the catalogs pattern puts them", async () => {
    const { io, memory, stdout } = makeIo(project());
    expect(await run(io, ["export", "-f", "xliff", "-l", "de", "--out", "de.xliff"])).toBe(0);
    const fr = (await memory.readFile("de.xliff"))
      .replace('target-language="de"', 'target-language="fr"')
      .replaceAll("Kasse", "Caisse");
    await memory.writeFile("fr.xliff", fr);
    expect(await run(io, ["import", "-f", "xliff", "--in", "fr.xliff", "-l", "fr"])).toBe(0);
    expect(stdout.slice(-2)).toEqual([
      "-> locales/checkout/fr.ts",
      "-> locales/checkout/payment/fr.ts",
    ]);
    const written = await memory.readFile("locales/checkout/fr.ts");
    expect(written).toContain('import type checkout from "#locales/checkout";');
    expect(written).toContain('title: "Caisse"');
    expect(written).toContain("} satisfies TranslationOf<typeof checkout>;");
    expect(written).not.toContain("card");
    expect(await memory.readFile("locales/checkout/payment/fr.ts")).toContain(
      'import type payment from "#locales/checkout/payment";',
    );
  });

  it("keeps an existing file's imports and comments, replacing only its words", async () => {
    const files = project();
    const kept = `// Reviewed by the German team.\n${files["locales/checkout/payment/de.ts"] ?? ""}`;
    const { io, memory } = makeIo({ ...files, "locales/checkout/payment/de.ts": kept });
    const json = JSON.stringify({ checkout: { payment: { card: "Karte {last4}" } } });
    await memory.writeFile("de.json", json);
    expect(await run(io, ["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(0);
    expect(await memory.readFile("locales/checkout/payment/de.ts")).toBe(
      kept.replace("Karte <b>{last4}</b>", "Karte {last4}"),
    );
  });

  it("writes one language file with --out, and reports keys no namespace holds", async () => {
    const { io, memory, stderr } = makeIo(project());
    await memory.writeFile("pay.json", JSON.stringify({ card: "Carte {last4}" }));
    const args = [
      "import",
      "-f",
      "json",
      "--in",
      "pay.json",
      "--out",
      "locales/checkout/payment/fr.ts",
    ];
    expect(await run(io, args)).toBe(0);
    expect(await memory.readFile("locales/checkout/payment/fr.ts")).toContain(
      'card: "Carte {last4}"',
    );

    await memory.writeFile("stray.json", JSON.stringify({ shop: { title: "Shop" } }));
    // Nothing placed: an error, not a silent success.
    expect(await run(io, ["import", "-f", "json", "--in", "stray.json", "-l", "fr"])).toBe(2);
    expect(stderr.at(-1)).toContain(
      "Nothing was imported: its one key is in no namespace of the project (shop.title)",
    );
  });

  it("exports and imports a single language file given by --in and --out", async () => {
    const files = project();
    const { io, memory } = makeIo(files);
    const args = [
      "export",
      "-f",
      "po",
      "-l",
      "de",
      "--in",
      "locales/checkout/payment/de.ts",
      "--source",
      "locales/checkout/payment/en.ts",
      "--out",
      "pay.po",
    ];
    expect(await run(io, args)).toBe(0);
    expect(await memory.readFile("pay.po")).toContain(
      '#. source: Card <b>{last4}</b>\nmsgid "card"',
    );
    const back = ["import", "--in", "pay.po", "--out", "locales/checkout/payment/de.ts"];
    expect(await run(io, back)).toBe(0);
    expect(await memory.readFile("locales/checkout/payment/de.ts")).toBe(
      files["locales/checkout/payment/de.ts"],
    );
  });

  it("refuses a locale that is not the file's, and --flat for language files", async () => {
    const { io, memory, stderr } = makeIo(project());
    expect(await run(io, ["export", "-l", "de", "--out", "de.po"])).toBe(0);
    expect(await run(io, ["import", "--in", "de.po", "-l", "fr"])).toBe(2);
    expect(stderr.at(-1)).toContain('translates into "de", not --locale "fr"');
    expect(await run(io, ["import", "--in", "de.po", "-l", "de", "--flat"])).toBe(2);
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(
      project()["locales/checkout/de.ts"],
    );
  });

  it("refuses --out into a language file of another locale than the one --in declares", async () => {
    const files = project();
    const { io, memory, stderr } = makeIo(files);
    const one = ["-l", "de", "--in", "locales/checkout/de.ts"];
    expect(await run(io, ["export", ...one, "--out", "de.po"])).toBe(0);
    const po = await memory.readFile("de.po");
    await memory.writeFile("fr.po", po.replace('"Language: de\\n"', '"Language: fr\\n"'));
    const into = ["import", "--in", "fr.po", "--out", "locales/checkout/de.ts"];
    expect(await run(io, into)).toBe(2);
    expect(stderr.at(-1)).toContain(
      'fr.po translates into "fr", not "de", the locale of locales/checkout/de.ts.',
    );
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);

    expect(await run(io, ["export", "-f", "xliff", ...one, "--out", "de.xlf"])).toBe(0);
    const xliff = await memory.readFile("de.xlf");
    await memory.writeFile("fr.xlf", xliff.replace('target-language="de"', 'target-language="fr"'));
    expect(await run(io, ["import", "--in", "fr.xlf", "--out", "locales/checkout/de.ts"])).toBe(2);
    expect(stderr.at(-1)).toContain('translates into "fr", not "de"');
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);
  });

  it("matches the declared locale without regard to case or _ and -", async () => {
    const files = project();
    const { io, memory } = makeIo(files);
    const upper = async (args: string[], file: string): Promise<void> => {
      expect(await run(io, ["export", "-l", "de", ...args, "--out", file])).toBe(0);
      const po = await memory.readFile(file);
      await memory.writeFile(file, po.replace('"Language: de\\n"', '"Language: DE\\n"'));
    };
    await upper([], "all.po");
    await upper(["--in", "locales/checkout/de.ts"], "one.po");
    expect(await run(io, ["import", "--in", "all.po", "-l", "de"])).toBe(0);
    expect(await run(io, ["import", "--in", "one.po", "--out", "locales/checkout/de.ts"])).toBe(0);
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);

    const config = { locales: ["en", "pt-BR"], catalogs: "locales/{namespace}/{locale}.ts" };
    await memory.writeFile("typedintl.config.json", JSON.stringify(config));
    await memory.writeFile(
      "pt.po",
      (await memory.readFile("all.po")).replace("Language: DE", "Language: pt_br"),
    );
    expect(await run(io, ["import", "--in", "pt.po", "-l", "pt-BR"])).toBe(0);
    expect(await memory.readFile("locales/checkout/pt-BR.ts")).toContain("Kasse");
  });

  it("takes a region of the locale for a language file or --locale with no region", async () => {
    const files = project();
    const { io, memory, stderr } = makeIo(files);
    const one = ["-l", "de", "--in", "locales/checkout/de.ts"];
    expect(await run(io, ["export", ...one, "--out", "de.po"])).toBe(0);
    const po = await memory.readFile("de.po");
    await memory.writeFile("de-de.po", po.replace('"Language: de\\n"', '"Language: de_DE\\n"'));
    expect(await run(io, ["import", "--in", "de-de.po", "--out", "locales/checkout/de.ts"])).toBe(
      0,
    );
    expect(await run(io, ["export", "-l", "de", "--out", "all.po"])).toBe(0);
    const all = await memory.readFile("all.po");
    await memory.writeFile("all-de.po", all.replace('"Language: de\\n"', '"Language: de_DE\\n"'));
    expect(await run(io, ["import", "--in", "all-de.po", "-l", "de"])).toBe(0);
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);
    // Another language, or a region the target does not name, is still refused.
    await memory.writeFile("fr-fr.po", po.replace('"Language: de\\n"', '"Language: fr_FR\\n"'));
    expect(await run(io, ["import", "--in", "fr-fr.po", "--out", "locales/checkout/de.ts"])).toBe(
      2,
    );
    expect(stderr.at(-1)).toContain('translates into "fr_FR", not "de"');
    const config = { locales: ["en", "pt-BR"], catalogs: "locales/{namespace}/{locale}.ts" };
    await memory.writeFile("typedintl.config.json", JSON.stringify(config));
    await memory.writeFile("pt-pt.po", po.replace('"Language: de\\n"', '"Language: pt_PT\\n"'));
    expect(await run(io, ["import", "--in", "pt-pt.po", "-l", "pt-BR"])).toBe(2);
    expect(stderr.at(-1)).toContain('translates into "pt_PT", not --locale "pt-BR"');
  });

  it("takes a script only into the language file written in it", async () => {
    const files = project();
    const { io, memory, stderr } = makeIo(files);
    await memory.writeFile(
      "typedintl.config.json",
      JSON.stringify({ locales: ["en", "zh"], catalogs: "locales/{namespace}/{locale}.ts" }),
    );
    await memory.writeFile("locales/checkout/zh.ts", files["locales/checkout/de.ts"] ?? "");
    expect(
      await run(io, ["export", "-l", "zh", "--in", "locales/checkout/zh.ts", "--out", "zh.po"]),
    ).toBe(0);
    const po = await memory.readFile("zh.po");
    const as = (tag: string): string =>
      po.replace(/"Language: [^\\]*\\n"/u, `"Language: ${tag}\\n"`);
    const into = ["--out", "locales/checkout/zh.ts"];
    await memory.writeFile("hant.po", as("zh_Hant_TW"));
    expect(await run(io, ["import", "--in", "hant.po", ...into])).toBe(2);
    expect(stderr.at(-1)).toContain('translates into "zh_Hant_TW", not "zh"');
    // A region alone implies a script too: Taiwan and Hong Kong write Traditional, mainland China Simplified.
    for (const tag of ["zh_TW", "zh_HK"]) {
      // oxlint-disable-next-line no-await-in-loop -- Each file is written, then imported, in order.
      await memory.writeFile("region.po", as(tag));
      // oxlint-disable-next-line no-await-in-loop -- Each file is written, then imported, in order.
      expect(await run(io, ["import", "--in", "region.po", ...into])).toBe(2);
      expect(stderr.at(-1)).toContain(`translates into "${tag}", not "zh"`);
    }
    for (const tag of ["zh_CN", "zh_Hans"]) {
      // oxlint-disable-next-line no-await-in-loop -- Each file is written, then imported, in order.
      await memory.writeFile("ok.po", as(tag));
      // oxlint-disable-next-line no-await-in-loop -- Each file is written, then imported, in order.
      expect(await run(io, ["import", "--in", "ok.po", ...into])).toBe(0);
    }
  });

  it("takes a region that keeps the language's script, and refuses one that changes it", async () => {
    const files = project();
    const { io, memory } = makeIo(files);
    await memory.writeFile(
      "typedintl.config.json",
      JSON.stringify({ locales: ["en", "de", "sr"], catalogs: "locales/{namespace}/{locale}.ts" }),
    );
    for (const [language, tag] of [
      ["de", "de_AT"],
      ["sr", "sr_RS"],
    ] as const) {
      const file = `locales/checkout/${language}.ts`;
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      await memory.writeFile(file, files["locales/checkout/de.ts"] ?? "");
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      expect(await run(io, ["export", "-l", language, "--in", file, "--out", "x.po"])).toBe(0);
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      const po = await memory.readFile("x.po");
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      await memory.writeFile("y.po", po.replace(/"Language: [^\\]*\\n"/u, `"Language: ${tag}\\n"`));
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      expect(await run(io, ["import", "--in", "y.po", "--out", file])).toBe(0);
    }
  });

  it("reads the format from the extension of --in, and of export's --out", async () => {
    const files = project();
    const { io, memory, stderr } = makeIo(files);
    for (const file of ["de.xliff", "de.xlf", "de.json", "de.po"]) {
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      expect(await run(io, ["export", "-l", "de", "--out", file])).toBe(0);
      // oxlint-disable-next-line no-await-in-loop -- Each file is exported, then imported, in order.
      expect(await run(io, ["import", "--in", file, "-l", "de"])).toBe(0);
    }
    expect(await memory.readFile("de.xlf")).toContain('<xliff version="1.2"');
    expect(await memory.readFile("de.json")).toMatch(/^\{/u);
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);

    await memory.writeFile("de.txt", await memory.readFile("de.po"));
    expect(await run(io, ["import", "--in", "de.txt", "-l", "de"])).toBe(2);
    expect(stderr.at(-1)).toContain(
      'Cannot tell the format of de.txt from its extension: pass --format "json" | "po" | "xliff".',
    );
    expect(await run(io, ["import", "-f", "po", "--in", "de.txt", "-l", "de"])).toBe(0);
  });
});

/** A locale-first app whose language files are written by hand. */
function handWritten(fr: string): Record<string, string> {
  return {
    "package.json": JSON.stringify({
      name: "app",
      imports: { "#locales/*": "./src/locales/en/*.ts" },
    }),
    "typedintl.config.json": JSON.stringify({
      locales: ["en", "fr", "de"],
      catalogs: "src/locales/{locale}/{namespace}.ts",
    }),
    "src/locales/shared.ts": 'export const shared = { legal: "Terms" };\n',
    "src/locales/en/checkout.ts": [
      'import { defineMessages } from "@typedintl/core";',
      "",
      "const en = {",
      "  // Button label",
      '  title: "Pay",',
      '  brand: "Acme",',
      '  items: "{count, plural, one {# item} other {# items}}",',
      '  total: "Total",',
      "};",
      "",
      "export default defineMessages(en);",
      "",
    ].join("\n"),
    "src/locales/fr/checkout.ts": fr,
  };
}

const FR = [
  'import type { TranslationOf } from "@typedintl/core";',
  'import type checkout from "#locales/checkout";',
  'import { shared } from "../shared";',
  "",
  'const BRAND = "Acme";',
  "",
  "export default {",
  "\t...shared,",
  "\t// Libellé du bouton",
  "\ttitle: 'Payer',",
  "\tbrand: BRAND,",
  '\titems: "{count, plural, one {# article} other {# articles}}", // pluriel',
  "} satisfies TranslationOf<typeof checkout>;",
  "",
].join("\n");

const FR_PO = [
  'msgid ""',
  'msgstr ""',
  '"Language: fr\\n"',
  "",
  "#, fuzzy",
  'msgid "checkout.items"',
  'msgstr "{count, plural, one {# objet} other {# objets}}"',
  "",
  'msgid "checkout.title"',
  'msgstr "Payer l\'addition"',
  "",
  'msgid "checkout.brand"',
  'msgstr "Acme"',
  "",
  'msgid "checkout.total"',
  'msgstr "Total TTC"',
  "",
].join("\n");

describe("import merges into hand-written language files", () => {
  it("replaces only the changed literals and adds missing keys, keeping the rest", async () => {
    const { io, memory, stderr } = makeIo(handWritten(FR));
    await memory.writeFile("fr.po", FR_PO);
    expect(await run(io, ["import", "--in", "fr.po", "-l", "fr"])).toBe(0);
    // The fuzzy entry is skipped and its translation stays; the constant and the spread stay; the
    // file's quotes, tabs and comments stay.
    expect(await memory.readFile("src/locales/fr/checkout.ts")).toBe(
      FR.replace("'Payer'", "'Payer l\\'addition'").replace(
        "// pluriel\n",
        "// pluriel\n\ttotal: 'Total TTC',\n",
      ),
    );
    expect(stderr.join("\n")).toContain("fuzzy");
  });

  it("follows defineMessages(en) to the object of its const", async () => {
    const files = handWritten(FR);
    const { io, memory } = makeIo(files);
    await memory.writeFile("en.json", JSON.stringify({ checkout: { total: "Grand total" } }));
    expect(await run(io, ["import", "-f", "json", "--in", "en.json", "-l", "en"])).toBe(0);
    expect(await memory.readFile("src/locales/en/checkout.ts")).toBe(
      (files["src/locales/en/checkout.ts"] ?? "").replace('"Total"', '"Grand total"'),
    );
  });

  it("a re-import of an unchanged export writes nothing", async () => {
    const { io, memory, stdout } = makeIo(handWritten(FR));
    expect(await run(io, ["export", "-f", "json", "-l", "fr", "--out", "fr.json"])).toBe(0);
    expect(await run(io, ["import", "-f", "json", "--in", "fr.json", "-l", "fr"])).toBe(0);
    expect(stdout.at(-1)).toBe("The language files already hold these translations.");
    expect(await memory.readFile("src/locales/fr/checkout.ts")).toBe(FR);
  });

  it("refuses to replace a value that is no literal, and writes nothing", async () => {
    const { io, memory, stderr } = makeIo(handWritten(FR));
    await memory.writeFile("fr.json", JSON.stringify({ checkout: { brand: "Acme SA" } }));
    expect(await run(io, ["import", "-f", "json", "--in", "fr.json", "-l", "fr"])).toBe(2);
    expect(stderr.at(-1)).toContain(
      'Cannot import into src/locales/fr/checkout.ts: "brand" is written as a constant, not as a text',
    );
    expect(await memory.readFile("src/locales/fr/checkout.ts")).toBe(FR);
  });

  it.each([
    [`${FR}\nexport const = ;\n`, "src/locales/fr/checkout.ts does not parse"],
    [
      'import { words } from "./words";\nexport default words;\n',
      "Cannot find the words of src/locales/fr/checkout.ts",
    ],
  ])("refuses a file it cannot merge into, and never overwrites it (%#)", async (broken, error) => {
    const { io, memory, stderr } = makeIo(handWritten(broken));
    await memory.writeFile("fr.json", JSON.stringify({ checkout: { title: "Payer" } }));
    expect(await run(io, ["import", "-f", "json", "--in", "fr.json", "-l", "fr"])).toBe(2);
    expect(stderr.at(-1)).toContain(error);
    expect(await memory.readFile("src/locales/fr/checkout.ts")).toBe(broken);
  });

  it("refuses a key that a spread of an import later in the object may override", async () => {
    const late = FR.replace("\t...shared,\n", "").replace("\titems:", "\t...shared,\n\titems:");
    const { io, memory, stderr } = makeIo(handWritten(late));
    await memory.writeFile("fr.json", JSON.stringify({ checkout: { title: "Régler" } }));
    expect(await run(io, ["import", "-f", "json", "--in", "fr.json", "-l", "fr"])).toBe(2);
    expect(stderr.at(-1)).toContain(
      '"title" is followed by a spread that supplies (or may supply) it, which wins at runtime',
    );
    expect(await memory.readFile("src/locales/fr/checkout.ts")).toBe(late);
  });

  it("export warns about values it cannot read without running the module", async () => {
    const { io, memory, stderr } = makeIo(handWritten(FR));
    expect(await run(io, ["export", "-f", "json", "-l", "fr", "--out", "fr.json"])).toBe(0);
    expect(stderr.at(-1)).toContain(
      "warning: 1 values cannot be read without running their module, so they are not exported: src/locales/fr/checkout.ts:8:5",
    );
    expect(JSON.parse(await memory.readFile("fr.json"))).toEqual({
      checkout: {
        title: "Payer",
        brand: "Acme",
        items: "{count, plural, one {# article} other {# articles}}",
      },
    });
  });

  it("exports a declared locale without files as untranslated source keys", async () => {
    const files = handWritten(FR);
    const { io, memory, stderr } = makeIo(files);
    expect(await run(io, ["export", "-l", "de", "--out", "de.po"])).toBe(0);
    const po = await memory.readFile("de.po");
    expect(po).toContain('#. source: Total\nmsgid "checkout.total"\nmsgstr ""');
    expect(await run(io, ["export", "-l", "es", "--out", "es.po"])).toBe(2);
    expect(stderr.at(-1)).toContain('"es" is not one of the config\'s "locales" (en, fr, de)');
  });

  it("refuses to create a JavaScript language file for a language other than the main one", async () => {
    const { io, memory, stderr } = makeIo({
      "package.json": JSON.stringify({ name: "app", type: "module" }),
      "typedintl.config.json": JSON.stringify({
        locales: ["en", "de"],
        catalogs: "locales/{locale}/{namespace}.js",
      }),
      "locales/en/common.js":
        'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ hi: "Hi" });\n',
    });
    await memory.writeFile("de.json", JSON.stringify({ common: { hi: "Hallo" } }));
    expect(await run(io, ["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(2);
    expect(stderr.at(-1)).toContain("locales/de/common.js would be a new JavaScript language file");
    await expect(memory.readFile("locales/de/common.js")).rejects.toThrow(/not found/u);
  });
});
