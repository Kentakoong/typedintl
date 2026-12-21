import { isArr, isObj, own } from "@typedintl/shared";
import { describe, expect, it, vi } from "vitest";
import * as zm from "zod/mini";
import * as z from "zod/v4";
import { createIntl, msg } from "../../src/core/index.js";
import { createErrorResolver, structuredCodeAdapter } from "../../src/errors/index.js";
import {
  applyTanStackApiErrors,
  applyRHFApiErrors,
  applyRHFError,
  createFormErrorFormatter,
  createZodMiniErrorMap,
  createZodV4ErrorMap,
  decodeError,
  encodeError,
  formatConformErrors,
  formatError,
  formatFieldError,
  formatPath,
  formErrors,
  mapStandardIssue,
  mapValibotIssue,
  mapZodV4Issue,
  parseFieldPath,
  tiError,
  toServerValidateResult,
  typedResolver,
  type IssueMapOptions,
  type RHFFieldError,
  type RHFSetErrorFn,
  type UntranslatedFormError,
} from "../../src/forms/index.js";
import { extractPayload } from "../../src/forms/tanstack.js";

function expectValidationIssues<TIssue>(
  res:
    | Promise<{ readonly issues?: readonly TIssue[] | undefined }>
    | { readonly issues?: readonly TIssue[] | undefined },
): readonly TIssue[] {
  if (res instanceof Promise) throw new TypeError("Expected synchronous validation result");
  expect(res.issues).toBeTruthy();
  if (!res.issues) throw new Error("Expected validation issues");
  return res.issues;
}

function expectSafeParseFailure<TIssue>(
  res: { success: true } | { success: false; error: { issues: TIssue[] } },
): readonly TIssue[] {
  expect(res.success).toBe(false);
  if (res.success) throw new Error("Expected safeParse failure");
  return res.error.issues;
}

function expectRecord(val: unknown): Record<string, unknown> {
  if (!isObj(val)) throw new Error("Expected object");
  return val;
}

function expectArr(val: unknown): readonly unknown[] {
  if (!isArr(val)) throw new Error("Expected array");
  return val;
}

function expectStr(val: unknown): string {
  if (typeof val !== "string") throw new TypeError("Expected string");
  return val;
}

function expectRHFFieldError(val: unknown): RHFFieldError {
  const obj = expectRecord(val);
  const typeVal = own(obj, "type");
  const typesVal = own(obj, "types");
  return {
    ...(typeof typeVal === "string" ? { type: typeVal } : {}),
    message: own(obj, "message"),
    ...(isObj(typesVal) ? { types: typesVal } : {}),
  };
}

function mapApiEmailField(dot: string): string | undefined {
  return dot === "api.email" ? "email" : undefined;
}

const en = {
  fields: {
    email: "Email",
  },
  validation: {
    required: "This field is required",
    too_small: "Must be at least {minimum} characters",
    too_big: "Must be at most {maximum} characters",
    invalid_email: "Invalid email address",
    invalid_type: "Expected {expected}",
    not_multiple_of: "Must be a multiple of {divisor}",
    min_length: "Minimum length is {requirement}",
    string: "Must be a string",
    custom: "Custom error",
    invalid: "Invalid value",
  },
  auth: {
    email_taken: "Email {email} is already taken",
    password_weak: "Password needs entropy >= {minEntropy}",
  },
  errors: {
    validation: {
      failed: "Validation failed",
      invalid_email: "{field} is invalid",
    },
    unknown: "Unknown error",
  },
} as const;

const th = {
  fields: {
    email: "อีเมล",
  },
  validation: {
    required: "กรุณากรอกข้อมูล",
    too_small: "ต้องมีอย่างน้อย {minimum} ตัวอักษร",
    too_big: "ต้องไม่เกิน {maximum} ตัวอักษร",
    invalid_email: "รูปแบบอีเมลไม่ถูกต้อง",
    invalid_type: "ต้องเป็น {expected}",
    not_multiple_of: "ต้องหารด้วย {divisor} ลงตัว",
    min_length: "ความยาวขั้นต่ำคือ {requirement}",
    string: "ต้องเป็นข้อความ",
    custom: "ข้อผิดพลาดแบบกำหนดเอง",
    invalid: "ข้อมูลไม่ถูกต้อง",
  },
  auth: {
    email_taken: "อีเมล {email} ถูกใช้งานแล้ว",
    password_weak: "รหัสผ่านต้องมีความซับซ้อน >= {minEntropy}",
  },
  errors: {
    validation: {
      failed: "การตรวจสอบไม่ผ่าน",
      invalid_email: "{field} ไม่ถูกต้อง",
    },
    unknown: "เกิดข้อผิดพลาด",
  },
} as const;

