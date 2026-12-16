import { describe, expect, it, vi } from "vitest";
import {
  createErrorClient,
  createErrorResolver,
  createProblems,
  grpcWebAdapter,
  ProblemError,
  problemSerializer,
  structuredCodeAdapter,
} from "../../src/errors/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

function setup() {
  const intl = createErrorsIntl();
  const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
  const problems = createProblems(apiErrors, { requestId: () => "req_1", onInternal });
  const errors = createErrorClient(apiErrors, { intl, timeZone: "UTC" });
  return { intl, problems, errors, onInternal };
}

describe("ERR-05: errors.from(ProblemError) in-process decodes the wire form", () => {
  it("encodes datetime params like toBody", () => {
    const { problems, errors } = setup();
    const until = new Date("2026-09-30T16:59:59Z");
    const problem = errors.from(problems.problem("auth.locked", { until, attempts: 3 }));
    expect(problem).toMatchObject({
      kind: "known",
      code: "auth.locked",
      status: 423,
      params: { until: "2026-09-30T16:59:59Z", attempts: 3 },
      requestId: "req_1",
    });
  });

  it("keeps safe detail and retryAfter", () => {
    const { problems, errors } = setup();
    const error = problems.problem("auth.rate_limited", undefined, {
      detail: "Try again in a bit",
      retryAfter: 30,
    });
    expect(errors.from(error)).toMatchObject({
      kind: "known",
      code: "auth.rate_limited",
      retryable: true,
      retryAfterSeconds: 30,
      detail: "Try again in a bit",
    });
  });

  it("does not call onInternal (the response logs, not the decode)", () => {
    const { problems, errors, onInternal } = setup();
    const secret = problems.problem("files.secret");
    const user = { email: "a@example.com", password: "hunter2" };
    const undeclared = problems.problem("auth.email_taken", user);
    // An internal-visibility code decodes as what the wire carries: internal.unexpected.
    expect(errors.from(secret)).toMatchObject({ kind: "known", code: "internal.unexpected" });
    expect(errors.from(undeclared).params).toEqual({ email: "a@example.com" });
    expect(onInternal).not.toHaveBeenCalled();
    problems.toBody(secret);
    expect(onInternal).toHaveBeenCalledTimes(1);
  });

  it("matches what the serializer sends", () => {
    const { problems, errors } = setup();
    const error = problems.problem("auth.locked", { until: new Date(0), attempts: 1 });
    const restored = problemSerializer.fromJSON(
      JSON.parse(JSON.stringify(problemSerializer.toJSON(error))),
    );
    const { supportId: _a, ...direct } = errors.from(error);
    const { supportId: _b, ...viaWire } = errors.from(restored);
    expect(direct).toEqual(viaWire);
  });
});

const roundTrip = (error: ProblemError) =>
  problemSerializer.fromJSON(JSON.parse(JSON.stringify(problemSerializer.toJSON(error))));

const grpc = (reason: string, metadata: Record<string, string>, domain?: string) => ({
  code: 8,
  rawMessage: "x",
  details: [
    {
      "@type": "type.googleapis.com/google.rpc.ErrorInfo",
      reason,
      ...(domain === undefined ? {} : { domain }),
      metadata,
    },
  ],
});

const grpcClient = () =>
  createErrorClient(apiErrors, { intl: createErrorsIntl(), adapters: [grpcWebAdapter] });

describe("ERR-06: problemSerializer keeps known, degraded and unknown problems", () => {
  it("known: type and title from the registry", () => {
    const { errors } = setup();
    const problem = errors.from({
      code: "auth.email_taken",
      status: 409,
      params: { email: "a@x" },
    });
    const wire = problemSerializer.toJSON(new ProblemError(problem)).problem;
    expect(wire).toMatchObject({
      type: "https://errors.example.com/auth.email_taken",
      title: "Email already registered",
      code: "auth.email_taken",
    });
    expect(errors.from(roundTrip(new ProblemError(problem)))).toMatchObject({
      kind: "known",
      code: "auth.email_taken",
      params: { email: "a@x" },
    });
  });

  it("degraded stays degraded", () => {
    const { errors } = setup();
    const problem = errors.from({ code: "auth.locked", status: 423, params: { attempts: 1 } });
    expect(problem.kind).toBe("degraded");
    expect(errors.from(roundTrip(new ProblemError(problem)))).toMatchObject({
      kind: "degraded",
      code: "auth.locked",
      invalid: ["until"],
      status: 423,
    });
  });

  it("unknown without a code stays unknown (about:blank, no code)", () => {
    const { errors } = setup();
    const problem = errors.from({ type: "about:blank", title: "Not Found", status: 404 });
    expect(problem).toMatchObject({ kind: "unknown", code: undefined, status: 404 });
    const wire = problemSerializer.toJSON(new ProblemError(problem)).problem;
    expect(wire).toMatchObject({ type: "about:blank", status: 404 });
    expect(wire).not.toHaveProperty("code");
    expect(errors.from(roundTrip(new ProblemError(problem)))).toMatchObject({
      kind: "unknown",
      code: undefined,
      status: 404,
    });
  });

  it("unknown with an unregistered code keeps the code", () => {
    const { errors } = setup();
    const problem = errors.from({ code: "billing.gone", status: 410 });
    expect(errors.from(roundTrip(new ProblemError(problem)))).toMatchObject({
      kind: "unknown",
      code: "billing.gone",
      status: 410,
    });
  });
});

