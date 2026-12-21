import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  codeListField,
  contractHeader,
  createErrorClient,
  createProblems,
  defineErrors,
  toRegistryJson,
  validateRegistry,
  type ErrorClientIssue,
} from "../../src/errors/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

describe("createProblems wire profile options", () => {
  const profile = {
    requestId: () => "req_1",
    instancePrefix: "urn:acme:request:",
    emptyMembers: true,
    contentType: "application/problem+json; charset=utf-8",
  } as const;

  it("keeps today's profile byte-identical without options", () => {
    const { body } = createProblems(apiErrors, { requestId: () => "req_1" }).toBody(
      createProblems(apiErrors).problem("credits.ratio", { ratio: 0.5 }),
    );
    expect(JSON.stringify(body)).toBe(
      JSON.stringify({
        type: "https://errors.example.com/credits.ratio",
        title: "credits.ratio",
        status: 422,
        instance: "urn:typedintl:example-api:request:req_1",
        code: "credits.ratio",
        params: { ratio: 0.5 },
        requestId: "req_1",
        retryable: false,
      }),
    );
  });

  it("sets the instance prefix, always-present members and the content type", () => {
    const problems = createProblems(apiErrors, profile);
    const response = problems.toResponse(problems.problem("credits.trial", { active: false }));
    expect(response.headers.get("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(
      JSON.stringify(problems.toBody(problems.problem("credits.trial", { active: false })).body),
    ).toBe(
      JSON.stringify({
        type: "https://errors.example.com/credits.trial",
        title: "credits.trial",
        status: 403,
        instance: "urn:acme:request:req_1",
        code: "credits.trial",
        params: { active: false },
        errors: [],
        requestId: "req_1",
        retryable: false,
        retryAfter: null,
      }),
    );
    // A number still sets Retry-After; null does not.
    expect(response.headers.has("retry-after")).toBe(false);
    const limited = problems.toResponse(
      problems.problem("auth.rate_limited", {}, { retryAfter: 30 }),
    );
    expect(limited.headers.get("retry-after")).toBe("30");
  });

  it("keeps empty members on field errors and on the never-throw fallback", () => {
    const problems = createProblems(apiErrors, profile);
    const { body } = problems.toBody(
      problems.validation([problems.field("email", "auth.email_taken", { email: "a@x.io" })]),
    );
    expect(body.errors).toEqual([
      { field: "email", code: "auth.email_taken", params: { email: "a@x.io" } },
    ]);
    const internal = problems.toBody(new Error("boom")).body;
    expect(internal).toMatchObject({ code: "internal.unexpected", params: {}, errors: [] });
    expect(internal.retryAfter).toBeNull();
  });

  it("appends extension members after the standard ones, never overriding them", () => {
    const problems = createProblems(apiErrors, {
      ...profile,
      members: (problem) => ({
        type: "spoof",
        retryAfter: 9,
        legacyCode: problem.code === "credits.trial" ? 4023 : null,
        "1st": true,
        ab: 1,
        "x-acme": 1,
        Zeta: "z",
      }),
      fieldMembers: (field) => ({ code: "spoof", legacyCode: field.code.length }),
    });
    const { body } = problems.toBody(problems.problem("credits.trial", { active: false }));
    expect(Object.keys(body)).toEqual([
      "type",
      "title",
      "status",
      "instance",
      "code",
      "params",
      "errors",
      "requestId",
      "retryable",
      "retryAfter",
      "Zeta",
      "legacyCode",
    ]);
    expect(body).toMatchObject({
      type: "https://errors.example.com/credits.trial",
      retryAfter: null,
      legacyCode: 4023,
    });
    const { body: validation } = problems.toBody(
      problems.validation([problems.field("email", "auth.email_taken", { email: "a@x.io" })]),
    );
    expect(validation.errors).toEqual([
      { field: "email", code: "auth.email_taken", params: { email: "a@x.io" }, legacyCode: 16 },
    ]);
    expect(problems.toBody(new Error("boom")).body).toMatchObject({
      code: "internal.unexpected",
      legacyCode: null,
    });
  });

  it("is read by the error client like the default profile", async () => {
    const onIssue = vi.fn<(issue: ErrorClientIssue) => void>();
    const errors = createErrorClient(apiErrors, { intl: createErrorsIntl(), onIssue });
    const problems = createProblems(apiErrors, {
      ...profile,
      members: () => ({ legacyCode: 4023 }),
    });
    const problem = await errors.parse(
      problems.toResponse(problems.problem("credits.trial", { active: false })),
    );
    expect(problem).toMatchObject({ code: "credits.trial", params: { active: false } });
    expect(problem.retryAfterSeconds).toBeUndefined();
    expect(onIssue).not.toHaveBeenCalled();
  });

  it("renders internal.unexpected without extensions when a member hook throws", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(apiErrors, {
      ...profile,
      onInternal,
      members: () => {
        throw new Error("hook failed");
      },
    });
    const { body } = problems.toBody(problems.problem("credits.trial", { active: false }));
    expect(body).toMatchObject({ code: "internal.unexpected", status: 500, params: {} });
    expect(Object.keys(body)).not.toContain("legacyCode");
    expect(onInternal).toHaveBeenCalled();
  });
});

