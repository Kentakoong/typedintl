import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  bytes,
  createErrorResolver,
  createRfc9457Adapter,
  currencyName,
  datetime,
  duration,
  graphqlAdapter,
  grpcWebAdapter,
  list,
  money,
  parseFieldPath,
  plainDate,
  rfc9457Adapter,
  structuredCodeAdapter,
  toBracketPath,
  toDotPath,
  trpcZodAdapter,
  type ErrorResolverIssue,
} from "../../src/errors/index.js";
import { createTestIntl } from "../../src/testing/index.js";

function createCaptureDateFormatter(): {
  readonly getValue: () => unknown;
  readonly format: (v: unknown) => string;
} {
  let captured: unknown;
  return {
    getValue: () => captured,
    format: (v: unknown) => {
      captured = v;
      return v instanceof Date ? "DATE" : "NOT_DATE";
    },
  };
}

const en = {
  fields: {
    email: "Email address",
    items: {
      email: "Item email",
      qty: "Quantity",
    },
  },
  errors: {
    auth: {
      invalid_token: "Your session has expired",
      rate_limited: "Too many attempts, retry in {seconds}s",
      token_expired: "Token expired on {expiredAt} after {maxAttempts} tries",
      default: "Authentication error",
    },
    billing: {
      out_of_credit: "Balance {balance} is below {cost}",
      card_declined: "Card declined",
      default: "Billing failed",
    },
    validation: {
      failed: "Validation failed",
      too_small: "{field} must be at least {minimum} characters",
      required: "{field} is required",
      invalid_email: "{field} is invalid",
      default: "Invalid input",
    },
    upload: {
      too_large: "File exceeds {maxSize}",
    },
    order: {
      summary:
        "Total {total} in {currency} ({currencyLabel}) on {date} at {when} ({eta}); items: {items}",
    },
    http: {
      401: "Unauthorized",
      404: "Not found",
      429: "Rate limit exceeded",
      503: "Service unavailable",
    },
    unknown: "Something went wrong",
  },
} as const;

function makeResolver(
  opts: { allowServerMessage?: boolean; onIssue?: (i: ErrorResolverIssue) => void } = {},
) {
  const intl = createIntl({ defaultLocale: "en", locales: { en } });
  return createErrorResolver({
    intl,
    adapters: [
      structuredCodeAdapter,
      rfc9457Adapter,
      trpcZodAdapter,
      graphqlAdapter,
      grpcWebAdapter,
    ],
    allowServerMessage: opts.allowServerMessage,
    onIssue: opts.onIssue,
    paramFormatters: {
      maxSize: bytes,
      total: money,
      currencyLabel: currencyName,
      date: plainDate,
      when: datetime,
      eta: duration,
      items: list,
    },
    contextParams: (err) => ({
      supportTag: err.requestId ?? "none",
    }),
  });
}

