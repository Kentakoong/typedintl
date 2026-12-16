import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

const IMPORTS = `import { formErrors } from "@typedintl/core/forms";
import type { LookupPath } from "@typedintl/core";
import type { CatalogContract } from "./catalog";
`;

function scan(code: string) {
  return scanSourceFile("src/schema.ts", `${IMPORTS}${code}`);
}

function refs(code: string): string[] {
  return scan(code).references.map(
    (ref) => `${ref.key}${ref.params === undefined ? "" : `(${ref.params.join(",")})`}`,
  );
}

const catalog = {
  title: "Sign up",
  error: {
    form: {
      required: "Required",
      invalidPhone: "Enter a phone number like {example}",
      tooLong: "At most {duration}",
      unused: "Never encoded",
      field: { email: "Bad email", phone: "Bad phone" },
    },
  },
};

async function check(files: Record<string, string>): Promise<readonly Diagnostic[]> {
  const sources = createMemorySourceProvider({
    "locales/en.json": JSON.stringify(catalog),
    "src/page.tsx": 'export const Page = () => t("title");\n',
    ...files,
  });
  const result = await checkProject(sources, { workers: false });
  return result.diagnostics;
}

const keysOf = (diagnostics: readonly Diagnostic[], rule: string): string[] =>
  diagnostics
    .filter((d) => d.rule === rule)
    .map((d) => d.key ?? `${d.file}:${d.line}`)
    .toSorted();

const ENCODER = `const error = formErrors<LookupPath<CatalogContract, "error.form">>();\n`;

describe("scanner: form error encoders", () => {
  it("records each code under the namespace of the LookupPath type argument", () => {
    expect(
      refs(`${ENCODER}
        error("required");
        error("invalidPhone", { example: "+66 81 234 5678" });
        const tooLong = error.rendered("tooLong", { maximum: "number" });
        error.raw("tooLong", { seconds: 90 });
        error(strict ? "field.email" : "field.phone");
      `),
    ).toEqual([
      "error.form.required()",
      "error.form.invalidPhone(example)",
      "error.form.tooLong",
      "error.form.tooLong",
      "error.form.field.email()",
      "error.form.field.phone()",
    ]);
  });

  it("reads typeof, indexed access, qualified LookupPath and type aliases declared anywhere", () => {
    expect(
      refs(`
        const a = formErrors<typeof en.signup>();
        const b = formErrors<CatalogContract["error"]["form"]>();
        const c = formErrors<core.LookupPath<CatalogContract, "error">>();
        const d = formErrors<FormCatalog>();
        const e = formErrors<typeof en>();
        a("name.required");
        b("required");
        c("form.required");
        d("required");
        e("title");
        type FormCatalog = Nested["form"];
        type Nested = LookupPath<CatalogContract, "error">;
      `),
    ).toEqual([
      "signup.name.required()",
      "error.form.required()",
      "error.form.required()",
      "error.form.required()",
      "title()",
    ]);
  });

  it("follows aliases and leaves shadowed names alone", () => {
    expect(
      refs(`${ENCODER}
        const again = error;
        again("required");
        function build(error: (code: string) => string) {
          return error("notACode");
        }
      `),
    ).toEqual(["error.form.required()"]);
  });

  it("keeps a dynamic code's static lead as a prefix and reports a code with none", () => {
    const result = scan(`${ENCODER}
      error(\`field.\${name}\`);
      error(code);
    `);
    expect(result.references).toEqual([]);
    expect(result.dynamicPrefixes).toEqual(["error.form.field."]);
    expect(result.dynamicKeys.map((d) => [d.reason, d.expression])).toEqual([
      ["key", "error(code)"],
    ]);
  });

  it("reports an encoder whose catalog type is not static, and skips the calls through it", () => {
    const result = scan(`
      const a = formErrors<FormCatalog>();
      const b = formErrors();
      const c = formErrors<LookupPath<CatalogContract, Namespace>>();
      a("required");
      b("required");
      c(code);
    `);
    expect(result.references).toEqual([]);
    expect(result.dynamicKeys.map((d) => [d.reason, d.expression])).toEqual([
      ["encoder", "formErrors<FormCatalog>()"],
      ["encoder", "formErrors()"],
      ["encoder", "formErrors<LookupPath<CatalogContract, Namespace>>()"],
    ]);
  });

  it("lists exported encoders, re-exports and calls through imports", () => {
    const exporter = scanSourceFile(
      "src/forms/errors.ts",
      `${IMPORTS}${ENCODER}
      export { error, error as formError };
      export const opaque = formErrors<Unknown>();
      export { other } from "./other";
      export * from "./more";
      export type { Thing } from "./types";
      import { shared } from "./shared";
      export { shared as sharedError };
      `,
    );
    expect(exporter.formEncoders).toEqual([
      { name: "error", prefix: "error.form" },
      { name: "formError", prefix: "error.form" },
      { name: "opaque", prefix: undefined },
    ]);
    expect(exporter.formEncoderReExports).toEqual([
      { source: "./other", imported: "other", name: "other" },
      { source: "./more", imported: "*", name: "*" },
      { source: "./shared", imported: "shared", name: "sharedError" },
    ]);

    const importer = scanSourceFile(
      "src/signup.ts",
      `import { error as e } from "./forms/errors";
      import { cn } from "@/lib/utils";
      import type { Typed } from "./typed";
      import { t } from "./i18n";
      e("required", { a: 1 });
      e.rendered(\`field.\${name}\`, {});
      cn("flex items-center");
      t("title");
      `,
    );
    expect(importer.importedEncoderCalls.map((c) => [c.imported, c.code, c.dynamic])).toEqual([
      ["error", "required", false],
      ["error", "field.", true],
    ]);
    // An imported `t` is still the translator.
    expect(importer.references.map((ref) => ref.key)).toEqual(["title"]);
  });
});

