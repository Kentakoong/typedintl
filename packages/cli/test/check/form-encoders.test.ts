import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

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
    "locales/en.ts": catalogModule(catalog),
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
    expect(exporter.exports).toEqual([
      { name: "error", value: { kind: "encoder", prefix: "error.form" } },
      { name: "formError", value: { kind: "encoder", prefix: "error.form" } },
      { name: "opaque", value: { kind: "encoder", prefix: undefined } },
    ]);
    expect(exporter.reExports).toEqual([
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
    expect(importer.encoderCodes.map((use) => [use.encoder, use.code])).toEqual([
      [
        { kind: "import", source: "./forms/errors", imported: "error" },
        { kind: "static", code: "required" },
      ],
      [
        { kind: "import", source: "./forms/errors", imported: "error" },
        { kind: "lead", code: "field." },
      ],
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

describe("scanner: codes resolved across files", () => {
  it("lists exported code strings and encoder-taking functions, and the encoders passed on", () => {
    const result = scanSourceFile(
      "src/forms/shared.ts",
      `${IMPORTS}${ENCODER}
      export const REASON = "reason.required" satisfies string;
      export const LABEL = "Give a reason";
      export function photoErrors(raise: typeof error, key: "a" | "b") {
        return [raise("required"), raise(\`field.\${key}\`), raise(REASON), raise(code)];
      }
      export const unrelated = (callback: (value: string) => void) => callback;
      export const shared = photoErrors(error, "a");
      `,
    );
    const fn = result.exports.find((entry) => entry.name === "photoErrors")?.value;
    expect(fn?.kind).toBe("function");
    expect(result.exports.filter((entry) => entry.value.kind !== "function")).toEqual([
      { name: "REASON", value: { kind: "string", value: "reason.required" } },
    ]);
    const param = fn?.kind === "function" ? { kind: "param", fn: fn.fn, param: 0 } : undefined;
    expect(result.encoderCodes.map((use) => [use.encoder, use.code])).toEqual([
      [param, { kind: "static", code: "required" }],
      [param, { kind: "lead", code: "field." }],
      [param, { kind: "static", code: "reason.required" }],
      [param, { kind: "unresolved" }],
    ]);
    expect(result.encoderArguments).toEqual([
      {
        callee: { kind: "local", fn: param?.fn },
        param: 0,
        encoder: { kind: "prefix", prefix: "error.form" },
      },
    ]);
    // The helper's own calls are no references until an encoder is passed to it.
    expect(result.references).toEqual([]);
    expect(result.dynamicKeys).toEqual([]);
  });

  it("keeps an imported constant passed to a local encoder for check to read", () => {
    const result = scan(`${ENCODER}
      import { REASON } from "./codes";
      error(REASON);
    `);
    expect(
      result.encoderCodes.map((use) => [use.encoder, use.code, use.unresolved?.expression]),
    ).toEqual([
      [
        { kind: "prefix", prefix: "error.form" },
        { kind: "const", source: "./codes", imported: "REASON" },
        "error(REASON)",
      ],
    ]);
    expect(result.dynamicKeys).toEqual([]);
  });
});

const formLeaves = () => ({
  name: { required: "Enter a name" },
  field: { name: { invalid: "Bad name" }, photo: { invalid: "Bad photo" } },
  reason: { required: "Give a reason" },
  unused: "Never encoded",
});
const formsCatalog = { create: formLeaves(), edit: formLeaves() };
const CREATE = `const createError = formErrors<LookupPath<CatalogContract, "create">>();\n`;
const EDIT = `const editError = formErrors<LookupPath<CatalogContract, "edit">>();\n`;

async function checkForms(files: Record<string, string>): Promise<readonly Diagnostic[]> {
  const sources = createMemorySourceProvider({
    "locales/en.ts": catalogModule(formsCatalog),
    ...files,
  });
  return (await checkProject(sources, { workers: false })).diagnostics;
}

/** Every key of both namespaces but the ones listed. */
const allBut = (...used: string[]): string[] =>
  ["create", "edit"]
    .flatMap((ns) =>
      [
        "name.required",
        "field.name.invalid",
        "field.photo.invalid",
        "reason.required",
        "unused",
      ].map((leaf) => `${ns}.${leaf}`),
    )
    .filter((key) => !used.includes(key))
    .toSorted();

describe("typedintl check: encoders through constants and helpers", () => {
  it("resolves the encoder-gap reproduction: an imported constant and an encoder passed to a helper", async () => {
    const reproCatalog = {
      form: {
        error: {
          form: {
            reason: { required: "Give a reason." },
            name: { required: "Enter a name." },
            photo: { invalid: "Pick an image." },
          },
        },
      },
    };
    const sources = createMemorySourceProvider({
      "locales/form/en.ts": catalogModule(reproCatalog.form),
      "src/codes.ts": `export const REASON_ERROR = "error.form.reason.required";\n`,
      "src/schema.ts": `import { formErrors } from "@typedintl/core/forms";
import type { LookupPath } from "@typedintl/core";
import type { CatalogContract } from "./catalog";
import { REASON_ERROR } from "./codes";

const error = formErrors<LookupPath<CatalogContract, "form">>();
export const reason = error(REASON_ERROR);

const fields = (raise: typeof error, key: "photo") => ({
  name: raise("error.form.name.required"),
  photo: raise(\`error.form.\${key}.invalid\`),
});
export const shared = fields(error, "photo");
`,
    });
    const result = await checkProject(sources, {
      workers: false,
      rules: { "unused-key": "error" },
      catalogs: [{ pattern: "locales/{namespace}/{locale}.ts" }],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("follows an imported constant to its string, through re-exports and renames", async () => {
    const diagnostics = await checkForms({
      "src/codes/reason.ts": `export const REASON = "reason.required" as const;\nexport const NAME = "name.required" satisfies string;\n`,
      "src/codes/index.ts": `export * from "./reason";\nexport { NAME as NAME_CODE } from "./reason";\n`,
      "src/create.ts": `${IMPORTS}import { REASON } from "./codes/reason";\n${CREATE}createError(REASON);\n`,
      "src/edit.ts": `${IMPORTS}import { NAME_CODE as code } from "@/codes";\n${EDIT}editError.rendered(code, {});\n`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(
      allBut("create.reason.required", "edit.name.required"),
    );
    expect(keysOf(diagnostics, "dynamic-key")).toEqual([]);
  });

  it("follows an imported constant passed to an imported encoder", async () => {
    const diagnostics = await checkForms({
      "src/codes.ts": `export const REASON = "reason.required";\n`,
      "src/forms.ts": `${IMPORTS}export ${CREATE}`,
      "src/page.ts": `import { createError } from "./forms";\nimport { REASON } from "./codes";\ncreateError(REASON);\n`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(allBut("create.reason.required"));
  });

  it("reports an imported constant it cannot read as a dynamic key, never as an error", async () => {
    const diagnostics = await checkForms({
      "src/codes.ts": `export let MUTABLE = "reason.required";\nexport const computed = make();\n`,
      "src/create.ts": `${IMPORTS}import { MUTABLE, computed } from "./codes";
import { PACKAGE_CODE } from "some-package";
${CREATE}createError(MUTABLE);
createError(computed);
// typedintl-ignore-next-line
createError(PACKAGE_CODE);
`,
    });
    const dynamic = diagnostics.filter((d) => d.rule === "dynamic-key");
    expect(dynamic.map((d) => `${d.file}:${d.line}`)).toEqual([
      "src/create.ts:7",
      "src/create.ts:8",
    ]);
    expect(dynamic.every((d) => d.severity === "info")).toBe(true);
    expect(dynamic[0]?.message).toContain("createError(MUTABLE)");
    expect(keysOf(diagnostics, "unused-key")).toEqual(allBut());
  });

  it("uses a helper's codes in the namespace of every encoder passed to it, across files", async () => {
    const diagnostics = await checkForms({
      "src/forms/shared.ts": `import type { CourseSharedError } from "./types";
export function photoErrors(error: CourseSharedError, key: "name" | "photo") {
  return [error("name.required"), error(\`field.\${key}.invalid\`)];
}
`,
      "src/forms/index.ts": `export { photoErrors as sharedPhotoErrors } from "./shared";\n`,
      "src/create.ts": `${IMPORTS}import { photoErrors } from "./forms/shared";\n${CREATE}export const a = photoErrors(createError, "photo");\n`,
      "src/edit.ts": `${IMPORTS}import { sharedPhotoErrors } from "@/forms";\n${EDIT}export const b = sharedPhotoErrors(editError, "name");\n`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(
      allBut(
        "create.name.required",
        "create.field.name.invalid",
        "create.field.photo.invalid",
        "edit.name.required",
        "edit.field.name.invalid",
        "edit.field.photo.invalid",
      ),
    );
    expect(keysOf(diagnostics, "dynamic-key")).toEqual([]);
  });

  it("follows helpers declared below their callers, aliases and helpers that pass the encoder on", async () => {
    const diagnostics = await checkForms({
      "src/create.ts": `${IMPORTS}${CREATE}${EDIT}
export const fields = () => outer(createError);
function outer(formError: typeof createError) {
  const raise = formError;
  raise("name.required");
  return inner(formError);
}
function inner(again: typeof createError) {
  return again.raw("reason.required", {});
}
export const edit = inner(editError);
`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(
      allBut("create.name.required", "create.reason.required", "edit.reason.required"),
    );
  });

  it("follows an encoder through helpers that only pass it on: nested, spread and curried", async () => {
    const diagnostics = await checkForms({
      "src/product.schema.ts": `${IMPORTS}${CREATE}
const productVisibilityErrors = (formError: typeof createError) => ({
  allowedDomainsInvalid: formError("field.name.invalid"),
  typeInvalid: formError("field.photo.invalid"),
});
const productFormShape = (currency: string | undefined, formError: typeof createError) => ({
  ...productSharedFields(currency).shape,
  ...contentVisibilitySettingsSchema(productVisibilityErrors(formError)).shape,
});
const checkProductVisibility =
  (formError: typeof createError) => (data: Data, ctx: z.RefinementCtx) => {
    validateContentVisibilitySettings(data, ctx, productVisibilityErrors(formError));
  };
const remembered = (formError: typeof createError) => (data: Data) => formError.raw("reason.required", data);
export const productCreateSchema = (currency?: string) =>
  z
    .object(productFormShape(currency, createError))
    .refine(hasStock, { error: createError("name.required"), path: ["inStock"] })
    .superRefine(checkProductVisibility(createError))
    .superRefine(remembered(createError));
`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(
      allBut(
        "create.name.required",
        "create.field.name.invalid",
        "create.field.photo.invalid",
        "create.reason.required",
      ),
    );
    expect(keysOf(diagnostics, "dynamic-key")).toEqual([]);
  });

  it("follows a forwarding helper exported from another file", async () => {
    const diagnostics = await checkForms({
      "src/shared.ts": `const visibility = (formError: (code: string) => string) => formError("reason.required");
export const formShape = (currency: string, formError: (code: string) => string) => ({
  ...visibility(formError),
});
`,
      "src/edit.ts": `${IMPORTS}import { formShape } from "./shared";\n${EDIT}export const shape = formShape("THB", editError);\n`,
    });
    expect(keysOf(diagnostics, "unused-key")).toEqual(allBut("edit.reason.required"));
  });

  it("reports a code a helper cannot resolve only once an encoder is passed to it", async () => {
    const diagnostics = await checkForms({
      "src/helpers.ts": `export function withEncoder(error: (code: string) => string, code: string) {
  return error(code);
}
export function callback(done: (value: string) => void, value: string) {
  done(value);
  done("name.required");
}
`,
      "src/create.ts": `${IMPORTS}import { withEncoder, callback } from "./helpers";
${CREATE}withEncoder(createError, "x");
callback(console.log, "y");
`,
    });
    const dynamic = diagnostics.filter((d) => d.rule === "dynamic-key");
    expect(dynamic.map((d) => `${d.file}:${d.line}:${d.severity}`)).toEqual([
      "src/helpers.ts:2:info",
    ]);
    expect(keysOf(diagnostics, "unused-key")).toEqual(allBut());
  });

  it("still reports an imported constant passed to a translator as a dynamic key", async () => {
    const diagnostics = await checkForms({
      "src/codes.ts": `export const KEY = "create.unused";\n`,
      "src/page.ts": `import { KEY } from "./codes";\nexport const Page = () => t(KEY);\n`,
    });
    expect(keysOf(diagnostics, "dynamic-key")).toEqual(["src/page.ts:2"]);
  });
});
