import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  assertValidRegistry,
  createErrorClient,
  createProblems,
  defineErrors,
  p,
  ProblemError,
  problemSerializer,
  toRegistryJson,
  validateRegistry,
  validationCodes,
  type ErrorClientIssue,
  type ErrorRegistry,
  type Problem,
} from "../../src/errors/index.js";
import { problemHandler } from "../../src/server/hono/problem.js";
import { apiErrors, createErrorsIntl, type ApiErrors } from "../fixtures/error-contract.js";

function setup(onIssue?: (issue: ErrorClientIssue) => void) {
  const intl = createErrorsIntl();
  const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
  const problems = createProblems(apiErrors, { requestId: () => "req_1", onInternal });
  const errors = createErrorClient(apiErrors, { intl, timeZone: "UTC", onIssue });
  return { intl, problems, errors, onInternal };
}

/** Server throws → wire → client decodes. */
async function roundTrip(error: unknown) {
  const { problems, errors } = setup();
  const response = problems.toResponse(error);
  const problem = await errors.parse(response);
  return { problem, message: errors.message(problem), errors };
}

describe("defineErrors", () => {
  it("merges presets and transport codes and keeps the registry as data", () => {
    expect(Object.keys(apiErrors.codes)).toEqual(
      expect.arrayContaining([
        "auth.email_taken",
        "validation.min_length",
        "request.not_found",
        "network.offline",
        "network.timeout",
        "network.aborted",
        "response.invalid",
        "internal.unexpected",
      ]),
    );
    expect(apiErrors.domains.map((domain) => domain.id)).toEqual(
      expect.arrayContaining(["auth", "validation", "request", "network", "internal"]),
    );
    expect(apiErrors.enums).toEqual({
      length_unit: ["characters", "items"],
      plan: ["free", "pro"],
    });
    // `optional()` builders are not part of the JSON.
    expect(JSON.parse(JSON.stringify(apiErrors.codes["credits.insufficient"]))).toEqual({
      status: 402,
      params: {
        required: { type: "integer" },
        balance: { type: "integer" },
        resetsAt: { type: "datetime", optional: true },
      },
    });
  });

  it("lets a registry redeclare a transport code", () => {
    const registry = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: [],
      codes: { "network.offline": { origin: "client", surface: "screen" } },
    });
    expect(registry.codes["network.offline"]).toEqual({ origin: "client", surface: "screen" });
  });

  it("throws on invalid registries in development, when a client or problem factory is made", () => {
    const registry = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["auth"],
      // The no-prefix rule is runtime-only (O(n²) at the type level).
      codes: { "auth.email": { status: 409 }, "auth.email.taken": { status: 409 } },
    });
    expect(() => createProblems(registry)).toThrow(/"auth.email" is a prefix of this code/u);
    expect(() =>
      createErrorClient(registry, {
        intl: { getLocale: () => "en", has: () => false, t: (key: string) => key },
      }),
    ).toThrow(/"auth.email" is a prefix of this code/u);
  });
});