describe("createProblems extension member parity with Go and Python", () => {
  const outage = defineErrors({
    name: "outage-api",
    version: "1.0.0",
    domains: ["billing", "auth"],
    codes: {
      "billing.down": { status: 503, retryable: true },
      "auth.taken": { status: 409, params: { email: { type: "string" } } },
    },
  } as const);

  it("calls onInternal once, with the request id the response carries, when a hook throws", () => {
    let ids = 0;
    const calls: [unknown, string][] = [];
    const problems = createProblems(outage, {
      requestId: () => `r${(ids += 1)}`,
      onInternal: (error, id) => {
        calls.push([error, id]);
      },
      members: () => {
        throw new Error("hook failed");
      },
    });
    const cases: [unknown, string][] = [
      [problems.problem("billing.down"), "hook failed"],
      [problems.problem("auth.taken", { email: "a@example.com" }), "hook failed"],
      // internal.unexpected's own hook failing keeps the original cause.
      [new Error("boom"), "boom"],
    ];
    for (const [error, logged] of cases) {
      calls.length = 0;
      const { body } = problems.toBody(error);
      expect(body).toMatchObject({ code: "internal.unexpected", status: 500 });
      expect(calls).toHaveLength(1);
      const [[cause, id] = [undefined, ""]] = calls;
      expect(id).toBe(body.requestId);
      expect(body.instance).toBe(`urn:typedintl:outage-api:request:${id}`);
      const message = cause instanceof Error ? (cause.cause ?? cause) : cause;
      expect(message instanceof Error ? message.message : "").toBe(logged);
    }
  });

  it("calls onInternal once for a 5xx whose hook succeeds", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(outage, {
      requestId: () => "req_1",
      onInternal,
      members: () => ({ legacyCode: 5030 }),
    });
    const { body } = problems.toBody(problems.problem("billing.down"));
    expect(body).toMatchObject({ code: "billing.down", legacyCode: 5030 });
    expect(onInternal).toHaveBeenCalledOnce();
  });

  it("treats an empty instance prefix and content type as unset", () => {
    const problems = createProblems(outage, {
      requestId: () => "req_1",
      instancePrefix: "",
      contentType: "",
    });
    const response = problems.toResponse(problems.problem("auth.taken", { email: "a@b.io" }));
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(problems.toBody(problems.problem("auth.taken", { email: "a@b.io" })).body.instance).toBe(
      "urn:typedintl:outage-api:request:req_1",
    );
  });

  it("refuses member values that are not JSON, as Go and Python do", () => {
    const bad: unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      new Date(0),
      () => 1,
      10n,
      Symbol("s"),
      new Map(),
      { toJSON: () => ({ type: "evil", status: 200 }) },
      [undefined],
    ];
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    for (const value of [...bad, cyclic]) {
      const problems = createProblems(outage, { members: () => ({ legacyCode: value }) });
      const { status, body } = problems.toBody(problems.problem("auth.taken", { email: "a@b.io" }));
      expect(status).toBe(500);
      expect(body).toMatchObject({ code: "internal.unexpected" });
      expect(body).not.toHaveProperty("legacyCode");
    }
    // A member named toJSON is data, never a serializer of the document.
    const named = createProblems(outage, { members: () => ({ toJSON: 1 }) });
    const { body: namedBody } = named.toBody(named.problem("auth.taken", { email: "a@b.io" }));
    expect(JSON.parse(JSON.stringify(namedBody))).toMatchObject({
      code: "auth.taken",
      status: 409,
      toJSON: 1,
    });
  });

  it("sends nested member keys in name order and leaves out undefined properties", () => {
    const problems = createProblems(outage, {
      members: () => ({
        legacy: { zeta: 1, alpha: [true, null, { b: "x", a: 2.5 }], gone: undefined },
      }),
    });
    const { body } = problems.toBody(problems.problem("auth.taken", { email: "a@b.io" }));
    expect(JSON.stringify(body)).toContain(
      '"legacy":{"alpha":[true,null,{"a":2.5,"b":"x"}],"zeta":1}}',
    );
  });
});