describe("typedintl/forms codec & path normalization", () => {
  it("creates typed errors and losslessly round-trips \\u001Eti: strings", () => {
    const simple = tiError<typeof en>("validation.required");
    expect(simple).toEqual({ code: "validation.required" });

    const paramErr = tiError<typeof en>("auth.email_taken", { email: "a@b.com" });
    expect(paramErr).toEqual({ code: "auth.email_taken", params: { email: "a@b.com" } });

    const encodedSimple = encodeError(simple);
    expect(encodedSimple.startsWith("\u001Eti:")).toBe(true);
    expect(decodeError(encodedSimple)).toEqual(simple);

    const tricky = tiError("ns:key/with\u001Especial", {
      minimum: 3,
      nested: { tags: ["a", "b"], ok: true, zero: 0, empty: null },
    });
    expect(decodeError(encodeError(tricky))).toEqual(tricky);
    expect(decodeError(encodeError({ code: "empty.params", params: {} }))).toEqual({
      code: "empty.params",
      params: {},
    });

    expect(decodeError("Plain error message")).toBeUndefined();
    expect(decodeError("\u001Eti:")).toBeUndefined();
    expect(decodeError("\u001Eti:validation.required")).toBeUndefined();
  });

  it("normalizes bracket, dot, and Standard Schema paths", () => {
    expect(parseFieldPath("items[0].email")).toEqual(["items", 0, "email"]);
    expect(parseFieldPath("items.0.email")).toEqual(["items", 0, "email"]);
    expect(parseFieldPath([{ key: "items" }, { key: 0 }, { key: "email" }])).toEqual([
      "items",
      0,
      "email",
    ]);

    expect(formatPath(["items", 0, "email"], "bracket")).toBe("items[0].email");
    expect(formatPath(["items", 0, "email"], "dot")).toBe("items.0.email");
    expect(formatPath("items.0.email", "bracket")).toBe("items[0].email");
    expect(formatPath("items[0].email", "dot")).toBe("items.0.email");
    expect(formatPath(["matrix", 0, 1, "value"], "bracket")).toBe("matrix[0][1].value");
    expect(formatPath([0, "name"], "bracket")).toBe("[0].name");
  });
});

