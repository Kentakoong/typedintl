import { describe, expect, it } from "vitest";
import { wordsExpression } from "../../src/catalog/namespace-module.js";
import { mergeWords } from "../../src/convert/merge-words.js";
import { parse } from "../../src/convert/namespaces/ast.js";

function merge(code: string, current: unknown, imported: Record<string, unknown>): string {
  const object = wordsExpression(parse("fr.ts", code).program);
  if (object?.type !== "ObjectExpression") throw new Error("no words");
  return mergeWords({ code, file: "fr.ts", object, current, imported });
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
});
