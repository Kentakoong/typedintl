import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultWords } from "../../src/core/index.js";
import checkout from "../fixtures/namespaces/checkout/en.js";

// The README's answer to "this namespace's words in one locale, from Node tooling": `defaultWords`
// for the main language, `import()` of any other language's file (a plain object) for the rest.

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const DE = {
  title: "Kasse",
  total: "Summe: {amount}",
  items_other: "{count} Artikel",
  payment: {
    card: { label: "Kartennummer", expired: "Vor {days} Tagen abgelaufen" },
  },
};

/** Runs `source` as a script of plain Node (no loader, no plugin, no test runner) and parses its output. */
function inNode(source: string): unknown {
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", source], {
    encoding: "utf8",
  });
  return JSON.parse(out);
}

describe("reading one locale's words of a namespace in tooling", () => {
  it("the main language's words are defaultWords(namespace)", () => {
    expect(defaultWords(checkout).title).toBe("Checkout");
    expect(defaultWords(checkout).payment.card.expired).toBe("Expired {days} days ago");
  });

  it("another language's file imports as its plain words", async () => {
    const { default: de } = await import("../fixtures/namespaces/checkout/de.js");
    expect(de).toEqual(DE);
    expect(Object.getPrototypeOf(de)).toBe(Object.prototype);
  });

  it("works in plain Node, with no plugin and no loader: a .ts file and a JSON file", () => {
    const de = pathToFileURL(here("../fixtures/namespaces/checkout/de.ts")).href;
    const fr = pathToFileURL(here("../fixtures/language-files/fr.json")).href;
    const words = inNode(`
      const { default: de } = await import(${JSON.stringify(de)});
      const { default: fr } = await import(${JSON.stringify(fr)}, { with: { type: "json" } });
      console.log(JSON.stringify({ de, fr: fr.title }));
    `);
    expect(words).toEqual({ de: DE, fr: "Paiement" });
  });

  it("a language with no file fails to import, which tooling catches to use a parent's or the main words", async () => {
    const file = "../fixtures/language-files/nope.json";
    await expect(import(file, { with: { type: "json" } })).rejects.toThrow("nope.json");
  });
});