describe("typedintl check: form error codes", () => {
  it("counts codes passed to a local encoder as used and still reports unused ones", async () => {
    const diagnostics = await check({
      "src/schema.ts": `${IMPORTS}${ENCODER}
        export const schema = [error("required"), error("invalidPhone", { example: "x" })];
        export const tooLong = error.rendered("tooLong", { maximum: "number" });
        export const field = (name: string) => error(\`field.\${name}\`);
      `,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(["error.form.unused"]);
    expect(keysOf(diagnostics, "undefined-key")).toEqual([]);
  });

  it("reports a code the namespace does not define", async () => {
    const diagnostics = await check({
      "src/schema.ts": `${IMPORTS}${ENCODER}error("missing");\n`,
    });
    expect(keysOf(diagnostics, "undefined-key")).toEqual(["error.form.missing"]);
  });

  it("follows an encoder across files: relative paths, aliases, barrels and renames", async () => {
    const diagnostics = await check({
      "src/lib/forms/errors.ts": `${IMPORTS}export ${ENCODER}`,
      "src/lib/forms/index.ts": `export * from "./errors";\nexport { error as formError } from "./errors.js";\n`,
      "src/a.ts": `import { error } from "./lib/forms/errors";\nerror("required");\n`,
      "src/b.ts": `import { formError } from "@/lib/forms";\nformError.rendered("tooLong", { maximum: "number" });\n`,
      "src/c/d.ts": `import { error as e } from "../lib/forms";\ne(\`field.\${name}\`);\n`,
      "src/e.ts": `import { error } from "~/lib/forms/index";\nerror("invalidPhone", { example: "x" });\n`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(["error.form.unused"]);
    expect(keysOf(diagnostics, "dynamic-key")).toEqual([]);
  });

  it("ignores calls through imports that are not encoders", async () => {
    const diagnostics = await check({
      "src/lib/forms/errors.ts": `${IMPORTS}export ${ENCODER}`,
      "src/lib/utils.ts": "export const required = (code: string) => code;\n",
      "src/a.ts": `import { required as error } from "./lib/utils";\nerror("required");\n`,
    });
    expect(keysOf(diagnostics, "unused-key")).toContain("error.form.required");
  });

  it("reports an encoder whose prefix is not static, and an import matching several", async () => {
    const diagnostics = await check({
      "src/opaque.ts": `${IMPORTS}export const error = formErrors<FormCatalog>();\nerror("required");\n`,
      "src/one/forms.ts": `${IMPORTS}export ${ENCODER}`,
      "src/two/forms.ts": `${IMPORTS}export const error = formErrors<LookupPath<CatalogContract, "error">>();\n`,
      "src/a.ts": `import { error } from "@/forms";\nerror("required");\n`,
      "src/b.ts": `import { error } from "./opaque";\nerror("required");\n`,
    });
    const dynamic = diagnostics.filter((d) => d.rule === "dynamic-key");
    expect(dynamic.map((d) => `${d.file}:${d.line}`).toSorted()).toEqual([
      "src/a.ts:2",
      "src/opaque.ts:4",
    ]);
    expect(dynamic.every((d) => d.severity === "info")).toBe(true);
    expect(dynamic[0]?.message).toContain("form error encoder");
    expect(keysOf(diagnostics, "unused-key")).toContain("error.form.required");
  });
});