describe("validateRegistry", () => {
  const base = { name: "api", version: "1.0.0", domains: [{ id: "auth" }] };
  const messages = (codes: unknown, extra: object = {}) =>
    validateRegistry({ ...base, ...extra, codes }).map(
      (issue) => `${issue.path}: ${issue.message}`,
    );

  it("accepts a valid JSON registry", () => {
    expect(
      messages({ "auth.email_taken": { status: 409, params: { email: { type: "string" } } } }),
    ).toEqual([]);
  });

  it("reports naming, domain, reserved and retired violations", () => {
    const issues = messages(
      {
        "Auth.x": { status: 400 },
        "billing.x": { status: 400 },
        "auth.a.b.c.d": { status: 400 },
        "auth.locked": { status: 423 },
        "enums.x": { status: 400 },
      },
      { retired: [{ code: "auth.locked", since: "1.0.0" }] },
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^codes\.Auth\.x: code must match/u),
        'codes.billing.x: first segment "billing" is not a declared domain',
        expect.stringMatching(/^codes\.auth\.a\.b\.c\.d: code must match/u),
        "codes.auth.locked: code is retired and can never be redefined",
        'codes.enums.x: first segment "enums" is reserved for catalog sections',
      ]),
    );
  });

  it("reports the no-prefix rule, params, status and enum problems", () => {
    const issues = messages(
      {
        "auth.email": { status: 409 },
        "auth.email.taken": { status: 409 },
        "auth.bad_params": {
          status: 400,
          params: {
            a: { type: "uuid" },
            b: { type: "enum", enum: "missing" },
            c: { type: "object", fields: { x: { type: "string" } } },
            d: { type: "list", of: { type: "list", of: { type: "string" } } },
            "1x": { type: "string" },
          },
        },
        "auth.no_status": {},
        "auth.bad_surface": { status: 400, surface: "modal", origin: "edge" },
        "auth.old": { status: 400, deprecated: { replacedBy: "auth.new" } },
      },
      { enums: { unit: ["a", "a", "b c"] }, version: "1" },
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        'codes.auth.email.taken: code "auth.email" is a prefix of this code (no code may prefix another)',
        expect.stringMatching(/^codes\.auth\.bad_params\.params\.a: must be \{ type \}/u),
        'codes.auth.bad_params.params.b.enum: must name a declared enum (got "missing")',
        "codes.auth.bad_params.params.c: object params are only allowed as list items",
        "codes.auth.bad_params.params.d.of: lists cannot be nested",
        "codes.auth.bad_params.params.1x: param names must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$",
        "codes.auth.no_status.status: required unless origin is client",
        "codes.auth.bad_surface.surface: must be one of toast, field, form, screen",
        "codes.auth.bad_surface.origin: must be server, client or both",
        'codes.auth.old.deprecated.replacedBy: "auth.new" is not a code of this registry',
        'enums.unit: duplicate value "a"',
        'enums.unit: value "b c" must match ^[A-Za-z0-9][A-Za-z0-9_]{0,63}$',
        "version: must be a semver version such as 1.0.0",
      ]),
    );
  });

  it("rejects non-objects and assertValidRegistry throws a readable error", () => {
    expect(validateRegistry(null)).toEqual([{ path: "", message: "registry must be an object" }]);
    expect(() => {
      assertValidRegistry({ ...base, codes: { "x.y": { status: 400 } } });
    }).toThrow(
      '[typedintl] Invalid error registry "api":\n  - codes.x.y: first segment "x" is not a declared domain',
    );
  });
});

describe("round trip: server → wire → client, per param type", () => {
  it.each([
    [
      "string",
      "auth.email_taken",
      { email: "a@example.com" },
      "a@example.com is already registered.",
    ],
    [
      "integer",
      "credits.insufficient",
      { required: 3, balance: 1 },
      "You need 3 credits; you have 1.",
    ],
    ["number", "credits.ratio", { ratio: 1.5 }, "Ratio 1.5 is too high."],
    ["boolean", "credits.trial", { active: true }, "Trial active."],
    ["enum", "credits.plan", { plan: "pro" }, "Requires the Pro plan."],
    [
      "money",
      "checkout.price_changed",
      { total: { amountMinor: 123_450, currency: "THB" } },
      "Total is now THB\u00A01,234.50.",
    ],
    ["date", "checkout.expires", { on: "2026-09-30" }, "Expires on Sep 30, 2026."],
    ["currency", "checkout.currency", { currency: "USD" }, "US Dollar is not supported."],
    [
      "list of objects",
      "checkout.unavailable",
      {
        items: [
          { name: "Tea", sku: "t1" },
          { name: "Cake", sku: "c1" },
        ],
      },
      "Unavailable: Tea and Cake.",
    ],
    ["list of strings", "files.tags", { tags: ["a", "b", "c"] }, "Bad tags: a, b, and c."],
  ] as const)("%s", async (_type, code, params, expected) => {
    const { problems } = setup();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it.each loses the per-row code/params correlation.
    const error = (problems.problem as (code: string, params: object) => unknown)(code, params);
    const { problem, message } = await roundTrip(error);
    expect(problem).toMatchObject({
      kind: "known",
      code,
      params,
      status: apiErrors.codes[code].status,
    });
    expect(message).toBe(expected);
  });

  it("datetime: Date input is sent as RFC 3339 UTC and rendered in the client time zone", async () => {
    const { problems } = setup();
    const error = problems.problem("auth.locked", {
      until: new Date(Date.UTC(2026, 8, 30, 16, 59, 59)),
      attempts: 1,
    });
    const body = problems.toBody(error).body;
    expect(body.params).toEqual({ until: "2026-09-30T16:59:59Z", attempts: 1 });
    const { problem, message } = await roundTrip(error);
    expect(problem).toMatchObject({ kind: "known", params: { until: "2026-09-30T16:59:59Z" } });
    expect(message).toBe("Locked until Sep 30, 2026, 4:59 PM after 1 attempt.");
  });

  it("bytes and duration_seconds", async () => {
    const { problems } = setup();
    const { message } = await roundTrip(
      problems.problem("files.too_large", { size: 1536, wait: 30 }),
    );
    expect(message).toMatch(/^File is 1\.5 kB; wait 30 sec/u);
  });

  it("decoded problems stay JSON-native", async () => {
    const { problems } = setup();
    const { problem } = await roundTrip(
      problems.problem("checkout.price_changed", { total: { amountMinor: 100, currency: "USD" } }),
    );
    expect(JSON.parse(JSON.stringify(problem))).toEqual(problem);
  });
});