describe("typedintl/errors resolver & fallback chain", () => {
  it("resolves hierarchical codes across ., :, /, _ and domain/http/server/unknown fallbacks", () => {
    const r = makeResolver();

    expect(
      r.resolve({ code: "auth.invalid_token", requestId: "req_1", supportId: "sup_2" }),
    ).toEqual({
      message: "Your session has expired",
      code: "auth.invalid_token",
      key: "errors.auth.invalid_token",
      status: undefined,
      requestId: "req_1",
      supportId: "sup_2",
      fields: [],
    });

    expect(r.resolve({ code: "auth:invalid_token" }).message).toBe("Your session has expired");
    expect(r.resolve({ code: "auth/invalid_token" }).message).toBe("Your session has expired");
    expect(r.resolve({ code: "AUTH_INVALID_TOKEN" }).message).toBe("Your session has expired");

    // Domain default fallback
    const domRes = r.resolve({ code: "auth.unknown_subcode", status: 401 });
    expect(domRes.message).toBe("Authentication error");
    expect(domRes.key).toBe("errors.auth.default");

    // HTTP status fallback
    const httpRes = r.resolve({ code: "inventory.missing", status: 404 });
    expect(httpRes.message).toBe("Not found");
    expect(httpRes.key).toBe("errors.http.404");

    // Server message blocked by default
    const sqlLeak = r.resolve({
      code: "db.crash",
      message: "SELECT * FROM users WHERE password_hash = ...",
    });
    expect(sqlLeak.message).toBe("Something went wrong");
    expect(sqlLeak.key).toBe("errors.unknown");

    // Opt-in allowServerMessage
    const rOptIn = makeResolver({ allowServerMessage: true });
    expect(rOptIn.resolve({ code: "db.crash", message: "Maintenance window" }).message).toBe(
      "Maintenance window",
    );
  });

  it("is pure and non-throwing on any unknown input", () => {
    const r = makeResolver();
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const throwingGetter = Object.defineProperty({}, "code", {
      get() {
        throw new Error("boom getter");
      },
    });

    for (const bad of [
      null,
      undefined,
      0,
      "",
      true,
      Symbol("x"),
      () => {},
      new Error("PG::SyntaxError: raw SQL"),
      circular,
      throwingGetter,
    ]) {
      const res = r.resolve(bad);
      expect(res.message).toBe("Something went wrong");
      expect(res.fields).toEqual([]);
      expect(res.message).not.toContain("PG::SyntaxError");
    }
  });

  it("coerces untrusted params, strips functions/proto, and merges client contextParams", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          errors: {
            test: {
              msg: "n={num}, bool={flag}, date={isDate}, zip={zip}, badDate={badDate}, ctx={app}",
              withTag: "tag={tag}",
            },
            unknown: "Unknown",
          },
        },
      },
    });

    const wireParams: Record<string, unknown> = {
      num: "42",
      flag: "true",
      date: "2026-01-15T10:30:00Z",
      zip: "007",
      badDate: "2026-02-30",
      app: "SpoofedApp",
      tag: () => "evil-tag-fn",
    };
    Object.defineProperty(wireParams, "__proto__", { value: { polluted: true }, enumerable: true });

    const dateCapture = createCaptureDateFormatter();
    const issues: ErrorResolverIssue[] = [];
    const rCheck = createErrorResolver({
      intl,
      adapters: [structuredCodeAdapter],
      onIssue: (i) => {
        issues.push(i);
      },
      contextParams: { app: "TypedApp" },
      paramFormatters: {
        isDate: dateCapture.format,
      },
    });

    const out = rCheck.resolve({
      code: "test.msg",
      params: { ...wireParams, isDate: wireParams["date"] },
    });
    // Date strings are no longer coerced to Date objects
    expect(dateCapture.getValue()).toBe("2026-01-15T10:30:00Z");
    expect(out.message).toBe(
      "n=42, bool=true, date=NOT_DATE, zip=007, badDate=2026-02-30, ctx=TypedApp",
    );
    expect(Reflect.get({}, "polluted")).toBeUndefined();

    // Function params are stripped from untrusted wire payloads so rich-text fns cannot be injected
    const tagOut = rCheck.resolve({
      code: "test.withTag",
      params: { tag: () => "evil" },
    });
    expect(tagOut.message).toBe("Unknown");
    expect(issues).toContainEqual({
      kind: "missing-param",
      key: "errors.test.withTag",
      param: "tag",
      code: "test.withTag",
    });
  });

  it("supports object-map fields in structuredCodeAdapter", () => {
    const r = makeResolver();
    const res = r.resolve({
      code: "validation.failed",
      fields: {
        "items.0.email": { code: "invalid_email" },
        email: { code: "required" },
      },
    });
    expect(res.fields.map((f) => [f.bracketPath, f.message])).toEqual([
      ["items[0].email", "Item email is invalid"],
      ["email", "Email address is required"],
    ]);
  });

  it("emits onIssue and safely falls back when required param is missing", () => {
    const issues: ErrorResolverIssue[] = [];
    const r = makeResolver({
      onIssue: (i) => {
        issues.push(i);
      },
    });

    const res = r.resolve({ code: "auth.rate_limited", status: 429 });
    expect(res.message).toBe("Authentication error");
    expect(res.key).toBe("errors.auth.default");
    expect(issues).toContainEqual({
      kind: "missing-param",
      key: "errors.auth.rate_limited",
      param: "seconds",
      code: "auth.rate_limited",
    });

    const missingKey = r.resolve({ code: "payments.not_mapped" });
    expect(missingKey.message).toBe("Something went wrong");
    expect(issues).toContainEqual({
      kind: "missing-translation",
      code: "payments.not_mapped",
      fallbackKey: "errors.unknown",
    });
  });

  it("applies pre-formatted paramFormatters (bytes, money, plainDate, datetime, duration, list, currencyName)", () => {
    const r = makeResolver();

    const upload = r.resolve({
      code: "upload.too_large",
      params: { maxSize: "5242880" },
    });
    expect(upload.message).toMatch(/5\s*MB/iu);

    const order = r.resolve({
      code: "order.summary",
      params: {
        total: 1999,
        currency: "USD",
        currencyLabel: "USD",
        date: "2026-01-15",
        when: "2026-01-15T12:00:00Z",
        eta: 90,
        items: ["Book", "Pen"],
      },
    });
    expect(order.message).toContain("$19.99");
    expect(order.message).toContain("US Dollar");
    expect(order.message).toContain("Jan 15, 2026");
    expect(order.message).toContain("Book and Pen");

    const jpy = money(1500, "en-US", { currency: "JPY" });
    expect(jpy).toBe("¥1,500");
    const kwd = money(1500, "en-US", { currency: "KWD" });
    expect(kwd).toContain("1.500");
    expect(plainDate("2026-01-15", "en-US", {})).toBe("Jan 15, 2026");
    expect(datetime("2026-01-15T12:00:00Z", "en-US", {})).toContain("2026");
    expect(duration(45, "en-US", {})).toContain("45");
    expect(list(["A", "B", "C"], "en-US", {})).toBe("A, B, and C");
    expect(currencyName("THB", "en-US", {})).toBe("Thai Baht");
  });

  it("supports custom namespace and empty namespace", () => {
    const intl = createTestIntl({
      locales: { en: { custom: { ok: "Custom OK", unknown: "Custom Unknown" } } },
    });
    const r = createErrorResolver({
      intl,
      adapters: [structuredCodeAdapter],
      namespace: "custom",
    });
    expect(r.resolve({ code: "ok" }).message).toBe("Custom OK");
    expect(r.resolve({ code: "missing" }).message).toBe("Custom Unknown");
  });
});

