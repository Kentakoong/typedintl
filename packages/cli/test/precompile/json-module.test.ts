import { describe, expect, it } from "vitest";
import { defaultExportIsJson } from "../../src/precompile/json-module.js";

const json = JSON.stringify({ home: { title: "Hi {name}" }, "a-b": [1, -2, true, null] });
const quoted = (value: unknown): string => JSON.stringify(JSON.stringify(value));

describe("defaultExportIsJson", () => {
  it("accepts Vite's JSON module forms", () => {
    const value: unknown = JSON.parse(json);
    expect(defaultExportIsJson("de.json", `export default JSON.parse(${quoted(value)});`, json)).toBe(
      true,
    );
    const named = [
      `export const home = /*#__PURE__*/ JSON.parse(${quoted({ title: "Hi {name}" })});`,
      'export default { home, "a-b": [1, -2, true, null] };',
    ].join("\n");
    expect(defaultExportIsJson("de.json", named, json)).toBe(true);
  });

  it("rejects a module whose default export differs or that runs code", () => {
    const other = `export default JSON.parse(${quoted({ home: { title: "Bye" } })});`;
    expect(defaultExportIsJson("de.json", other, json)).toBe(false);
    const shadowed = `const JSON = { parse: () => ({}) };\nexport default JSON.parse("{}");`;
    expect(defaultExportIsJson("de.json", shadowed, "{}")).toBe(false);
    const effect = `sideEffect();\nexport default JSON.parse(${quoted(JSON.parse(json))});`;
    expect(defaultExportIsJson("de.json", effect, json)).toBe(false);
    expect(defaultExportIsJson("de.json", 'export default { "__proto__": {} };', "{}")).toBe(false);
  });
});