describe("createProblems", () => {
  it("renders the wire profile", () => {
    const { problems } = setup();
    const { status, headers, body } = problems.toBody(
      problems.problem("auth.email_taken", { email: "a@example.com" }),
    );
    expect(status).toBe(409);
    expect(headers.get("Content-Type")).toBe("application/problem+json");
    expect(headers.get("Typedintl-Contract")).toBe("example-api@1.0.0");
    expect(body).toEqual({
      type: "https://errors.example.com/auth.email_taken",
      title: "Email already registered",
      status: 409,
      instance: "urn:typedintl:example-api:request:req_1",
      code: "auth.email_taken",
      params: { email: "a@example.com" },
      requestId: "req_1",
      retryable: false,
    });
  });

  it("sends detail only for safeDetails codes below 500, plus retryAfter", () => {
    const { problems } = setup();
    const safe = problems.toBody(
      problems.problem("auth.rate_limited", {}, { detail: "Try later", retryAfter: 30 }),
    );
    expect(safe.body).toMatchObject({ detail: "Try later", retryAfter: 30, retryable: true });
    expect(safe.headers.get("Retry-After")).toBe("30");
    const unsafe = problems.toBody(
      problems.problem("auth.email_taken", { email: "x" }, { detail: "SELECT * FROM users" }),
    );
    expect(unsafe.body.detail).toBeUndefined();
  });

  it("turns unknown errors into internal.unexpected without leaking", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(apiErrors, { onInternal, contractHeader: false });
    const secret = new Error("db password is hunter2");
    const { status, headers, body } = problems.toBody(secret);
    expect(status).toBe(500);
    expect(headers.has("Typedintl-Contract")).toBe(false);
    expect(body).toMatchObject({
      code: "internal.unexpected",
      title: "Unexpected error",
      retryable: false,
    });
    expect(JSON.stringify(body)).not.toContain("hunter2");
    expect(body.requestId).toMatch(/^req_/u);
    expect(onInternal).toHaveBeenCalledWith(secret, body.requestId);
    // Problems of another registry are unknown too.
    expect(
      problems.toBody(new ProblemError({ code: "other.code", params: {}, fields: [] })).status,
    ).toBe(500);
  });

  it("re-validates params in development", () => {
    const { problems, onInternal } = setup();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- simulates an untyped JS caller
    const error = (problems.problem as (code: string, params: object) => unknown)(
      "auth.email_taken",
      { email: 1 },
    );
    expect(problems.toBody(error).body.code).toBe("internal.unexpected");
    expect(String(onInternal.mock.calls[0]?.[0])).toContain(
      "Invalid problem params (auth.email_taken: email)",
    );
    const lenient = createProblems(apiErrors, { validateParams: false });
    expect(lenient.toBody(error).body.code).toBe("auth.email_taken");
  });

  it("localizes title/detail on request and sets Content-Language", () => {
    const problems = createProblems(apiErrors, {
      localize: (code, params, locale) => ({
        title: `${code}@${locale}`,
        detail: JSON.stringify(params),
      }),
    });
    const { headers, body } = problems.toBody(
      problems.problem("auth.email_taken", { email: "x" }),
      {
        locale: "th",
      },
    );
    expect(body).toMatchObject({ title: "auth.email_taken@th", detail: '{"email":"x"}' });
    expect(headers.get("Content-Language")).toBe("th");
  });

  it("field() and validation() build errors[]", () => {
    const { problems } = setup();
    const error = problems.validation([
      problems.field(["items", 0, "name"], "validation.required"),
      problems.field("email", "auth.email_taken", { email: "x" }),
    ]);
    expect(problems.isProblem(error)).toBe(true);
    expect(problems.isProblem(new Error("x"))).toBe(false);
    expect(problems.toBody(error).body).toMatchObject({
      status: 422,
      code: "validation.failed",
      errors: [
        { field: "items.0.name", code: "validation.required" },
        { field: "email", code: "auth.email_taken", params: { email: "x" } },
      ],
    });
  });

  it("toResponse returns a Web Response", async () => {
    const { problems } = setup();
    const response = problems.toResponse(problems.problem("request.not_found"));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "request.not_found" });
  });
});