describe("typedintl/forms Standard Schema, Zod v4, zod/mini, and Valibot mappers", () => {
  it("maps real zod/v4 issues including custom tiError params", () => {
    const schema = z.object({
      email: z.email(),
      password: z
        .string()
        .min(8)
        .refine(() => false, {
          params: tiError<typeof en>("auth.password_weak", { minEntropy: "60" }),
        }),
      qty: z.number().multipleOf(5),
    });

    const res = schema["~standard"].validate({ email: "bad", password: "short", qty: 7 });
    const issues = expectValidationIssues(res);

    const mapped = issues.map((i) => mapZodV4Issue(i));
    expect(mapped[0]).toMatchObject({
      code: "validation.invalid_email",
      params: { format: "email" },
    });
    expect(mapped[1]).toMatchObject({
      code: "validation.too_small",
      params: { minimum: 8, origin: "string" },
    });
    expect(mapped[2]).toEqual({
      code: "auth.password_weak",
      params: { minEntropy: "60" },
      message: "Invalid input",
    });
    expect(mapped[3]).toMatchObject({
      code: "validation.not_multiple_of",
      params: { divisor: 5 },
    });
  });

  it("maps real zod/mini issues and supports createZodMiniErrorMap / createZodV4ErrorMap", () => {
    const miniSchema = zm.object({
      email: zm.email(),
      name: zm.string().check(zm.minLength(3)),
    });

    const std = miniSchema["~standard"].validate({ email: "nope", name: "a" });
    const stdIssues = expectValidationIssues(std);

    expect(mapStandardIssue(stdIssues[0])).toMatchObject({
      code: "validation.invalid_email",
      params: { format: "email" },
    });
    expect(mapStandardIssue(stdIssues[1])).toMatchObject({
      code: "validation.too_small",
      params: { minimum: 3, origin: "string" },
    });

    const parsed = miniSchema.safeParse(
      { email: "nope", name: "a" },
      { error: createZodMiniErrorMap() },
    );
    const miniIssues = expectSafeParseFailure(parsed);
    expect(miniIssues[0]?.message.startsWith("\u001Eti:")).toBe(true);
    expect(decodeError(miniIssues[0]?.message)).toMatchObject({
      code: "validation.invalid_email",
    });

    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    const v4Schema = z.object({ name: z.string().min(4) });
    const eager = v4Schema.safeParse({ name: "ab" }, { error: createZodV4ErrorMap({ t: intl.t }) });
    const eagerIssues = expectSafeParseFailure(eager);
    expect(eagerIssues[0]?.message).toBe("Must be at least 4 characters");
  });

  it("maps Valibot v1 BaseIssue and generic Standard Schema issues", () => {
    const valibotMin = {
      kind: "validation",
      type: "min_length",
      input: "ab",
      expected: ">=4",
      received: "2",
      requirement: 4,
      message: "Invalid length",
    };
    expect(mapValibotIssue(valibotMin)).toEqual({
      code: "validation.min_length",
      params: { expected: ">=4", requirement: 4 },
      message: "Invalid length",
    });

    const valibotSchema = {
      kind: "schema",
      type: "string",
      input: 123,
      expected: "string",
      received: "number",
      message: "Invalid type",
    };
    expect(mapStandardIssue(valibotSchema)).toEqual({
      code: "validation.string",
      params: { expected: "string" },
      message: "Invalid type",
    });

    expect(mapStandardIssue({ message: "Custom standard issue", path: ["x"] })).toEqual({
      code: "validation.invalid",
      message: "Custom standard issue",
    });
  });
});

