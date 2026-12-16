import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  createErrorResolver,
  createProblems,
  ProblemError,
  rfc9457Adapter,
  structuredCodeAdapter,
  trpcZodAdapter,
} from "../../src/errors/index.js";
import { mapIssueToCode } from "../../src/errors/zod-codes.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, createErrorsIntl, thErrors } from "../fixtures/error-contract.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function client() {
  return createErrorClient(apiErrors, { intl: createErrorsIntl(), timeZone: "UTC" });
}

describe("money params", () => {
  it("send only amountMinor and currency, whatever object the server passes", () => {
    const problems = createProblems(apiErrors);
    // An object passed as is (a price row from the database) carries other properties.
    const currency: Uppercase<string> = "THB";
    const total = { amountMinor: 12_500, currency, costPrice: 9_000, supplier: "acme" };
    const { body } = problems.toBody(problems.problem("checkout.price_changed", { total }));
    expect(body.params).toEqual({ total: { amountMinor: 12_500, currency: "THB" } });
  });

  it("decode to only amountMinor and currency", () => {
    const problem = client().from({
      code: "checkout.price_changed",
      status: 409,
      params: { total: { amountMinor: 100, currency: "USD", injected: "<img>" } },
    });
    expect(problem.kind).toBe("known");
    expect(problem.params).toEqual({ total: { amountMinor: 100, currency: "USD" } });
  });
});

describe("params with validateParams off", () => {
  it("drop declared params whose value does not match the declared type", () => {
    const problems = createProblems(apiErrors, { validateParams: false });
    const error = new ProblemError({
      code: "credits.insufficient",
      params: { required: "3; DROP TABLE", balance: 1, resetsAt: new Date(Number.NaN) },
      fields: [],
    });
    const { body } = problems.toBody(error);
    expect(body.params).toEqual({ balance: 1 });
  });

  it("still convert a Date to RFC 3339", () => {
    const problems = createProblems(apiErrors, { validateParams: false });
    const error = new ProblemError({
      code: "auth.locked",
      params: { until: new Date("2026-09-30T16:59:59Z"), attempts: 3 },
      fields: [],
    });
    expect(problems.toBody(error).body.params).toEqual({
      until: "2026-09-30T16:59:59Z",
      attempts: 3,
    });
  });
});

/** A plan the registry's `plan` enum does not declare. */
const undeclared = (): ProblemError =>
  new ProblemError({ code: "credits.plan", params: { plan: "enterprise" }, fields: [] });

describe("enum params on the server", () => {
  // The generated Go and Python runtimes refuse enum values the registry does not declare; the
  // TypeScript server did send them (the client then fell back to `_other` or generic copy).

  it("sends a declared value", () => {
    const problems = createProblems(apiErrors);
    const { body } = problems.toBody(problems.problem("credits.plan", { plan: "pro" }));
    expect(body.code).toBe("credits.plan");
    expect(body.params).toEqual({ plan: "pro" });
  });

  it("renders an undeclared value as internal.unexpected, like an ill-typed param", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(apiErrors, { onInternal });
    const { body, status } = problems.toBody(undeclared());
    expect(status).toBe(500);
    expect(body.code).toBe("internal.unexpected");
    expect(body.params).toBeUndefined();
    const [cause] = onInternal.mock.calls[0] ?? [];
    expect(String(cause)).toContain("credits.plan: plan");
  });

  it("checks enum values of field problems too", () => {
    const problems = createProblems(apiErrors);
    const field = { field: "plan", code: "credits.plan", params: { plan: "enterprise" } };
    const error = new ProblemError({ code: "validation.failed", params: {}, fields: [field] });
    expect(problems.toBody(error).body.code).toBe("internal.unexpected");
  });

  it("drops an undeclared value with validateParams off", () => {
    const problems = createProblems(apiErrors, { validateParams: false });
    const { body } = problems.toBody(undeclared());
    expect(body.code).toBe("credits.plan");
    expect(body.params).toBeUndefined();
  });
});