describe("form field normalization & toToastError", () => {
  it("normalizes dot/bracket paths, strips numeric indices for label lookup, and unwraps validation.failed in toToastError", () => {
    expect(parseFieldPath("items[0].email")).toEqual(["items", 0, "email"]);
    expect(parseFieldPath("items.0.email")).toEqual(["items", 0, "email"]);
    expect(parseFieldPath("[0].email")).toEqual([0, "email"]);
    expect(toDotPath(["items", 0, "email"])).toBe("items.0.email");
    expect(toBracketPath(["items", 0, "email"])).toBe("items[0].email");
    expect(toBracketPath([0, "email"])).toBe("[0].email");

    const r = makeResolver();
    const raw = {
      code: "validation.failed",
      status: 422,
      requestId: "req_val_1",
      fields: [
        { path: "items[0].email", code: "invalid_email" },
        { path: ["items", 1, "qty"], code: "too_small", params: { minimum: "2" } },
      ],
    };

    const resolved = r.resolve(raw);
    expect(resolved.fields).toEqual([
      {
        path: ["items", 0, "email"],
        dotPath: "items.0.email",
        bracketPath: "items[0].email",
        label: "Item email",
        code: "invalid_email",
        message: "Item email is invalid",
        key: "errors.validation.invalid_email",
      },
      {
        path: ["items", 1, "qty"],
        dotPath: "items.1.qty",
        bracketPath: "items[1].qty",
        label: "Quantity",
        code: "too_small",
        message: "Quantity must be at least 2 characters",
        key: "errors.validation.too_small",
      },
    ]);
    expect(r.resolveFields(raw)).toEqual(resolved.fields);

    const toast = r.toToastError(raw);
    expect(toast).toEqual({
      message: "Item email is invalid",
      code: "invalid_email",
      key: "errors.validation.invalid_email",
      status: 422,
      requestId: "req_val_1",
      supportId: undefined,
      field: resolved.fields[0],
    });

    const nonValToast = r.toToastError({ code: "auth.invalid_token", requestId: "req_2" });
    expect(nonValToast.message).toBe("Your session has expired");
    expect(nonValToast.field).toBeUndefined();
  });
});