describe("typedintl/forms TanStack Form & live EN -> TH retranslation", () => {
  it("formats mixed errors and live-retranslates EN -> TH without re-validation", async () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    const miniSchema = zm.object({
      email: zm.email(),
      items: zm.array(zm.object({ name: zm.string().check(zm.minLength(3)) })),
    });

    const validation = miniSchema["~standard"].validate({
      email: "bad",
      items: [{ name: "a" }],
    });
    const issues = expectValidationIssues(validation);

    const rawZodIssue = issues[0];
    const rawMiniMinIssue = issues[1];
    const rawValibotIssue = {
      kind: "validation",
      type: "min_length",
      requirement: 5,
      message: "Too short",
    };
    const typedErr = tiError<typeof en>("auth.email_taken", { email: "a@b.com" });
    const encodedStr = encodeError(tiError<typeof en>("validation.required"));
    const descriptor = msg("validation.too_big", { maximum: 10 });
    const serverTranslated = { message: "Gateway refused request #42", translated: true as const };
    const plainStr = "Raw fallback message";

    const fmt = createFormErrorFormatter(intl.t);

    expect(fmt(rawZodIssue)).toBe("Invalid email address");
    expect(fmt(rawMiniMinIssue)).toBe("Must be at least 3 characters");
    expect(fmt(rawValibotIssue)).toBe("Minimum length is 5");
    expect(fmt(typedErr)).toBe("Email a@b.com is already taken");
    expect(fmt(encodedStr)).toBe("This field is required");
    expect(fmt(descriptor)).toBe("Must be at most 10 characters");
    expect(fmt(serverTranslated)).toBe("Gateway refused request #42");
    expect(fmt(plainStr)).toBe("Raw fallback message");
    expect(fmt([typedErr])).toBe("Email a@b.com is already taken");
    expect(fmt(undefined)).toBe("");

    await intl.setLocale("th");

    // Re-formatting the exact same error objects without re-running validation yields Thai!
    expect(formatError(rawZodIssue, intl.t)).toBe("รูปแบบอีเมลไม่ถูกต้อง");
    expect(formatError(rawMiniMinIssue, intl.t)).toBe("ต้องมีอย่างน้อย 3 ตัวอักษร");
    expect(formatError(rawValibotIssue, intl.t)).toBe("ความยาวขั้นต่ำคือ 5");
    expect(formatError(typedErr, intl.t)).toBe("อีเมล a@b.com ถูกใช้งานแล้ว");
    expect(formatError(encodedStr, intl.t)).toBe("กรุณากรอกข้อมูล");
    expect(formatError(descriptor, intl.t)).toBe("ต้องไม่เกิน 10 ตัวอักษร");
    expect(formatError(serverTranslated, intl.t)).toBe("Gateway refused request #42");
    expect(formatError(plainStr, intl.t)).toBe("Raw fallback message");
  });

  it("applies API errors to TanStack Form with fieldMap, channel, ResolvedError, and serverValidate", async () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    const setErrorMap = vi.fn<(...args: unknown[]) => void>();
    const form = { setErrorMap };

    const payload = {
      code: "validation.invalid",
      fields: [
        { path: ["user", "email_address"], code: "auth.email_taken", params: { email: "x@y.io" } },
        { path: "line_items.0.name", code: "validation.too_small", params: { minimum: 4 } },
        { path: "notes", message: "Locked by admin", translated: true },
      ],
    };

    const map = applyTanStackApiErrors(form, payload, {
      channel: "onSubmit",
      fieldMap: {
        "user.email_address": "email",
        "line_items[0].name": "items[0].name",
      },
    });

    expect(setErrorMap).toHaveBeenCalledWith({ onSubmit: map });
    expect(map.form).toEqual({ code: "validation.invalid" });
    expect(formatError(map.fields["email"], intl.t)).toBe("Email x@y.io is already taken");
    expect(formatError(map.fields["items[0].name"], intl.t)).toBe("Must be at least 4 characters");
    expect(formatError(map.fields["notes"], intl.t)).toBe("Locked by admin");

    await intl.setLocale("th");
    expect(formatError(map.fields["email"], intl.t)).toBe("อีเมล x@y.io ถูกใช้งานแล้ว");
    expect(formatError(map.fields["items[0].name"], intl.t)).toBe("ต้องมีอย่างน้อย 4 ตัวอักษร");

    const svResult = toServerValidateResult(
      {
        fields: { "api.email": encodeError(tiError<typeof en>("validation.required")) },
      },
      { fieldMap: mapApiEmailField },
    );
    expect(svResult).toEqual({
      fields: { email: encodeError(tiError<typeof en>("validation.required")) },
    });

    // Also works directly with ResolvedError from typedintl/errors
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    const resolved = resolver.resolve({
      code: "validation.failed",
      fields: [{ path: "email", code: "invalid_email" }],
    });
    const resolvedMap = toServerValidateResult(resolved);
    expect(formatError(resolvedMap.fields["email"], intl.t)).toBe("อีเมล ไม่ถูกต้อง");
  });
});

