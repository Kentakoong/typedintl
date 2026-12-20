import { describe, expect, it } from "vitest";
import { firstUnsafeKey, staticExports } from "../../src/precompile/static-exports.js";

const words = { home: { title: "Hi {name}" }, "a-b": [1, -2, true, null] };
const quoted = (value: unknown): string => JSON.stringify(JSON.stringify(value));

describe("staticExports", () => {
  it('evaluates `JSON.parse("…")` in a catalog module, in the default export and in a const', () => {
    expect(staticExports("de.ts", `export default JSON.parse(${quoted(words)});`)).toEqual({
      default: { value: words },
      consts: new Map(),
    });
    const named = [
      `export const home = /*#__PURE__*/ JSON.parse(${quoted(words.home)});`,
      'export default { home, "a-b": [1, -2, true, null] };',
    ].join("\n");
    expect(staticExports("de.ts", named)?.default?.value).toEqual(words);
  });

  it("refuses a module that shadows JSON or runs code", () => {
    const shadowed = `const JSON = { parse: () => ({}) };\nexport default JSON.parse("{}");`;
    expect(staticExports("de.ts", shadowed)).toBeUndefined();
    const effect = `sideEffect();\nexport default JSON.parse(${quoted(words)});`;
    expect(staticExports("de.ts", effect)).toBeUndefined();
    expect(staticExports("de.ts", 'export default { "__proto__": {} };')).toBeUndefined();
  });

  it("finds an unsafe key that a JSON.parse string holds", () => {
    const unsafe = staticExports(
      "de.ts",
      `export default JSON.parse(${quoted({ a: { constructor: "x" } })});`,
    );
    expect(firstUnsafeKey(unsafe?.default?.value)).toBe("constructor");
    const safe = staticExports("de.ts", `export default JSON.parse(${quoted(words)});`);
    expect(firstUnsafeKey(safe?.default?.value)).toBeUndefined();
  });
});