describe("error client hardening", () => {
  it("drops request and support ids that are not short identifiers", () => {
    const errors = client();
    const shown = errors.from({
      code: "internal.unexpected",
      status: 500,
      supportId: "<script>alert(1)</script>",
      requestId: "x".repeat(129),
    });
    expect(shown.supportId).toMatch(/^c_[0-9a-z]+$/u);
    expect(shown.requestId).toBeUndefined();
    const kept = errors.from({
      code: "internal.unexpected",
      status: 500,
      supportId: "sup_2026.01:a-b",
      requestId: "req_1",
    });
    expect(kept.supportId).toBe("sup_2026.01:a-b");
    expect(kept.requestId).toBe("req_1");
  });

  it("generates a support id only when the wire carries none", () => {
    const randomUUID = vi.spyOn(globalThis.crypto, "randomUUID");
    client().from({ code: "internal.unexpected", status: 500, supportId: "sup_1" });
    expect(randomUUID).not.toHaveBeenCalled();
    client().from({ code: "internal.unexpected", status: 500 });
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it("renders an unknown enum value without an _other label as generic copy, not raw text", () => {
    // The Thai catalog has no `enums.plan._other`, and no fallback locale has one.
    const intl = createIntl({
      defaultLocale: "th",
      locales: { th: { errors: thErrors } },
      syntax: icuSyntax,
    });
    const errors = createErrorClient(apiErrors, { intl });
    const problem = errors.from({
      code: "credits.plan",
      status: 403,
      params: { plan: "<b>enterprise</b>" },
    });
    expect(problem.kind).toBe("known");
    expect(errors.message(problem)).toBe("ไม่สำเร็จ");
    // Values the registry knows still render through their labels.
    expect(
      errors.message(errors.from({ code: "credits.plan", status: 403, params: { plan: "pro" } })),
    ).toBe("ต้องใช้แพ็กเกจ โปร");
  });
});

describe("rfc9457 adapter", () => {
  it("clamps retryAfter to a safe integer", () => {
    const parsed = rfc9457Adapter.parse({
      type: "urn:x:rate",
      status: 429,
      title: "t",
      retryAfter: 1e300,
    });
    expect(parsed?.retryAfterSeconds).toBe(Number.MAX_SAFE_INTEGER);
    const fraction = rfc9457Adapter.parse({
      type: "urn:x:rate",
      status: 429,
      title: "t",
      retryAfter: 1.2,
    });
    expect(fraction?.retryAfterSeconds).toBe(2);
    const shown = client().from({
      code: "auth.rate_limited",
      status: 429,
      title: "t",
      retryAfter: 1e300,
    });
    expect(shown.retryAfterSeconds).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("drops request and support ids that are not short identifiers", () => {
    const parsed = rfc9457Adapter.parse({
      type: "urn:x:y",
      status: 400,
      title: "t",
      supportId: "id with spaces",
      instance: "javascript:alert(document.cookie)//<x>",
    });
    expect(parsed?.supportId).toBeUndefined();
    expect(parsed?.requestId).toBeUndefined();
    const path = rfc9457Adapter.parse({
      type: "urn:x:y",
      status: 400,
      instance: "/requests/req_1",
    });
    expect(path?.requestId).toBe("/requests/req_1");
  });

  it("does not copy an own __proto__ key of parsed JSON into params", () => {
    const body: unknown = JSON.parse(
      '{"type":"urn:x:auth:denied","status":400,"title":"t","x":1,"__proto__":{"isAdmin":true},"params":{"__proto__":{"role":"root"},"y":2}}',
    );
    const params = rfc9457Adapter.parse(body)?.params;
    expect(params).toEqual({ x: 1, y: 2 });
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype);
  });
});

describe("trpc-zod adapter", () => {
  it("does not copy an own __proto__ key of an issue into params", () => {
    const body: unknown = JSON.parse(
      '{"data":{"code":"BAD_REQUEST"},"issues":[{"code":"too_small","path":["name"],"minimum":3,"__proto__":{"polluted":true}}]}',
    );
    const params = trpcZodAdapter.parse(body)?.fields?.[0]?.params;
    expect(params).toEqual({ minimum: 3 });
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype);
  });
});

describe("zod issue codes", () => {
  it("reads the length unit of an origin only from the table's own keys", () => {
    const mapped = mapIssueToCode({ code: "too_small", origin: "constructor", minimum: 3 });
    expect(mapped).toEqual({ code: "validation.min", params: { min: 3 } });
    const valibot = mapIssueToCode({ kind: "validation", type: "toString", requirement: 2 });
    expect(valibot.code).toBe("validation.format");
  });
});

function resolver() {
  const intl = createIntl({
    defaultLocale: "en",
    locales: {
      en: {
        errors: { user: { taken: "Name {name} is taken" }, unknown: "Something went wrong" },
      },
    },
  });
  const has = vi.spyOn(intl, "has");
  const issues: unknown[] = [];
  const resolve = createErrorResolver({
    intl,
    adapters: [structuredCodeAdapter],
    onIssue: (issue) => {
      issues.push(issue);
    },
  });
  return { resolve, has, issues };
}

describe("error resolver", () => {
  it("translates when a param value contains braces", () => {
    const { resolve, issues } = resolver();
    const resolved = resolve.resolve({ code: "user.taken", params: { name: "{evil}" } });
    expect(resolved.message).toBe("Name {evil} is taken");
    expect(resolved.key).toBe("errors.user.taken");
    expect(issues).toEqual([]);
  });

  it("still reports a placeholder of the message that has no param", () => {
    const { resolve, issues } = resolver();
    const resolved = resolve.resolve({ code: "user.taken", params: { other: "{name}" } });
    expect(resolved.message).toBe("Something went wrong");
    expect(issues).toContainEqual({
      kind: "missing-param",
      key: "errors.user.taken",
      param: "name",
      code: "user.taken",
    });
  });

  it("probes each candidate key once", () => {
    const { resolve, has } = resolver();
    resolve.resolve({ code: "user.missing" });
    const probed = has.mock.calls.map(([key]) => key);
    expect(probed).toEqual([...new Set(probed)]);
  });

  it("drops request and support ids that are not short identifiers", () => {
    const { resolve } = resolver();
    const resolved = resolve.resolve({ code: "user.taken", requestId: "a b", supportId: "<x>" });
    expect(resolved.requestId).toBeUndefined();
    expect(resolved.supportId).toBeUndefined();
  });
});
