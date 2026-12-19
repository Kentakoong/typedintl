import { describe, expect, it } from "vitest";
import { plainWords } from "../../src/plugins/vite-words.js";

// A words module, after the catalog transform, becomes plain data with no imports, or is left as
// it is when its code has another shape.

const ID = "/app/src/locales/de/checkout.ts?typedintl-words";
const WORDS = 'const words = { title: "Kasse" };\nexport { words as default };\n';

describe("plainWords", () => {
  it("unwraps defineMessages and drops its import", () => {
    const out = plainWords(
      `import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ title: "Kasse" });\n`,
      ID,
      false,
    );
    expect(out?.code).not.toContain("import");
    expect(out?.code).toContain('export default { title: "Kasse" }');
  });

  it("leaves a module with a side-effect import as it is", () => {
    expect(plainWords(`import "./polyfill.js";\n${WORDS}`, ID, false)).toBeNull();
  });

  it("drops an import whose bindings the words never read (a namespace imported as a value)", () => {
    // What `import checkout from "#locales/checkout"` is under `verbatimModuleSyntax`, its only
    // use (`typeof checkout`) gone with the types.
    const out = plainWords(`import checkout from "#locales/checkout";\n${WORDS}`, ID, false);
    expect(out?.code).not.toContain("import");
    expect(out?.code).toContain('{ title: "Kasse" }');
  });

  it("leaves a module that reads a binding of another import as it is", () => {
    const code = `import { prefix } from "./prefix.js";\nconst words = { title: prefix + "Kasse" };\nexport { words as default };\n`;
    expect(plainWords(code, ID, false)).toBeNull();
  });
});
