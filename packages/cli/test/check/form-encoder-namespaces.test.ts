/**
 * `formErrors` encoders typed by a namespace: the value forms `formErrors(payment)` and
 * `formErrors(payment, "billing")`, and the type-argument forms `formErrors<typeof payment>()` and
 * `formErrors<LookupPath<WordsOf<typeof payment>, "billing">>()` (with a value or a type import).
 * Their codes are keys of that namespace: read, so neither undefined nor unused.
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

const CONFIG: CliConfigInput = {
  defaultLocale: "en",
  locales: ["en"],
  syntax: "icu",
  catalogs: "src/locales/{namespace}/{locale}.ts",
  include: ["src/**/*.{ts,tsx}"],
  workers: false,
};

const PAYMENT = `import { defineMessages } from "@typedintl/core";

export default defineMessages({
  title: "Payment",
  required: "Required",
  billing: { required: "Billing required", tooLong: "At most {max}" },
});
`;

const files = (form: string): Record<string, string> => ({
  "package.json": JSON.stringify({
    name: "app",
    imports: { "#locales/*": "./src/locales/*/en.ts" },
  }),
  "src/locales/payment/en.ts": PAYMENT,
  "src/page.tsx": [
    'import payment from "#locales/payment";',
    'export const title = useTranslations(payment)("title");',
    "",
  ].join("\n"),
  "src/form.ts": [
    'import { formErrors } from "@typedintl/core/forms";',
    'import type { LookupPath, WordsOf } from "@typedintl/core";',
    form,
    "",
  ].join("\n"),
});

const summary = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.rule}:${d.key ?? `${d.file ?? ""}:${d.line ?? ""}`}`).toSorted();

const check = async (form: string): Promise<string[]> =>
  summary((await checkProject(createMemorySourceProvider(files(form)), CONFIG)).diagnostics);

describe("formErrors typed by a namespace", () => {
  it.each([
    [
      "the value form with a sub-path",
      'import payment from "#locales/payment";\nconst root = formErrors(payment);\nconst billing = formErrors(payment, "billing");',
    ],
    [
      "typeof the handle, value import",
      'import payment from "#locales/payment";\nconst root = formErrors<typeof payment>();\nconst billing = formErrors<LookupPath<WordsOf<typeof payment>, "billing">>();',
    ],
    [
      "typeof the handle, type import",
      'import type payment from "#locales/payment";\nconst root = formErrors<typeof payment>();\nconst billing = formErrors<LookupPath<WordsOf<typeof payment>, "billing">>();',
    ],
  ])("reads the codes of %s as the namespace's keys", async (_, encoders) => {
    expect(
      await check(
        `${encoders}\nroot("required");\nbilling("required");\nbilling("tooLong", { max: 3 });`,
      ),
    ).toEqual([]);
  });

  it("reports a code the namespace lacks, under the namespace", async () => {
    expect(
      await check(
        'import payment from "#locales/payment";\nconst billing = formErrors<LookupPath<WordsOf<typeof payment>, "billing">>();\nbilling("required");\nbilling("tooLong", { max: 3 });\nbilling("nope");\nconst sub = formErrors(payment, "billing");\nsub("missing");\nconst root = formErrors(payment);\nroot("required");',
      ),
    ).toEqual(["undefined-key:payment.billing.missing", "undefined-key:payment.billing.nope"]);
  });

  it("reports a sub-path that is not static as a dynamic encoder", async () => {
    expect(
      await check(
        'import payment from "#locales/payment";\nexport function make(path: string) {\n  const error = formErrors(payment, path);\n  return error("required");\n}',
      ),
    ).toEqual(expect.arrayContaining([expect.stringMatching(/^dynamic-key:src\/form\.ts:/u)]));
  });
});