describe("contractHeader", () => {
  it("is the Typedintl-Contract value createProblems sends", () => {
    expect(contractHeader(apiErrors)).toBe("example-api@1.0.0");
    const response = createProblems(apiErrors).toResponse(new Error("x"));
    expect(response.headers.get("typedintl-contract")).toBe(contractHeader(apiErrors));
    expect(contractHeader({ name: "a b", version: "1.0.0" })).toBe("");
  });
});

describe("per-code vendor fields", () => {
  const base = { name: "api", version: "1.0.0", domains: ["auth"] };
  const registry = defineErrors({
    ...base,
    codes: {
      "auth.x": {
        status: 400,
        "x-acme": { legacyCode: 1001 },
        "x-code-list": { sessionEffect: "refused" },
      },
    },
  } as const);

  it("need an x- name and no prototype keys", () => {
    expect(validateRegistry({ ...base, codes: { "auth.x": { status: 400, "x-a": [1] } } })).toEqual(
      [],
    );
    expect(
      validateRegistry({ ...base, codes: { "auth.x": { status: 400, "x-": 1 } } }).length,
    ).toBeGreaterThan(0);
    expect(
      validateRegistry({
        ...base,
        codes: { "auth.x": { status: 400, "x-a": JSON.parse('{"__proto__":1}') as unknown } },
      }).length,
    ).toBeGreaterThan(0);
  });

  it("are kept in the canonical JSON and stripped from the public projection", () => {
    const codeOf = (json: unknown): unknown =>
      isRecord(json) && isRecord(json["codes"]) ? json["codes"]["auth.x"] : undefined;
    expect(codeOf(toRegistryJson(registry))).toMatchObject({ "x-acme": { legacyCode: 1001 } });
    const shown = codeOf(toRegistryJson(registry, { public: true }));
    expect(Object.keys(isRecord(shown) ? shown : {}).filter((key) => key.startsWith("x-"))).toEqual(
      [],
    );
  });

  it("are allowed by the JSON Schema", () => {
    const json: unknown = JSON.parse(
      readFileSync(new URL("../../schema/errors-registry-1.json", import.meta.url), "utf8"),
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the file is a JSON Schema document
    const schema = z.fromJSONSchema(json as Parameters<typeof z.fromJSONSchema>[0]);
    expect(schema.safeParse(toRegistryJson(registry)).success).toBe(true);
  });

  it("feed codeListField from the code's own x-code-list", () => {
    expect(codeListField(registry, "auth.x", "sessionEffect")).toBe("refused");
  });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