describe("typedintl/forms React Hook Form & Conform helpers", () => {
  it("resolves Standard Schema (zod/v4 + zod/mini) with criteriaMode and live EN -> TH retranslation", async () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    const schema = z.object({
      email: z.email(),
      password: z
        .string()
        .min(8)
        .refine(() => false, {
          params: tiError<typeof en>("auth.password_weak", { minEntropy: "50" }),
        }),
      items: z.array(z.object({ email: z.email() })),
    });

    const resolver = typedResolver(schema);

    const ok = await resolver({
      email: "a@b.com",
      password: "longenough",
      items: [{ email: "c@d.com" }],
    });
    // .refine(() => false) always fails on password; test clean object too
    expect(ok.values).toEqual({});

    const cleanResolver = typedResolver(
      zm.object({
        email: zm.email(),
        items: zm.array(zm.object({ name: zm.string().check(zm.minLength(3)) })),
      }),
    );
    const valid = await cleanResolver({ email: "a@b.com", items: [{ name: "abc" }] });
    expect(valid).toEqual({
      values: { email: "a@b.com", items: [{ name: "abc" }] },
      errors: {},
    });

    const invalid = await resolver(
      { email: "bad", password: "short", items: [{ email: "bad2" }] },
      undefined,
      { criteriaMode: "all" },
    );
    expect(invalid.values).toEqual({});
    const errs = expectRecord(invalid.errors);
    const emailErr = expectRHFFieldError(errs["email"]);
    const item0 = expectRecord(expectArr(errs["items"])[0]);
    const itemEmailErr = expectRHFFieldError(item0["email"]);
    const passwordErr = expectRHFFieldError(errs["password"]);
    const passwordTypes = expectRecord(passwordErr.types);

    expect(formatFieldError(emailErr, intl.t)).toBe("Invalid email address");
    expect(formatFieldError(itemEmailErr, intl.t)).toBe("Invalid email address");
    expect(Object.keys(passwordTypes)).toEqual(["validation.too_small", "auth.password_weak"]);
    expect(formatFieldError(expectStr(passwordTypes["auth.password_weak"]), intl.t)).toBe(
      "Password needs entropy >= 50",
    );

    await intl.setLocale("th");
    expect(formatFieldError(emailErr, intl.t)).toBe("รูปแบบอีเมลไม่ถูกต้อง");
    expect(formatFieldError(itemEmailErr, intl.t)).toBe("รูปแบบอีเมลไม่ถูกต้อง");
    expect(formatFieldError(expectStr(passwordTypes["auth.password_weak"]), intl.t)).toBe(
      "รหัสผ่านต้องมีความซับซ้อน >= 50",
    );
  });

  it("applies single and payload RHF errors with fieldMap and formats Conform errors", async () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    const calls: Array<[string, { type?: string; message?: string }]> = [];
    const setError: RHFSetErrorFn = (name: string, err: { type?: string; message?: string }) => {
      calls.push([name, err]);
    };

    applyRHFError(setError, "api[0].mail", tiError<typeof en>("validation.required"), {
      fieldMap: { "api[0].mail": "items[0].email" },
    });
    expect(calls[0]?.[0]).toBe("items.0.email");
    expect(formatFieldError(calls[0]?.[1], intl.t)).toBe("This field is required");

    calls.length = 0;
    applyRHFApiErrors(setError, {
      code: "validation.invalid",
      fields: [
        { path: "items[0].email", code: "auth.email_taken", params: { email: "z@y.com" } },
        { path: "note", message: "Manual block", translated: true },
      ],
    });
    expect(calls.map((c) => c[0])).toEqual(["items.0.email", "note", "root.serverError"]);
    expect(formatFieldError(calls[0]?.[1], intl.t)).toBe("Email z@y.com is already taken");
    expect(formatFieldError(calls[1]?.[1], intl.t)).toBe("Manual block");

    const conformFieldErrors = [encodeError(tiError<typeof en>("validation.required")), "Extra"];
    expect(formatConformErrors(conformFieldErrors, intl.t)).toEqual([
      "This field is required",
      "Extra",
    ]);

    const conformSubmission = {
      email: [encodeError(tiError<typeof en>("validation.invalid_email"))],
      password: null,
    };
    expect(formatConformErrors(conformSubmission, intl.t)).toEqual({
      email: ["Invalid email address"],
      password: [],
    });

    await intl.setLocale("th");
    expect(formatFieldError(calls[0]?.[1], intl.t)).toBe("อีเมล z@y.com ถูกใช้งานแล้ว");
    expect(formatConformErrors(conformSubmission, intl.t)).toEqual({
      email: ["รูปแบบอีเมลไม่ถูกต้อง"],
      password: [],
    });
  });
});

const mkSchema = (issues: { path: (string | number)[]; message: string }[]) => ({
  "~standard": {
    version: 1 as const,
    vendor: "t",
    validate: () => ({ issues }),
  },
});

function parentAndChildMessages(errors: Record<string, unknown>): boolean[] {
  const ea = errors["a"];
  const eb = isObj(ea) ? ea["b"] : undefined;
  return [
    isObj(ea) && typeof ea["message"] === "string",
    isObj(eb) && typeof eb["message"] === "string",
  ];
}

