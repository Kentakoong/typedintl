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

  it("copies a spread's lists item by item, read from the source, not from its value", () => {
    const code =
      'const base = { nav: { deep: { x: "X1", list: ["l0", `l1`] } } };\nexport default {\n  ...base,\n};';
    const current = { nav: { deep: { x: "X1", list: ["l0", "l1"] } } };
    expect(merge(code, current, { nav: { deep: { x: "X2", list: { "1": "L1b" } } } })).toBe(
      code.replace(
        "  ...base,\n",
        '  ...base,\n  nav: {\n    deep: {\n      x: "X2",\n      list: [\n        "l0",\n        "L1b"\n      ]\n    }\n  },\n',
      ),
    );
    expect(() => merge(code, current, { nav: { deep: { list: { "3": "L3" } } } })).toThrow(
      '"nav.deep.list.2" leaves a gap after the end of the list',
    );
  });

  it.each([
    ["a constant", 'const S = "P";\nconst base = { nav: { back: "R", a: S } };'],
    ["a concatenation", 'const base = { nav: { back: "R", b: "x" + "y" } };'],
    ["a template with an expression", "const base = { nav: { back: 'R', c: `T${1}` } };"],
    ["a number", 'const base = { nav: { back: "R", d: 5 } };'],
    ["null", 'const base = { nav: { back: "R", e: null } };'],
    ["a function", 'const base = { nav: { back: "R", fn: () => "f" } };'],
    ["a nested spread", 'const base = { nav: { back: "R", ...{ z: "Z" } } };'],
    ["a constant in a list", 'const S = "P";\nconst base = { nav: { back: "R", f: [S] } };'],
  ])("refuses to copy what a spread gives when it holds %s", (_what, consts) => {
    const code = `${consts}\nexport default { ...base, title: "T" };`;
    expect(() => merge(code, { title: "T" }, { nav: { back: "Arr" } })).toThrow(
      '"nav" is given by a spread and holds more than string literals, lists and objects',
    );
  });

  it("refuses to make a message a spread gives an object, or its object a message", () => {
    const message = 'const base = { nav: "N" };\nexport default { ...base, title: "T" };';
    expect(() => merge(message, { nav: "N", title: "T" }, { nav: { back: "Arr" } })).toThrow(
      '"nav" is a message a spread gives, and is imported as an object or list',
    );
    const object = 'const base = { nav: { back: "R" } };\nexport default { ...base, title: "T" };';
    const current = { nav: { back: "R" }, title: "T" };
    expect(() => merge(object, current, { nav: "Nav" })).toThrow(
      '"nav" is an object or list a spread gives, and is imported as a message',
    );
    expect(() => merge(object, current, { nav: { back: { x: "X" } } })).toThrow(
      '"nav.back" is a message a spread gives, and is imported as an object or list',
    );
  });

  it("leaves what a spread gives as it is when the import holds only messages it has", () => {
    const code =
      'const S = "P";\nconst base = { nav: { back: "R", a: S, n: 5 } };\nexport default { ...base };';
    const current = { nav: { back: "R", a: "P", n: "5" } };
    expect(merge(code, current, { nav: { back: "R", a: "P" } })).toBe(code);
  });

  it.each([
    ['nav: "N"', { nav: { back: "B" } }, '"nav" is written as a text, not as an object'],
    ["nav: { back: 'B' }", { nav: ["B"] }, '"nav" is written as an object, not as a list'],
    ["nav: mk()", { nav: "N" }, '"nav" is written as a call, not as a text'],
    ["nav: S", { nav: "N" }, '"nav" is written as a constant, not as a text'],
    ['nav: "a" + "b"', { nav: "N" }, '"nav" is written as a concatenation, not as a text'],
    [
      "nav: `${S}!`",
      { nav: "N" },
      '"nav" is written as a template with expressions, not as a text',
    ],
  ])("names what a refused value is written as in plain words (%s)", (entry, imported, error) => {
    expect(() => merge(`export default { ${entry} };`, {}, imported)).toThrow(error);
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
