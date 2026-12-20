import { describe, expect, it } from "vitest";
import { topLevelConsts, wordsExpression } from "../../src/catalog/namespace-module.js";
import { mergeWords } from "../../src/convert/merge-words.js";
import { parse } from "../../src/convert/namespaces/ast.js";

function merge(code: string, current: unknown, imported: Record<string, unknown>): string {
  const { program } = parse("fr.ts", code);
  const object = wordsExpression(program);
  if (object?.type !== "ObjectExpression") throw new Error("no words");
  const consts = topLevelConsts(program);
  return mergeWords({ code, file: "fr.ts", object, consts, current, imported });
}

describe("mergeWords", () => {
  it("adds keys to a one-line object, with or without a trailing comma", () => {
    expect(merge('export default { a: "A" };', { a: "A" }, { b: "B" })).toBe(
      'export default { a: "A", b: "B" };',
    );
    expect(merge('export default { a: "A", };', { a: "A" }, { b: "B" })).toBe(
      'export default { a: "A", b: "B", };',
    );
  });

  it("adds keys to an empty object, nested values indented", () => {
    expect(merge("export default {};", {}, { nav: { back: "Back" }, "a-b": ["x"] })).toBe(
      'export default {\n  nav: {\n    back: "Back"\n  },\n  "a-b": [\n    "x"\n  ]\n};',
    );
  });

  it("puts the comma after the last value, not into its trailing comment", () => {
    expect(merge('export default {\n  a: "A" // note\n};', { a: "A" }, { b: "B" })).toBe(
      'export default {\n  a: "A", // note\n  b: "B"\n};',
    );
  });

  it("keeps a template literal's backticks, and merges nested objects key by key", () => {
    const code = "export default {\n  a: `A`,\n  nav: { back: 'Back', next: 'Next' },\n};";
    const current = { a: "A", nav: { back: "Back", next: "Next" } };
    expect(merge(code, current, { a: "${x}`", nav: { back: "Retour" } })).toBe(
      "export default {\n  a: `\\${x}\\``,\n  nav: { back: 'Retour', next: 'Next' },\n};",
    );
  });

  it("refuses a new key where the object has computed keys", () => {
    expect(() => merge("export default { [k]: 'x' };", {}, { b: "B" })).toThrow(
      '"b" is not a key the object writes, and it has computed keys',
    );
  });

  it("adds a nested object a spread gives over the spread's value, not instead of it", () => {
    const code = [
      'const base = { nav: { back: "Retour", next: "Suivant" } };',
      "export default {",
      "  ...base,",
      '  title: "Titre",',
      "};",
    ].join("\n");
    const current = { nav: { back: "Retour", next: "Suivant" }, title: "Titre" };
    expect(merge(code, current, { nav: { back: "Arrière" } })).toBe(
      code.replace(
        '  title: "Titre",\n',
        '  title: "Titre",\n  nav: {\n    back: "Arrière",\n    next: "Suivant"\n  },\n',
      ),
    );
  });

  it("refuses a nested object a spread it cannot read may hold, and still adds a message", () => {
    const code = 'import { base } from "./base";\nexport default { ...base, title: "Titre" };';
    expect(() => merge(code, { title: "Titre" }, { nav: { back: "Arrière" } })).toThrow(
      '"nav" is not written in the object, and a spread whose keys cannot be read may hold the rest of it',
    );
    expect(merge(code, { title: "Titre" }, { hint: "Astuce" })).toBe(
      code.replace('title: "Titre" }', 'title: "Titre", hint: "Astuce" }'),
    );
  });

  it("merges a list item by item, keeping its comments and trailing comma", () => {
    const code =
      'export default {\n  steps: [\n    "Un", // first\n    "Deux",\n    "Trois",\n  ],\n};';
    const current = { steps: ["Un", "Deux", "Trois"] };
    expect(merge(code, current, { steps: ["UN"] })).toBe(code.replace('"Un"', '"UN"'));
    // An import of some items only arrives keyed by index.
    expect(merge(code, current, { steps: { "2": "TROIS" } })).toBe(
      code.replace('"Trois"', '"TROIS"'),
    );
    expect(merge(code, current, { steps: ["Un", "Deux", "Trois", "Quatre"] })).toBe(
      code.replace('"Trois",\n', '"Trois",\n    "Quatre",\n'),
    );
  });

  it("refuses a key a later spread supplies, or may supply", () => {
    const readable = 'const over = { title: "X" };\nexport default { title: "Titre", ...over };';
    expect(() => merge(readable, { title: "X" }, { title: "Y" })).toThrow(
      '"title" is followed by a spread that supplies (or may supply) it, which wins at runtime',
    );
    const unknown = 'import { over } from "./over";\nexport default { title: "Titre", ...over };';
    expect(() => merge(unknown, { title: "Titre" }, { title: "Y" })).toThrow(
      "is followed by a spread",
    );
    const other = 'const over = { hint: "X" };\nexport default { title: "Titre", ...over };';
    expect(merge(other, { title: "Titre", hint: "X" }, { title: "Y" })).toBe(
      other.replace('"Titre"', '"Y"'),
    );
  });

  it("writes the file's CRLF line endings, after a trailing comment", () => {
    const code = 'export default {\r\n  a: "A", // note\r\n};\r\n';
    expect(merge(code, { a: "A" }, { b: "B", nav: { back: "Back" } })).toBe(
      'export default {\r\n  a: "A", // note\r\n  b: "B",\r\n  nav: {\r\n    back: "Back"\r\n  },\r\n};\r\n',
    );
  });

  it("escapes a carriage return in a template literal, and skips __proto__ keys", () => {
    expect(merge("export default { a: `x` };", { a: "x" }, { a: "l1\r\nl2" })).toBe(
      "export default { a: `l1\\r\nl2` };",
    );
    const imported = Object.fromEntries<unknown>([
      ["__proto__", { x: "y" }],
      ["b", "B"],
    ]);
    expect(merge('export default { a: "A" };', { a: "A" }, imported)).toBe(
      'export default { a: "A", b: "B" };',
    );
  });
});
