import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createErrorClient, createProblems } from "../../src/errors/index.js";
import {
  applyRHFApiErrors,
  applyTanStackApiErrors,
  createZodV4ErrorMap,
  formatConformErrors,
  formatError,
  formatFieldError,
  tiError,
  toServerValidateResult,
  type TanStackErrorMap,
} from "../../src/forms/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

function setup() {
  const intl = createErrorsIntl();
  const problems = createProblems(apiErrors);
  const errors = createErrorClient(apiErrors, { intl });
  const problem = errors.from(
    problems.toBody(
      problems.validation([
        problems.field("email", "auth.email_taken", { email: "a@example.com" }),
        problems.field("password", "validation.min_length", { min: 8, unit: "characters" }),
        problems.field("plan", "files.tags", { tags: ["x"] }),
        problems.field("internal_id", "validation.required"),
      ]),
    ).body,
  );
  return { intl, errors, problem };
}

type SetErrorCall = [name: string, error: { type?: string; message?: string }];

describe("errorClient.toFormErrors", () => {
  it("keeps registry codes and JSON params untranslated", () => {
    const { errors, problem } = setup();
    expect(errors.toFormErrors(problem)).toEqual({
      code: "validation.failed",
      fields: [
        { path: "email", code: "auth.email_taken", params: { email: "a@example.com" } },
        { path: "password", code: "validation.min_length", params: { min: 8, unit: "characters" } },
        { path: "plan", code: "files.tags", params: { tags: ["x"] } },
        { path: "internal_id", code: "validation.required" },
      ],
      unmatched: [],
    });
  });

  it("renames with fieldMap and sends unknown fields to the banner", () => {
    const { errors, problem } = setup();
    const payload = errors.toFormErrors(problem, {
      fieldMap: { plan: "tags" },
      fields: ["email", "password", "tags"],
    });
    expect(payload.fields).toHaveLength(3);
    expect(payload.form).toEqual({ code: "validation.required" });
  });

  it("degraded and unknown problems use catalog keys", () => {
    const { errors } = setup();
    expect(
      errors.toFormErrors(errors.from({ code: "auth.email_taken", status: 409 })),
    ).toMatchObject({
      code: "errors.auth.email_taken.title",
    });
    expect(errors.toFormErrors(errors.from({ code: "nope.nope", status: 400 }))).toMatchObject({
      code: "errors.generic.client.message",
    });
  });

  it("React Hook Form: re-translates on locale switch with errors.t", async () => {
    const { intl, errors, problem } = setup();
    const calls: SetErrorCall[] = [];
    applyRHFApiErrors((name: string, error) => {
      calls.push([name, error]);
    }, errors.toFormErrors(problem));
    const byName = Object.fromEntries(calls);
    expect(byName["email"]?.type).toBe("auth.email_taken");
    const render = () => formatFieldError(byName["email"], errors.t);
    expect(render()).toBe("a@example.com is already registered.");
    expect(formatFieldError(byName["password"], errors.t)).toBe("Must be at least 8 characters.");
    expect(formatFieldError(byName["plan"], errors.t)).toBe("Bad tags: x.");
    expect(formatFieldError(byName["root.serverError"], errors.t)).toBe(
      "Some fields need attention.",
    );
    await intl.setLocale("th");
    expect(render()).toBe("a@example.com ถูกใช้แล้ว");
    expect(formatFieldError(byName["password"], errors.t)).toBe("ต้องมีอย่างน้อย 8 ตัวอักษร");
  });

  it("TanStack Form: re-translates on locale switch", async () => {
    const { intl, errors, problem } = setup();
    let applied: TanStackErrorMap | undefined;
    applyTanStackApiErrors(
      {
        setErrorMap: (map) => {
          applied = map.onServer;
        },
      },
      errors.toFormErrors(problem),
    );
    const email = applied?.fields["email"];
    expect(formatError(email, errors.t)).toBe("a@example.com is already registered.");
    await intl.setLocale("th");
    expect(formatError(email, errors.t)).toBe("a@example.com ถูกใช้แล้ว");
    expect(toServerValidateResult(errors.toFormErrors(problem)).fields).toHaveProperty("password");
  });

  it("Conform: formats the error map", async () => {
    const { intl, errors, problem } = setup();
    const { fields } = toServerValidateResult(errors.toFormErrors(problem));
    const map = Object.fromEntries(Object.entries(fields).map(([name, error]) => [name, [error]]));
    expect(formatConformErrors(map, errors.t)["email"]).toEqual([
      "a@example.com is already registered.",
    ]);
    await intl.setLocale("th");
    expect(formatConformErrors(map, errors.t)["email"]).toEqual(["a@example.com ถูกใช้แล้ว"]);
  });

  it("plain intl.t still finds <namespace>.<code>.message for number and string params", () => {
    const { intl, errors, problem } = setup();
    const calls: SetErrorCall[] = [];
    applyRHFApiErrors((name: string, error) => {
      calls.push([name, error]);
    }, errors.toFormErrors(problem));
    const byName = Object.fromEntries(calls);
    expect(formatFieldError(byName["password"], intl.t, { has: intl.has })).toBe(
      "Must be at least 8 characters.",
    );
  });
});

describe("createZodV4ErrorMap({ registry }) and tiError(registry, …)", () => {
  const errorMap = createZodV4ErrorMap({ registry: apiErrors });
  const schema = z.object({
    password: z.string().min(8, { error: errorMap }),
    email: z.string().refine(() => false, {
      params: tiError(apiErrors, "auth.email_taken", { email: "taken@example.com" }),
      error: errorMap,
    }),
  });

  it("produces the same codes the server does and re-translates", async () => {
    const intl = createErrorsIntl();
    const errors = createErrorClient(apiErrors, { intl });
    const result = schema.safeParse({ password: "x", email: "y" });
    const messages = result.error?.issues.map((issue) => issue.message) ?? [];
    expect(messages.map((message) => formatError(message, errors.t))).toEqual([
      "Must be at least 8 characters.",
      "taken@example.com is already registered.",
    ]);
    await intl.setLocale("th");
    expect(formatError(messages[0], errors.t)).toBe("ต้องมีอย่างน้อย 8 ตัวอักษร");
  });

  it("tiError(registry) returns a plain descriptor", () => {
    expect(tiError(apiErrors, "request.not_found")).toEqual({ code: "request.not_found" });
    expect(tiError(apiErrors, "credits.plan", { plan: "pro" })).toEqual({
      code: "credits.plan",
      params: { plan: "pro" },
    });
  });

  it("errors.t passes other keys to intl.t and formats registry codes", () => {
    const intl = createErrorsIntl();
    const errors = createErrorClient(apiErrors, { intl });
    expect(errors.t("errors.generic.server.message")).toBe("Something went wrong on our side.");
    expect(errors.t("errors.credits.plan.message", { plan: "pro" })).toBe("Requires the Pro plan.");
    // Runtime-only keys and params go through `dynamic`; they are still decoded.
    expect(errors.t.dynamic("credits.plan", {})).toBe("That didn't work. Check and try again.");
    expect(errors.t.has("credits.plan")).toBe(true);
    expect(errors.t.has("errors.generic.client.message")).toBe(true);
    expect(errors.t.has("nope")).toBe(false);
  });
});