describe("Zod → registry codes (shared by server and client)", () => {
  const schema = z.object({
    email: z.email(),
    password: z.string().min(8),
    name: z.string().max(3),
    pin: z.string().length(4),
    age: z.number().min(18),
    tags: z.array(z.string()).min(1),
    role: z.enum(["admin", "user"]),
    nickname: z.string(),
    coupon: z
      .string()
      .refine(() => false, { params: { code: "auth.email_taken", params: { email: "c" } } }),
  });
  const input = {
    email: "nope",
    password: "short",
    name: "abcd",
    pin: "1",
    age: 3,
    tags: [],
    role: "x",
    coupon: "x",
  };

  it("problems.validation(issues) maps every issue", () => {
    const { problems } = setup();
    const result = schema.safeParse(input);
    expect(result.success).toBe(false);
    const body = problems.toBody(problems.validation(result.error?.issues ?? [])).body;
    expect(body.errors).toEqual([
      { field: "email", code: "validation.format", params: { format: "email" } },
      { field: "password", code: "validation.min_length", params: { min: 8, unit: "characters" } },
      { field: "name", code: "validation.max_length", params: { max: 3, unit: "characters" } },
      { field: "pin", code: "validation.length", params: { length: 4, unit: "characters" } },
      { field: "age", code: "validation.min", params: { min: 18 } },
      { field: "tags", code: "validation.min_length", params: { min: 1, unit: "items" } },
      { field: "role", code: "validation.one_of", params: { values: ["admin", "user"] } },
      { field: "nickname", code: "validation.required" },
      { field: "coupon", code: "auth.email_taken", params: { email: "c" } },
    ]);
  });

  it("the client renders the decoded field errors", async () => {
    const { problems, errors } = setup();
    const result = schema.safeParse(input);
    const problem = await errors.parse(
      problems.toResponse(problems.validation(result.error?.issues ?? [])),
    );
    expect(errors.present(problem).fields.map((field) => field.message)).toEqual([
      "Invalid email.",
      "Must be at least 8 characters.",
      "Must be at most 3 characters.",
      "Must be exactly 4 long.",
      "Must be at least 18.",
      "Must be at least 1 character.",
      "Choose one of admin and user.",
      "Required.",
      "c is already registered.",
    ]);
  });
});