describe("built-in ErrorWireAdapter implementations", () => {
  it("parses RFC 9457 problem+json, type URI mapping, extensions, and invalid-params", () => {
    const r = makeResolver();

    const credit = r.resolve({
      type: "https://example.com/probs/billing/out-of-credit",
      title: "You do not have enough credit.",
      status: 403,
      detail: "Balance is 30, cost is 50.",
      instance: "/requests/req_rfc_1",
      balance: 30,
      cost: 50,
    });
    expect(credit.message).toBe("Balance 30 is below 50");
    expect(credit.requestId).toBe("/requests/req_rfc_1");

    const blank = r.resolve({
      type: "about:blank",
      status: 503,
      title: "Service Unavailable",
    });
    expect(blank.message).toBe("Service unavailable");

    const invalidParams = r.resolve({
      type: "https://example.com/probs/validation/failed",
      status: 422,
      "invalid-params": [{ name: "items[0].email", code: "invalid_email", reason: "Bad email" }],
    });
    expect(invalidParams.fields[0]?.message).toBe("Item email is invalid");
    expect(
      r.toToastError({
        type: "https://example.com/probs/validation/failed",
        status: 422,
        "invalid-params": [{ name: "items[0].email", code: "invalid_email" }],
      }).message,
    ).toBe("Item email is invalid");

    const intl = createIntl({ defaultLocale: "en", locales: { en } });
    const customRfc = createErrorResolver({
      intl,
      adapters: [
        createRfc9457Adapter({
          typeMap: { "https://pay.test/declined": "billing.card_declined" },
        }),
      ],
    });
    expect(customRfc.resolve({ type: "https://pay.test/declined", status: 402 }).message).toBe(
      "Card declined",
    );
  });

  it("parses tRPC TRPCClientError with Zod, Valibot, and Standard Schema field issues", () => {
    const r = makeResolver();

    // TRPCClientError + Zod v4 issues
    const zodErr = r.resolve({
      message: "Input validation failed",
      data: {
        code: "BAD_REQUEST",
        httpStatus: 400,
        requestId: "trpc_1",
        issues: [
          {
            code: "too_small",
            minimum: 8,
            origin: "string",
            path: ["items", 0, "qty"],
            message: "Raw zod message",
          },
        ],
      },
    });
    expect(zodErr.code).toBe("validation.failed");
    expect(zodErr.requestId).toBe("trpc_1");
    expect(zodErr.fields[0]?.message).toBe("Quantity must be at least 8 characters");
    expect(
      r.toToastError({
        data: {
          code: "BAD_REQUEST",
          issues: [{ code: "invalid_email", path: ["email"], message: "raw" }],
        },
      }).message,
    ).toBe("Email address is invalid");

    // Valibot ValiError issues (object path segments `{ key }`)
    const valiErr = r.resolve({
      issues: [
        {
          kind: "validation",
          type: "required",
          path: [{ key: "items" }, { key: 2 }, { key: "email" }],
          message: "Valibot raw",
        },
      ],
    });
    expect(valiErr.fields[0]?.bracketPath).toBe("items[2].email");
    expect(valiErr.fields[0]?.message).toBe("Item email is required");

    // Non-validation tRPC error -> httpStatus fallback
    const unauth = r.resolve({
      message: "Missing bearer token",
      data: { code: "UNAUTHORIZED", httpStatus: 401 },
    });
    expect(unauth.message).toBe("Unauthorized");
  });

  it("parses GraphQL errors[].extensions.code / params / path", () => {
    const r = makeResolver();

    const gql = r.resolve({
      errors: [
        {
          message: "Internal rate limit",
          path: ["mutation", "login"],
          extensions: {
            code: "auth.rate_limited",
            params: { seconds: "30" },
            status: 429,
            requestId: "gql_1",
          },
        },
      ],
    });
    expect(gql.message).toBe("Too many attempts, retry in 30s");
    expect(gql.requestId).toBe("gql_1");

    const gqlVal = r.resolve({
      errors: [
        {
          message: "Invalid email",
          path: ["createItem"],
          extensions: { code: "validation.invalid_email", field: "items[0].email" },
        },
      ],
    });
    expect(gqlVal.fields[0]?.message).toBe("Item email is invalid");
  });

  it("parses gRPC-Web ErrorInfo + metadata coercion + BadRequest.FieldViolation", () => {
    const r = makeResolver();

    const grpc = r.resolve({
      code: 16,
      message: "Unauthenticated raw",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.ErrorInfo",
          reason: "TOKEN_EXPIRED",
          domain: "auth.example.com",
          metadata: {
            maxAttempts: "5",
            expiredAt: "2026-01-15T10:00:00Z",
            requestId: "grpc_1",
          },
        },
      ],
    });
    expect(grpc.status).toBe(401);
    expect(grpc.requestId).toBe("grpc_1");
    expect(grpc.message).toContain("after 5 tries");

    const grpcBadReq = r.resolve({
      code: 3,
      message: "Invalid argument",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.BadRequest",
          fieldViolations: [
            { field: "items[0].email", reason: "invalid_email", description: "Raw desc" },
          ],
        },
      ],
    });
    expect(grpcBadReq.code).toBe("validation.failed");
    expect(grpcBadReq.status).toBe(400);
    expect(grpcBadReq.fields[0]?.message).toBe("Item email is invalid");
    expect(
      r.toToastError({
        code: 3,
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.BadRequest",
            field_violations: [{ field: "email", reason: "required", description: "Required" }],
          },
        ],
      }).message,
    ).toBe("Email address is required");
  });
  it("passes ISO dates and long numeric ids through unchanged and detects any missing placeholder", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          errors: {
            unknown: "Oops",
            validation: { min: "Must be after {since}", two: "{a} and {b}", id: "id={id}" },
          },
        },
      },
    });
    const issues: ErrorResolverIssue[] = [];
    const r = createErrorResolver({
      intl,
      adapters: [structuredCodeAdapter],
      onIssue: (i) => {
        issues.push(i);
      },
    });
    expect(r.resolve({ code: "validation.min", params: { since: "2024-01-05" } }).message).toBe(
      "Must be after 2024-01-05",
    );
    expect(
      r.resolve({ code: "validation.id", params: { id: "12345678901234567890" } }).message,
    ).toBe("id=12345678901234567890");
    expect(r.resolve({ code: "validation.two", params: { a: "x" } }).message).toBe("Oops");
    expect(issues.some((i) => i.kind === "missing-param")).toBe(true);
  });

  it("does not let greedy adapters swallow other payloads", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { errors: { unknown: "Oops", validation: { min: "Too small" } } } },
    });
    const r = createErrorResolver({
      intl,
      adapters: [trpcZodAdapter, structuredCodeAdapter],
    });
    expect(r.resolve({ data: { foo: 1 }, code: "validation.min" }).code).toBe("validation.min");
    expect(rfc9457Adapter.parse({ type: "x" })).toBeUndefined();
    expect(grpcWebAdapter.parse({ code: 5 })).toBeUndefined();
  });

  it("ignores GraphQL top-level response path as a field path", () => {
    const r = makeResolver();
    expect(
      r.resolveFields({
        errors: [{ path: ["createUser"], message: "boom", extensions: { code: "INTERNAL" } }],
      }),
    ).toEqual([]);
  });
});