describe("ERR-08: empty and non-JSON error bodies", () => {
  it("decode as unknown with the status; retryable by status", async () => {
    const { errors } = setup();
    expect(await errors.parse(new Response(null, { status: 401 }))).toMatchObject({
      kind: "unknown",
      code: undefined,
      status: 401,
      retryable: false,
    });
    expect(await errors.parse(new Response("<html>", { status: 404 }))).toMatchObject({
      kind: "unknown",
      status: 404,
      retryable: false,
    });
    expect(await errors.parse(new Response("slow down", { status: 429 }))).toMatchObject({
      kind: "unknown",
      status: 429,
      retryable: true,
    });
    expect(await errors.parse(new Response("", { status: 500 }))).toMatchObject({
      code: "internal.unexpected",
      retryable: false,
    });
  });

  it("reads Retry-After (delta-seconds and HTTP-date)", async () => {
    const { errors } = setup();
    const unavailable = await errors.parse(
      new Response(null, { status: 503, headers: { "Retry-After": "5" } }),
    );
    expect(unavailable).toMatchObject({
      code: "internal.unexpected",
      status: 503,
      retryable: true,
      retryAfterSeconds: 5,
    });
    const at = new Date(Date.now() + 120_000).toUTCString();
    const dated = await errors.parse(
      new Response("", { status: 429, headers: { "Retry-After": at } }),
    );
    expect(dated.retryAfterSeconds).toBeGreaterThanOrEqual(118);
    expect(dated.retryAfterSeconds).toBeLessThanOrEqual(120);
    const past = await errors.parse(
      new Response("", { status: 429, headers: { "Retry-After": new Date(0).toUTCString() } }),
    );
    expect(past.retryAfterSeconds).toBe(0);
    const garbage = await errors.parse(
      new Response("", { status: 429, headers: { "Retry-After": "5.5" } }),
    );
    expect(garbage.retryAfterSeconds).toBeUndefined();
  });

  it("the body's retryAfter wins; unknown codes are retryable by status", async () => {
    const { errors } = setup();
    const body = await errors.parse(
      Response.json(
        { type: "x", title: "Slow down", code: "auth.rate_limited", status: 429, retryAfter: 7 },
        { status: 429, headers: { "Retry-After": "60" } },
      ),
    );
    expect(body.retryAfterSeconds).toBe(7);
    const header = await errors.parse(
      Response.json(
        { code: "auth.rate_limited", status: 429 },
        { status: 429, headers: { "Retry-After": "60" } },
      ),
    );
    expect(header.retryAfterSeconds).toBe(60);
    const unknown = await errors.parse(
      Response.json({ code: "x.y", status: 408 }, { status: 408 }),
    );
    expect(unknown).toMatchObject({ kind: "unknown", retryable: true });
  });
});

describe("ERR-07: user callbacks never break decoding", () => {
  it("a throwing onIssue or supportId is ignored", async () => {
    const intl = createErrorsIntl();
    const errors = createErrorClient(apiErrors, {
      intl,
      onIssue: () => {
        throw new Error("logger down");
      },
      supportId: () => {
        throw new Error("no ids");
      },
    });
    const problem = errors.from({ code: "nope.nope", status: 400 });
    expect(problem).toMatchObject({ kind: "unknown", code: "nope.nope" });
    expect(problem.supportId).toMatch(/^c_/u);
    await expect(
      errors.parse(Response.json({ code: "x" }, { headers: { "Typedintl-Contract": "a@1" } })),
    ).resolves.toMatchObject({ kind: "unknown" });
    expect(() => errors.message(problem)).not.toThrow();
  });

  it("the resolver ignores a throwing onIssue", () => {
    const resolver = createErrorResolver({
      intl: createErrorsIntl(),
      adapters: [structuredCodeAdapter],
      onIssue: () => {
        throw new Error("logger down");
      },
    });
    expect(() => resolver.resolve({ code: "nope.nope" })).not.toThrow();
  });
});

describe("ERR-09: gRPC-Web ErrorInfo", () => {
  it("converts string metadata to the declared numeric and boolean types", () => {
    const errors = grpcClient();
    expect(errors.from(grpc("files.too_large", { size: "2048", wait: "30" }))).toMatchObject({
      kind: "known",
      code: "files.too_large",
      params: { size: 2048, wait: 30 },
    });
    expect(errors.from(grpc("credits.trial", { active: "true" }))).toMatchObject({
      kind: "known",
      params: { active: true },
    });
    expect(errors.from(grpc("auth.email_taken", { email: "12" }))).toMatchObject({
      kind: "known",
      params: { email: "12" },
    });
    expect(errors.from(grpc("files.too_large", { size: "02048", wait: "1e3" }))).toMatchObject({
      kind: "degraded",
      invalid: ["size", "wait"],
    });
  });

  it("resolves <domain>.<reason in lower case>", () => {
    const errors = grpcClient();
    expect(errors.from(grpc("RATE_LIMITED", {}, "auth"))).toMatchObject({
      kind: "known",
      code: "auth.rate_limited",
    });
    expect(errors.from(grpc("TOO_LARGE", { size: "1", wait: "2" }, "files"))).toMatchObject({
      kind: "known",
      code: "files.too_large",
      params: { size: 1, wait: 2 },
    });
    expect(errors.from(grpc("MISSING", {}, "auth"))).toMatchObject({
      kind: "unknown",
      code: "MISSING",
    });
  });

  it("does not loosen the JSON wire path", () => {
    const { errors } = setup();
    expect(
      errors.from({ code: "files.too_large", status: 413, params: { size: "2048", wait: "30" } }),
    ).toMatchObject({ kind: "degraded", invalid: ["size", "wait"] });
  });
});