describe("createErrorClient decoding", () => {
  it("degrades when required params are missing and renders the title", () => {
    const issues: ErrorClientIssue[] = [];
    const { errors } = setup((issue) => {
      issues.push(issue);
    });
    const problem = errors.from({ type: "x", status: 409, code: "auth.email_taken" });
    expect(problem).toMatchObject({
      kind: "degraded",
      code: "auth.email_taken",
      invalid: ["email"],
    });
    expect(errors.message(problem)).toBe("Email taken");
    expect(issues).toContainEqual({
      kind: "invalid-params",
      code: "auth.email_taken",
      invalid: ["email"],
    });
  });

  it("degraded without a title falls back to the generic copy", () => {
    const { errors } = setup();
    const problem = errors.from({
      code: "credits.insufficient",
      status: 402,
      params: { required: "3" },
    });
    expect(problem.kind).toBe("degraded");
    expect(errors.message(problem)).toBe("That didn't work. Check and try again.");
  });

  it("unknown codes use the generic copy by status class and show a support id", () => {
    const issues: ErrorClientIssue[] = [];
    const { errors } = setup((issue) => {
      issues.push(issue);
    });
    const problem = errors.from({
      type: "x",
      status: 418,
      code: "teapot.brewing",
      requestId: "req_9",
    });
    expect(problem).toMatchObject({ kind: "unknown", code: "teapot.brewing", supportId: "req_9" });
    const presentation = errors.present(problem);
    expect(presentation).toMatchObject({
      surface: "toast",
      message: "That didn't work. Check and try again.",
      supportText: "Error ID: req_9",
    });
    expect(issues).toContainEqual({ kind: "unknown-code", code: "teapot.brewing" });
  });

  it("unknown enum values do not degrade and use the _other label", () => {
    const issues: ErrorClientIssue[] = [];
    const { errors } = setup((issue) => {
      issues.push(issue);
    });
    const problem = errors.from({
      code: "credits.plan",
      status: 403,
      params: { plan: "enterprise" },
    });
    expect(problem.kind).toBe("known");
    expect(errors.message(problem)).toBe("Requires the another plan.");
    expect(issues).toContainEqual({
      kind: "unknown-enum-value",
      code: "credits.plan",
      param: "plan",
      enum: "plan",
      value: "enterprise",
    });
  });

  it("maps transport failures", async () => {
    const { errors } = setup();
    const offline = await errors.parse(new TypeError("Failed to fetch"));
    expect(offline).toMatchObject({ kind: "known", code: "network.offline", retryable: true });
    expect(errors.message(offline)).toBe("You appear to be offline.");
    const aborted = await errors.parse(new DOMException("aborted", "AbortError"));
    expect(errors.present(aborted).surface).toBe("silent");
    expect((await errors.parse(new DOMException("t", "TimeoutError"))).code).toBe(
      "network.timeout",
    );
    const bug = errors.from(new TypeError("x is not a function"));
    expect(bug.kind).toBe("unknown");
  });

  it("maps non-JSON bodies and 5xx", async () => {
    const { errors } = setup();
    const html = await errors.parse(new Response("<html>", { status: 404 }));
    expect(html).toMatchObject({ kind: "unknown", code: undefined, status: 404, retryable: false });
    const ok = await errors.parse(new Response("<html>", { status: 200 }));
    expect(ok).toMatchObject({ code: "response.invalid", status: 200 });
    const gateway = await errors.parse(new Response("<html>", { status: 502 }));
    expect(gateway).toMatchObject({ code: "internal.unexpected", status: 502, retryable: true });
    expect(gateway.supportId).toMatch(/^c_/u);
    const odd = await errors.parse(
      Response.json({ code: "db.down", title: "x", status: 503 }, { status: 503 }),
    );
    expect(odd).toMatchObject({ kind: "known", code: "internal.unexpected", status: 503 });
    expect(errors.present(odd).supportText).toMatch(/^Error ID: c_/u);
  });

  it("reports contract skew", async () => {
    const issues: ErrorClientIssue[] = [];
    const { errors } = setup((issue) => {
      issues.push(issue);
    });
    await errors.parse(
      Response.json(
        { type: "x", status: 404, code: "request.not_found" },
        { status: 404, headers: { "Typedintl-Contract": "example-api@2.0.0" } },
      ),
    );
    expect(issues).toContainEqual({
      kind: "contract-skew",
      server: "example-api@2.0.0",
      client: "example-api@1.0.0",
    });
  });

  it("is() narrows, present() exposes title/action, throwIfProblem throws", async () => {
    const { errors, problems } = setup();
    const problem: Problem<ApiErrors> = errors.from(
      problems.problem("auth.email_taken", { email: "x" }),
    );
    expect(errors.is(problem, "auth.email_taken")).toBe(true);
    expect(errors.is(problem, "auth.locked")).toBe(false);
    const email = errors.is(problem, "auth.email_taken") ? problem.params.email : undefined;
    expect(email).toBe("x");
    expect(errors.present(problem)).toMatchObject({
      surface: "field",
      title: "Email taken",
      action: "Sign in instead",
      message: "x is already registered.",
    });
    const ok = new Response("{}", { status: 200 });
    await expect(errors.throwIfProblem(ok)).resolves.toBe(ok);
    await expect(
      errors.throwIfProblem(problems.toResponse(problems.problem("request.not_found"))),
    ).rejects.toMatchObject({ problem: { kind: "known", code: "request.not_found" } });
  });

  it("drops server detail unless safeDetails, keeps it otherwise", () => {
    const { errors } = setup();
    expect(
      errors.from({ type: "x", status: 429, code: "auth.rate_limited", detail: "wait" }).detail,
    ).toBe("wait");
    expect(
      errors.from({
        type: "x",
        status: 409,
        code: "auth.email_taken",
        params: { email: "x" },
        detail: "sql",
      }).detail,
    ).toBeUndefined();
  });

  it("missing messages fall back and are reported", () => {
    const issues: ErrorClientIssue[] = [];
    const errors = createErrorClient(apiErrors, {
      intl: { t: (): string => "", getLocale: () => "en" },
      onIssue: (issue) => {
        issues.push(issue);
      },
    });
    expect(
      errors.message(
        errors.from({ code: "auth.email_taken", status: 409, params: { email: "x" } }),
      ),
    ).toBe("Email already registered");
    expect(errors.message(errors.from({ code: "request.malformed", status: 400 }))).toBe(
      "Malformed request",
    );
    expect(issues).toContainEqual({
      kind: "missing-message",
      code: "auth.email_taken",
      key: "errors.auth.email_taken.message",
    });
  });

  it("re-renders in the active locale", async () => {
    const { errors, intl } = setup();
    const problem = errors.from({ code: "credits.plan", status: 403, params: { plan: "free" } });
    expect(errors.message(problem)).toBe("Requires the Free plan.");
    await intl.setLocale("th");
    expect(errors.message(problem)).toBe("ต้องใช้แพ็กเกจ ฟรี");
  });
});