describe("typedintl/forms review fixes", () => {
  it("tanstack: routes empty-path errors to form and keeps first error per path", () => {
    const map = extractPayload(
      {
        fields: [
          { path: [], message: "Form bad" },
          { path: ["a"], message: "first" },
          { path: ["a"], message: "second" },
        ],
      },
      "bracket",
    );
    expect(map.form).toBe("Form bad");
    expect(map.fields).toEqual({ a: "first" });
  });

  it("rhf: parent/child errors are order independent; empty path goes to root.serverError", async () => {
    const a = await typedResolver(
      mkSchema([
        { path: ["a", "b"], message: "child" },
        { path: ["a"], message: "parent" },
      ]),
    )({});
    const b = await typedResolver(
      mkSchema([
        { path: ["a"], message: "parent" },
        { path: ["a", "b"], message: "child" },
      ]),
    )({});
    for (const r of [a, b]) {
      expect(parentAndChildMessages(r.errors)).toEqual([true, true]);
    }
    const calls: unknown[][] = [];
    applyRHFApiErrors(
      (...args: unknown[]) => {
        calls.push(args);
      },
      {
        fields: [{ path: [], message: "form-level" }],
      },
    );
    expect(calls[0]?.[0]).toBe("root.serverError");
  });

  it("codec: BigInt/Date encode explicitly and malformed payloads decode to undefined", () => {
    const e = encodeError({
      code: "x",
      params: { n: 10n, d: new Date("2020-01-02T03:04:05.000Z") },
    });
    expect(decodeError(e)).toEqual({
      code: "x",
      params: { n: "10", d: "2020-01-02T03:04:05.000Z" },
    });
    expect(decodeError("\u001Eti:{garbage")).toBeUndefined();
  });

  it("path: unsafe segment rejects the whole path; dotted canonical indices stay indices", () => {
    expect(parseFieldPath("user.__proto__.isAdmin")).toEqual([]);
    expect(parseFieldPath("items.0.x")).toEqual(["items", 0, "x"]);
    expect(parseFieldPath("items[0].x")).toEqual(["items", 0, "x"]);
  });
});

