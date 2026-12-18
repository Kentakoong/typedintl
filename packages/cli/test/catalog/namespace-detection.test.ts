import { describe, expect, it } from "vitest";
import { isNamespaceModuleSource } from "../../src/catalog/catalog.js";
import { isNamespaceSource } from "../../src/plugins/namespace-index.js";

// Whether a default-locale file is a namespace handle decides whether its imports load per locale:
// a wrong answer either way renders the default locale only, silently. It reads the module's
// syntax, not its text.

const detectors = [
  ["check", isNamespaceModuleSource],
  ["bundler plugins", isNamespaceSource],
] as const;

const cases: readonly (readonly [string, string, boolean])[] = [
  [
    "the shared language-file form",
    `import { defineMessages, type TranslationOf } from "@typedintl/core";
import type checkout from "#locales/checkout";
const words = defineMessages({ title: "Checkout" });
words satisfies TranslationOf<typeof checkout>;
export default words;`,
    true,
  ],
  [
    "a default export of the call",
    `import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ a: "A" });`,
    true,
  ],
  [
    "an aliased import",
    `import { defineMessages as messages } from "@typedintl/core";\nexport default messages({ a: "A" });`,
    true,
  ],
  [
    "export { x as default }",
    `import { defineMessages } from "@typedintl/core";\nconst en = defineMessages({ a: "A" });\nexport { en as default };`,
    true,
  ],
  [
    "a call named only in a comment",
    `import { defineMessages } from "@typedintl/core";\n// export default defineMessages({ ... })\nexport default { a: "A" };`,
    false,
  ],
  [
    "a defineMessages from another package",
    `import { defineMessages } from "react-intl";\nexport default defineMessages({ a: { id: "a" } });`,
    false,
  ],
  [
    "a type-only import",
    `import type { defineMessages } from "@typedintl/core";\nexport default defineMessages({ a: "A" });`,
    false,
  ],
  [
    "a plain catalog",
    `export default { a: "A" } as const;`,
    false,
  ],
];

describe.each(detectors)("namespace detection (%s)", (_, detect) => {
  it.each(cases)("%s", (_name, code, expected) => {
    expect(detect(code, "en.ts")).toBe(expected);
  });
});