describe("problemSerializer", () => {
  it("round-trips a ProblemError through JSON", () => {
    const { errors, problems } = setup();
    const error = new ProblemError(
      errors.from(problems.problem("auth.email_taken", { email: "x" })),
    );
    expect(problemSerializer.test(error)).toBe(true);
    expect(problemSerializer.test(new Error("x"))).toBe(false);
    const restored = problemSerializer.fromJSON(
      JSON.parse(JSON.stringify(problemSerializer.toJSON(error))),
    );
    expect(restored).toBeInstanceOf(ProblemError);
    // The restored payload is a wire document: the client decodes it through the registry again.
    expect(errors.from(restored)).toEqual(error.problem);
    expect(
      errors.from(problemSerializer.fromSerializable(problemSerializer.toSerializable(error))),
    ).toEqual(error.problem);
  });
});

/** A Hono `HTTPException` look-alike. */
const httpException = (status: number) =>
  Object.assign(new Error("x"), { status, getResponse: () => new Response("own", { status }) });

describe("problemHandler (Hono)", () => {
  it("renders problems with Content-Language from c.var.locale", async () => {
    const problems = createProblems(apiErrors, { localize: () => ({ title: "แปล" }) });
    const handler = problemHandler(problems);
    const response = handler(problems.problem("request.not_found"), { var: { locale: "th" } });
    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Language")).toBe("th");
    expect(await response.json()).toMatchObject({ code: "request.not_found", title: "แปล" });
  });

  it("maps HTTPException-like errors", async () => {
    const problems = createProblems(apiErrors);
    const handler = problemHandler(problems, { locale: () => undefined });
    expect(await handler(httpException(413), {}).json()).toMatchObject({
      code: "request.body_too_large",
    });
    expect(await handler(httpException(401), {}).text()).toBe("own");
    expect((await handler(httpException(503), {}).json()) as unknown).toMatchObject({
      code: "internal.unexpected",
    });
  });
});

describe("toRegistryJson", () => {
  it("projects canonically and strips internal data for --public", () => {
    const json = toRegistryJson(apiErrors);
    expect(json).toMatchObject({
      $schema: "https://unpkg.com/@typedintl/core/schema/errors-registry-1.json",
      name: "example-api",
      codes: {
        "auth.email_taken": {
          origin: "server",
          retryable: false,
          safeDetails: false,
          surface: "field",
          params: { email: { type: "string" } },
        },
        "files.secret": { visibility: "internal", description: "Storage outage" },
      },
    });
    const pub = toRegistryJson(apiErrors, { public: true });
    expect(JSON.stringify(pub)).not.toContain("files.secret");
    expect(JSON.stringify(pub)).not.toContain("description");
    expect(Object.keys(toRegistryJson(validationCodes))).toEqual([
      "$schema",
      "codes",
      "domains",
      "enums",
      "name",
      "retired",
      "surfaces",
      "version",
    ]);
  });

  it("keeps params named like documentation fields", () => {
    const registry = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["auth"],
      codes: { "auth.x": { status: 400, params: { description: p.string() } } },
    });
    expect(toRegistryJson(registry, { public: true })).toMatchObject({
      codes: { "auth.x": { params: { description: { type: "string" } } } },
    });
  });
});

