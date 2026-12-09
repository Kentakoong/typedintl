import { describe, expect, it } from "vitest";
import { createErrorClient, createProblems } from "../../src/errors/index.js";
import { applyApiErrorsRHF } from "../../src/forms/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

function setup() {
  const problems = createProblems(apiErrors);
  const errors = createErrorClient(apiErrors, { intl: createErrorsIntl() });
  const problem = errors.from(
    problems.toBody(
      problems.validation([
        problems.field("email", "auth.email_taken", { email: "a@example.com" }),
        problems.field("items.0.name", "validation.required"),
        problems.field(["items", 1, "sku"], "validation.format", { format: "sku" }),
        problems.field("internal_id", "validation.required"),
        problems.field("tenant", "validation.format", { format: "slug" }),
      ]),
    ).body,
  );
  return { errors, problem };
}

describe("ERR-10: toFormErrors({ fields })", () => {
  it("treats declared fields as prefixes (dot and bracket forms)", () => {
    const { errors, problem } = setup();
    const paths = (fields: readonly string[]) =>
      errors.toFormErrors(problem, { fields }).fields.map((field) => field.path);
    expect(paths(["email", "items"])).toEqual(["email", "items.0.name", "items.1.sku"]);
    expect(paths(["items[0]"])).toEqual(["items.0.name"]);
    expect(paths(["items.1"])).toEqual(["items.1.sku"]);
    expect(paths(["items[1].sku"])).toEqual(["items.1.sku"]);
    // A prefix is a whole segment: `item` does not take `items.0.name`.
    expect(errors.toFormErrors(problem, { fields: ["item"] }).fields).toEqual([]);
  });

  it("keeps every unmatched error; the first is also the form-level error", () => {
    const { errors, problem } = setup();
    const payload = errors.toFormErrors(problem, { fields: ["email", "items"] });
    expect(payload.unmatched).toEqual([
      { path: "internal_id", code: "validation.required" },
      { path: "tenant", code: "validation.format", params: { format: "slug" } },
    ]);
    expect(payload.form).toEqual({ code: "validation.required" });
    expect(errors.toFormErrors(problem).unmatched).toEqual([]);
  });

  it("matches after fieldMap renames", () => {
    const { errors, problem } = setup();
    const payload = errors.toFormErrors(problem, {
      fieldMap: { tenant: "workspace.slug" },
      fields: ["workspace"],
    });
    expect(payload.fields).toEqual([
      { path: "workspace.slug", code: "validation.format", params: { format: "slug" } },
    ]);
    expect(payload.unmatched.map((field) => field.path)).toEqual([
      "email",
      "items.0.name",
      "items.1.sku",
      "internal_id",
    ]);
  });

  it("the payload still applies to React Hook Form", () => {
    const { errors, problem } = setup();
    const names: string[] = [];
    applyApiErrorsRHF(
      (name: string) => {
        names.push(name);
      },
      errors.toFormErrors(problem, { fields: ["email", "items"] }),
    );
    expect(names).toEqual(["email", "items.0.name", "items.1.sku", "root.serverError"]);
  });
});
