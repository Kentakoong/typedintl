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
    expect(await run(io, ["import", "-f", "json", "--in", "stray.json", "-l", "fr"])).toBe(0);
    expect(stderr.at(-1)).toContain("1 keys are in no namespace of the project (shop.title)");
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
});
