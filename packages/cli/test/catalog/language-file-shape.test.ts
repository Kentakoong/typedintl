import { parseSync } from "oxc-parser";
import { describe, expect, it } from "vitest";
import { languageFileProblems, languageFileShape } from "../../src/catalog/namespace-module.js";

// The form rules read where a language file's words come from and what they are checked against.
// A default export that names a top-level const is read through the const, so a handle written
// `const checkout = defineMessages(…); export default checkout` has the same shape as the call
// exported directly.

const shapeOf = (code: string) => {
  const { program } = parseSync("checkout.ts", code, { lang: "ts" });
  const { defines, checkedAgainst } = languageFileShape(program);
  return { defines, checkedAgainst };
};

const problemsOf = (code: string, main: boolean): string[] => {
  const { program } = parseSync("checkout.ts", code, { lang: "ts" });
  return languageFileProblems(program, { main, specifier: "#locales/checkout" }).map(
    (problem) => problem.message,
  );
};

const CHECKED = { binding: "checkout", specifier: "#locales/checkout" };

const IMPORTS = [
  'import type { TranslationOf } from "@typedintl/core";',
  'import type checkout from "#locales/checkout";',
].join("\n");

describe("languageFileShape", () => {
  it.each([
    [
      "the call exported directly",
      'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ a: "A" });',
      { defines: true, checkedAgainst: undefined },
    ],
    [
      "a const the export names",
      'import { defineMessages } from "@typedintl/core";\nconst words = defineMessages({ a: "A" });\nexport default words;',
      { defines: true, checkedAgainst: undefined },
    ],
    [
      "a const exported as `export { x as default }`",
      'import { defineMessages } from "@typedintl/core";\nconst words = defineMessages({ a: "A" });\nexport { words as default };',
      { defines: true, checkedAgainst: undefined },
    ],
    [
      "a check on the export",
      `${IMPORTS}\nexport default { a: "A" } satisfies TranslationOf<typeof checkout>;`,
      { defines: false, checkedAgainst: CHECKED },
    ],
    [
      "a check on the const",
      `${IMPORTS}\nconst words = { a: "A" } satisfies TranslationOf<typeof checkout>;\nexport default words;`,
      { defines: false, checkedAgainst: CHECKED },
    ],
    [
      "a check on the exported name",
      `${IMPORTS}\nconst words = { a: "A" };\nexport default words satisfies TranslationOf<typeof checkout>;`,
      { defines: false, checkedAgainst: CHECKED },
    ],
    [
      "a check in its own statement",
      `${IMPORTS}\nconst words = { a: "A" };\nwords satisfies TranslationOf<typeof checkout>;\nexport default words;`,
      { defines: false, checkedAgainst: CHECKED },
    ],
    [
      "a call with a check (the form before 0.4's release)",
      'import { defineMessages, type TranslationOf } from "@typedintl/core";\nimport type checkout from "#locales/checkout";\nexport default defineMessages({ a: "A" }) satisfies TranslationOf<typeof checkout>;',
      { defines: true, checkedAgainst: CHECKED },
    ],
    [
      "a const holding a plain object",
      'const words = { a: "A" };\nexport default words;',
      { defines: false, checkedAgainst: undefined },
    ],
    [
      "a `let` the export names (it may change)",
      'import { defineMessages } from "@typedintl/core";\nlet words = defineMessages({ a: "A" });\nexport default words;',
      { defines: false, checkedAgainst: undefined },
    ],
  ])("reads %s", (_, code, expected) => {
    expect(shapeOf(code)).toEqual(expected);
  });
});

describe("languageFileProblems through a const", () => {
  it("accepts a const handle in the main language and checked plain words in another", () => {
    expect(
      problemsOf(
        'import { defineMessages } from "@typedintl/core";\nconst words = defineMessages({ a: "A" });\nexport default words;',
        true,
      ),
    ).toEqual([]);
    expect(
      problemsOf(
        `${IMPORTS}\nconst words = { a: "A" } satisfies TranslationOf<typeof checkout>;\nexport default words;`,
        false,
      ),
    ).toEqual([]);
  });

  it("reports a check on the main language's const, and a handle in another language", () => {
    expect(
      problemsOf(
        `${IMPORTS}\nconst words = { a: "A" } satisfies TranslationOf<typeof checkout>;\nexport default words;`,
        true,
      ),
    ).toEqual([
      "does not default-export defineMessages({ ... }) from @typedintl/core",
      "is the main language, which the others are checked against: it carries no `satisfies TranslationOf` (checking it against itself is circular)",
    ]);
    expect(
      problemsOf(
        'import { defineMessages } from "@typedintl/core";\nconst words = defineMessages({ a: "A" });\nexport default words;',
        false,
      ),
    ).toEqual([
      "calls defineMessages, which only the main language's file does: it default-exports its words as a plain object",
      'lacks `satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/checkout"`',
    ]);
    expect(
      problemsOf(
        'import { defineMessages, type TranslationOf } from "@typedintl/core";\nimport type checkout from "#locales/checkout";\nexport default defineMessages({ a: "A" }) satisfies TranslationOf<typeof checkout>;',
        false,
      ),
    ).toEqual([
      "calls defineMessages, which only the main language's file does: it default-exports its words as a plain object",
    ]);
  });
});