describe("typedintl/forms formErrors and untranslated errors", () => {
  const catalog = {
    signup: {
      name: { required: "Enter a name", tooLong: "Use at most {max} characters" },
    },
  } as const;
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
  const t = intl.t.scope("signup");
  const error = formErrors<(typeof catalog)["signup"]>();

  it("encodes a namespace's codes for a schema and formats them with its translator", () => {
    const schema = z.object({
      name: z
        .string()
        .min(1, error("name.required"))
        .max(3, error("name.tooLong", { max: "3" })),
    });
    const empty = expectSafeParseFailure(schema.safeParse({ name: "" }));
    const long = expectSafeParseFailure(schema.safeParse({ name: "Adaline" }));

    expect(decodeError(error("name.required"))).toEqual({ code: "name.required" });
    expect(formatError(empty, t, { namespace: "" })).toBe("Enter a name");
    expect(formatError(long, t, { namespace: "" })).toBe("Use at most 3 characters");
  });

  it("formats nothing for an object that is no issue, even where validation.invalid exists", () => {
    const withGeneric = createIntl({
      defaultLocale: "en",
      locales: { en: { validation: { invalid: "Invalid" } } },
    });
    // A form library's marker in a field's errors: no message, code or type.
    expect(formatError({ typedRefusals: ["start"] }, withGeneric.t)).toBe("");
    expect(formatError({}, withGeneric.t)).toBe("");
    // A code-less issue still maps to the generic code.
    expect(formatError({ message: "Bad" }, withGeneric.t)).toBe("Invalid");
  });

  it("hides plain strings and untranslated library issues with untranslated: hide", () => {
    const issues = expectSafeParseFailure(z.object({ n: z.number() }).safeParse({ n: "x" }));
    const hide = { namespace: "", untranslated: "hide" } as const;

    expect(formatError("Required", t, hide)).toBe("");
    expect(formatError(issues, t, hide)).toBe("");
    expect(formatError(error("name.required"), t, hide)).toBe("Enter a name");
    expect(formatError("Required", t, { namespace: "" })).toBe("Required");
    expect(formatError(issues, t, { namespace: "" }).length).toBeGreaterThan(0);
    expect(createFormErrorFormatter(t, hide)(error("name.required"))).toBe("Enter a name");
  });

  it("shows untranslated errors in development and tests, and hides them in production, by default", () => {
    const issues = expectSafeParseFailure(z.object({ n: z.number() }).safeParse({ n: "x" }));
    const missing = msg("signup.name.unknown");
    const options = { namespace: "" } as const;
    try {
      vi.stubEnv("NODE_ENV", "production");
      expect(formatError("Required", t, options)).toBe("");
      expect(formatError(issues, t, options)).toBe("");
      expect(formatError(missing, intl.t, options)).toBe("");
      expect(createFormErrorFormatter(t, options)("Required")).toBe("");
      // The generic message, when the catalog has one, before nothing; "hide" means nothing.
      const withGeneric = createIntl({
        defaultLocale: "en",
        locales: { en: { validation: { invalid: "Check this field." } } },
      });
      expect(formatError("Required", withGeneric.t)).toBe("Check this field.");
      expect(formatError(msg("signup.gone"), withGeneric.t)).toBe("Check this field.");
      expect(formatError("Required", withGeneric.t, { untranslated: "hide" })).toBe("");
      // Translated errors show either way, and an explicit option still wins.
      expect(formatError(error("name.required"), t, options)).toBe("Enter a name");
      expect(formatError("Required", t, { ...options, untranslated: "show" })).toBe("Required");
      vi.stubEnv("NODE_ENV", "development");
      expect(formatError("Required", t, options)).toBe("Required");
      expect(formatError(issues, t, options).length).toBeGreaterThan(0);
      // An encoded key the catalog lacks follows the same rule: its key, so the gap is seen.
      expect(formatError(missing, intl.t, options)).toBe("signup.name.unknown");
      expect(formatError(missing, intl.t, { ...options, untranslated: "hide" })).toBe("");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("renders a raw-encoded code through its render entry, before the translator", () => {
    const tooLong = error.raw("name.tooLong", { maxBytes: 2048 });
    const render = {
      "name.tooLong": (params: Readonly<Record<string, unknown>>) =>
        typeof params["maxBytes"] === "number"
          ? t("name.tooLong", { max: String(params["maxBytes"] / 1024) })
          : undefined,
    };

    expect(decodeError(tooLong)).toEqual({ code: "name.tooLong", params: { maxBytes: 2048 } });
    expect(formatError(tooLong, t, { namespace: "", render })).toBe("Use at most 2 characters");
    expect(formatError(error("name.required"), t, { namespace: "", render })).toBe("Enter a name");
    expect(
      formatError(error.raw("name.tooLong", {}), t, {
        namespace: "",
        render,
        untranslated: "hide",
      }),
    ).toBe("");
    // Only own entries render: a code named like an Object method is translated as usual.
    expect(formatError("toString", t, { namespace: "", render, untranslated: "hide" })).toBe("");
  });

  it("skips a namespace without the code through t.has, even when missing messages read as copy", () => {
    const shared = { auth: { email: "Enter an email" }, fields: { tooLong: "Too long" } } as const;
    const production = createIntl({
      defaultLocale: "en",
      locales: { en: shared },
      missing: () => "Something is missing",
    });
    const options = { namespace: "", untranslated: "hide" } as const;
    const auth = createFormErrorFormatter(production.t.scope("auth"), options);
    const fields = createFormErrorFormatter(production.t.scope("fields"), options);
    const formatBoth = (issue: unknown): string => auth(issue) || fields(issue);

    expect(formatBoth(encodeError({ code: "email" }))).toBe("Enter an email");
    expect(formatBoth(encodeError({ code: "tooLong" }))).toBe("Too long");
    expect(formatBoth(encodeError({ code: "nowhere" }))).toBe("");
  });
});

describe("typedintl/forms onUntranslated", () => {
  const catalog = {
    page: { title: { required: "Enter a title" } },
    shared: { email: { invalid: "Enter a valid email" } },
  } as const;
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
  const error = formErrors<typeof catalog>();
  const pageT = intl.t.scope("page");
  const sharedT = intl.t.scope("shared");

  it("chains a namespace's formatter to the next one, with no code lookup of its own", () => {
    const shared = createFormErrorFormatter(sharedT, { namespace: "", untranslated: "hide" });
    const page = createFormErrorFormatter(pageT, {
      namespace: "",
      untranslated: "hide",
      onUntranslated: ({ error: issue }) => shared(issue) || undefined,
    });
    const pageError = formErrors<(typeof catalog)["page"]>();
    const sharedError = formErrors<(typeof catalog)["shared"]>();

    expect(page(pageError("title.required"))).toBe("Enter a title");
    expect(page(sharedError("email.invalid"))).toBe("Enter a valid email");
    expect(page({ message: sharedError("email.invalid") })).toBe("Enter a valid email");
    expect(page("A library's own text")).toBe("");
  });

  it("tries several translators in order, mapping each error once", () => {
    const translate = createFormErrorFormatter([pageT, sharedT], {
      namespace: "",
      untranslated: "hide",
    });
    const pageError = formErrors<(typeof catalog)["page"]>();
    const sharedError = formErrors<(typeof catalog)["shared"]>();
    const both = { page: { title: { required: "Page copy" } }, title: { required: "Shared copy" } };
    const overlap = createIntl({ defaultLocale: "en", locales: { en: both } });
    const first = createFormErrorFormatter([overlap.t.scope("page"), overlap.t], { namespace: "" });

    expect(translate(pageError("title.required"))).toBe("Enter a title");
    expect(translate(sharedError("email.invalid"))).toBe("Enter a valid email");
    expect(translate({ message: sharedError("email.invalid") })).toBe("Enter a valid email");
    expect(translate([{ code: "custom", message: "Library text", path: [] }])).toBe("");
    expect(translate("A library's own text")).toBe("");
    expect(first(encodeError({ code: "title.required" }))).toBe("Page copy");
    expect(formatError(sharedError("email.invalid"), [pageT, sharedT], { namespace: "" })).toBe(
      "Enter a valid email",
    );
    expect(formatError(pageError("title.required"), [], { namespace: "" })).toBe("title.required");
  });

  it("receives each untranslated error with its code and text, and shows what it returns", () => {
    const seen: UntranslatedFormError[] = [];
    const translate = createFormErrorFormatter(pageT, {
      namespace: "",
      untranslated: "hide",
      onUntranslated: (found) => {
        seen.push(found);
        return found.code === "missing.code" ? "Something went wrong" : undefined;
      },
    });
    const issue = { code: "too_small", message: "Too small", path: ["title"], minimum: 3 };

    expect(translate(error("page.title.required"))).toBe("");
    expect(translate(encodeError({ code: "missing.code" }))).toBe("Something went wrong");
    expect(translate("Plain text")).toBe("");
    expect(translate(issue)).toBe("");
    expect(translate({ $typedintl: 1, key: "nowhere" })).toBe("");
    expect(seen).toEqual([
      {
        error: error("page.title.required"),
        code: "page.title.required",
        text: "page.title.required",
      },
      { error: encodeError({ code: "missing.code" }), code: "missing.code", text: "missing.code" },
      { error: "Plain text", code: undefined, text: "Plain text" },
      { error: issue, code: "validation.too_small", text: "Too small" },
      { error: { $typedintl: 1, key: "nowhere" }, code: "nowhere", text: "nowhere" },
    ]);
  });

  it("is not called for a translated error, and falls back to untranslated when it returns undefined", () => {
    const onUntranslated = vi.fn<NonNullable<IssueMapOptions["onUntranslated"]>>();
    const translate = createFormErrorFormatter(pageT, { namespace: "", onUntranslated });

    expect(translate(formErrors<(typeof catalog)["page"]>()("title.required"))).toBe(
      "Enter a title",
    );
    expect(translate({ message: "Done already", translated: true })).toBe("Done already");
    expect(onUntranslated).not.toHaveBeenCalled();
    expect(translate("Plain text")).toBe("Plain text");
    expect(onUntranslated).toHaveBeenCalledOnce();
  });
});

describe("formErrors().rendered", () => {
  const catalog = {
    quiz: { timeLimit: { max: "Set a time limit of {duration} or less." } },
  } as const;
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
  const error = formErrors<typeof catalog>();
  const tooLong = error.rendered("quiz.timeLimit.max", { maximum: "number" });
  const formatter = createFormErrorFormatter(intl.t, {
    namespace: "",
    untranslated: "hide",
    render: {
      ...tooLong.render(({ maximum }) =>
        intl.t(tooLong.code, { duration: `${String(maximum / 60)} hours` }),
      ),
    },
  });

  it("encodes the code with its values and renders it from them", () => {
    const encoded = tooLong({ maximum: 120 });

    expect(decodeError(encoded)).toEqual({ code: "quiz.timeLimit.max", params: { maximum: 120 } });
    expect(formatter(encoded)).toBe("Set a time limit of 2 hours or less.");
    expect(tooLong.code).toBe("quiz.timeLimit.max");
    expect(tooLong.shape).toEqual({ maximum: "number" });
  });

  it("does not run the renderer for values of another shape", () => {
    const wrongKind = encodeError({ code: "quiz.timeLimit.max", params: { maximum: "120" } });
    const missing = encodeError({ code: "quiz.timeLimit.max", params: {} });

    expect(formatter(wrongKind)).toBe("");
    expect(formatter(missing)).toBe("");
  });
});