describe("rfc9457 adapter ReDoS", () => {
  it("handles pathological type values in linear time", () => {
    const adapter = createRfc9457Adapter();
    const type = `a${"/".repeat(80000)}b`;
    const start = performance.now();
    const out = adapter.parse({ type, status: 400, title: "x" });
    // Ignored by its length, so this takes no time; a backtracking scan of it takes seconds. A
    // tighter limit only measures a busy runner's pauses.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(out?.code).toBeUndefined();
  });

  it("fires onMissing at most once when resolving a code", () => {
    const missing: string[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { errors: { auth: { default: "Auth failed" }, unknown: "Oops" } } },
      onMissing: (event) => {
        missing.push(event.key);
      },
    });
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    expect(resolver.resolve({ code: "AUTH_EXPIRED" }).message).toBe("Auth failed");
    expect(missing.length).toBeLessThanOrEqual(1);
  });

  it("fires onMissing exactly once for the most specific candidate when nothing matches", () => {
    const missing: string[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { errors: { unknown: "Oops" } } },
      onMissing: (event) => {
        missing.push(event.key);
      },
    });
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    const resolved = resolver.resolve({ code: "AUTH_EXPIRED" });
    expect(resolved.message).toBe("Oops");
    expect(resolved.key).toBe("errors.unknown");
    expect(missing).toEqual(["errors.AUTH_EXPIRED"]);
  });

  it("reports the code under the namespace (or the explicit domain) when nothing matches", () => {
    const intl = createTestIntl({ locales: { en: { errors: { unknown: "Oops" } } } });
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    resolver.resolve({ code: "auth.expired" });
    resolver.resolve({ code: "expired", domain: "auth" });
    resolver.resolve({ code: "auth.expired", domain: "auth" });
    expect(intl.missing.map((event) => event.key)).toEqual([
      "errors.auth.expired",
      "errors.auth.expired",
      "errors.auth.expired",
    ]);
  });

  it("reports an existing key with reason missing-params instead of a nonexistent key", () => {
    const intl = createTestIntl({
      locales: {
        en: { errors: { validation: { min: "At least {min} characters" }, unknown: "Oops" } },
      },
    });
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    const [field] = resolver.resolveFields({
      code: "validation.failed",
      fields: [{ path: ["name"], code: "validation.min" }],
    });
    expect(field?.message).toBe("Oops");
    expect(intl.missing).toEqual([
      { locale: "en", key: "errors.validation.min", reason: "missing-params" },
    ]);
  });
});