describe("JSON Schema (typedintl/errors-registry@1)", () => {
  // zod's converter covers the structural keywords; cross-field rules are validateRegistry's job.
  const json: unknown = JSON.parse(
    readFileSync(new URL("../../schema/errors-registry-1.json", import.meta.url), "utf8"),
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the file is a JSON Schema document
  const schema = z.fromJSONSchema(json as Parameters<typeof z.fromJSONSchema>[0]);

  it("accepts canonical projections", () => {
    expect(schema.safeParse(toRegistryJson(apiErrors)).success).toBe(true);
    expect(schema.safeParse(toRegistryJson(apiErrors, { public: true })).success).toBe(true);
    expect(schema.safeParse(toRegistryJson(validationCodes)).success).toBe(true);
  });

  it("rejects names and type bases that could break headers or generated code", () => {
    const base = { version: "1.0.0", domains: ["auth"], codes: { "auth.x": { status: 400 } } };
    expect(schema.safeParse({ ...base, name: "api\nx" }).success).toBe(false);
    expect(schema.safeParse({ ...base, name: "a", typeBase: "errors/" }).success).toBe(false);
    expect(schema.safeParse({ ...base, name: "@acme/api", typeBase: "urn:a:" }).success).toBe(true);
  });

  it("rejects bad code names, reserved sections and objects outside lists", () => {
    const base = { name: "a", version: "1.0.0", domains: ["auth"] };
    for (const codes of [
      { "Auth.x": { status: 400 } },
      { "enums.x": { status: 400 } },
      {
        "auth.x": {
          status: 400,
          params: { a: { type: "object", fields: { n: { type: "string" } } } },
        },
      },
      { "auth.x": { status: 400, params: { a: { type: "enum" } } } },
    ]) {
      expect(schema.safeParse({ ...base, codes }).success).toBe(false);
    }
  });
});

const parseJson = (text: string): unknown => JSON.parse(text);

describe("unsafe property names and response statuses", () => {
  const base = { name: "a", version: "1.0.0", domains: ["auth"] };
  const UNSAFE = ["__proto__", "constructor", "prototype"];
  const parse = parseJson;

  it("validateRegistry rejects __proto__, constructor and prototype as names", () => {
    for (const name of UNSAFE) {
      const key = JSON.stringify(name);
      const raw = parse(`{
        "name": "a", "version": "1.0.0", "domains": ["auth", ${key}],
        "enums": { ${key}: ["x"], "unit": [${key}] },
        "codes": {
          "auth.x": { "status": 400, "params": {
            ${key}: { "type": "string" },
            "items": { "type": "list", "of": { "type": "object", "fields": { ${key}: { "type": "string" } } } }
          } },
          "auth.${name}": { "status": 400 }
        }
      }`);
      const paths = validateRegistry(raw).map((issue) => issue.path);
      expect(paths).toContain(`codes.auth.x.params.${name}`);
      expect(paths).toContain(`codes.auth.x.params.items.of.fields.${name}`);
      expect(paths).toContain(`codes.auth.${name}`);
      expect(paths).toContain("domains.1");
      expect(paths).toContain(`enums.${name}`);
      expect(paths).toContain("enums.unit");
    }
  });

  it("toRegistryJson keeps a __proto__ param so validation sees it", () => {
    const raw = parse(
      '{"name":"a","version":"1.0.0","domains":["auth"],"codes":{"auth.x":{"status":400,"params":{"__proto__":{"type":"string"},"ok":{"type":"string"}}}}}',
    );
    const json = toRegistryJson(raw);
    expect(JSON.stringify(json)).toContain('"__proto__":{"type":"string"}');
    expect(validateRegistry(json).map((issue) => issue.path)).toContain(
      "codes.auth.x.params.__proto__",
    );
  });

  it("problem statuses must be 400-599 (client codes may omit status)", () => {
    for (const status of [102, 200, 304, 399, 600]) {
      expect(
        validateRegistry({ ...base, codes: { "auth.x": { status } } }).map((i) => i.message),
      ).toEqual(["must be an HTTP error status between 400 and 599"]);
    }
    expect(validateRegistry({ ...base, codes: { "auth.x": { status: 400 } } })).toEqual([]);
    expect(validateRegistry({ ...base, codes: { "auth.x": { origin: "client" } } })).toEqual([]);
  });

  it("the JSON Schema rejects unsafe names and non-error statuses", () => {
    const json: unknown = JSON.parse(
      readFileSync(new URL("../../schema/errors-registry-1.json", import.meta.url), "utf8"),
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the file is a JSON Schema document
    const schema = z.fromJSONSchema(json as Parameters<typeof z.fromJSONSchema>[0]);
    const ok = { ...base, codes: { "auth.x": { status: 400 } } };
    expect(schema.safeParse(ok).success).toBe(true);
    expect(schema.safeParse({ ...base, codes: { "auth.x": { status: 102 } } }).success).toBe(false);
    expect(schema.safeParse({ ...base, codes: { "auth.x": { status: 304 } } }).success).toBe(false);
    for (const name of ["constructor", "prototype"]) {
      expect(schema.safeParse({ ...ok, domains: ["auth", name] }).success).toBe(false);
      expect(schema.safeParse({ ...ok, enums: { [name]: ["x"] } }).success).toBe(false);
      expect(schema.safeParse({ ...ok, enums: { unit: [name] } }).success).toBe(false);
      expect(
        schema.safeParse({ ...base, codes: { [`auth.${name}`]: { status: 400 } } }).success,
      ).toBe(false);
      const params = { [name]: { type: "string" } };
      expect(
        schema.safeParse({ ...base, codes: { "auth.x": { status: 400, params } } }).success,
      ).toBe(false);
    }
  });

  it("the fallback response keeps instance and the configured request id", () => {
    // A registry that bypassed validation: status 102 cannot be sent.
    const registry = {
      name: "w",
      version: "1.0.0",
      domains: [{ id: "a" }],
      codes: { "a.info": { status: 102, origin: "server", surface: "toast" } },
      enums: {},
    } as const;
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately invalid registry
    const problems = createProblems(registry as unknown as ErrorRegistry, {
      requestId: () => "req_fixed",
      onInternal,
    });
    const loose: { problem(code: string): unknown } = problems;
    const { status, body } = problems.toBody(loose.problem("a.info"));
    expect(status).toBe(500);
    expect(body).toMatchObject({
      code: "internal.unexpected",
      instance: "urn:typedintl:w:request:req_fixed",
      requestId: "req_fixed",
    });
    expect(onInternal).toHaveBeenCalledTimes(1);
  });
});

describe("client-origin codes on the server", () => {
  it("render internal.unexpected and reach onInternal with the ProblemError", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(apiErrors, { requestId: () => "req_1", onInternal });
    const loose: { problem(code: string): unknown } = problems;
    const thrown = loose.problem("network.offline");
    const { status, body } = problems.toBody(thrown);
    expect(status).toBe(500);
    expect(body).toMatchObject({
      code: "internal.unexpected",
      instance: "urn:typedintl:example-api:request:req_1",
      requestId: "req_1",
    });
    expect(onInternal).toHaveBeenCalledTimes(1);
    expect(onInternal.mock.calls[0]?.[0]).toBe(thrown);
  });
});

describe("internal-visibility codes on the server", () => {
  it("render internal.unexpected without their code or title, and reach onInternal", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const registry = defineErrors({
      name: "internal-api",
      version: "1.0.0",
      extends: [validationCodes],
      domains: ["auth", "files"],
      codes: {
        "files.secret": { status: 503, visibility: "internal", title: "Bucket s3://x is down" },
        "auth.hidden": {
          status: 400,
          surface: "field",
          visibility: "internal",
          title: "Hidden rule",
        },
      },
    });
    const problems = createProblems(registry, { requestId: () => "req_1", onInternal });
    const secret = problems.problem("files.secret");
    const { status, body } = problems.toBody(secret);
    expect(status).toBe(500);
    expect(body).toMatchObject({ code: "internal.unexpected", requestId: "req_1" });
    expect(JSON.stringify(body)).not.toMatch(/files\.secret|s3:|Bucket/u);
    expect(onInternal.mock.calls[0]?.[0]).toBe(secret);

    // A 4xx internal code, and one used as a field code, are masked too.
    expect(problems.toBody(problems.problem("auth.hidden")).body.code).toBe("internal.unexpected");
    const viaField = problems.validation([problems.field("x", "auth.hidden")]);
    const masked = problems.toBody(viaField).body;
    expect(masked.code).toBe("internal.unexpected");
    expect(JSON.stringify(masked)).not.toMatch(/auth\.hidden|Hidden rule/u);
    expect(onInternal).toHaveBeenCalledTimes(3);
  });
});
