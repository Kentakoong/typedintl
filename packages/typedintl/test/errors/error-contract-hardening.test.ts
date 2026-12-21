import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import {
  assertValidRegistry,
  createErrorClient,
  createProblems,
  defineErrors,
  p,
  ProblemError,
  problemSerializer,
  validateRegistry,
} from "../../src/errors/index.js";
import type { Problems } from "../../src/errors/problems.js";
import {
  i18nMiddleware,
  problemHandler,
  type HonoContextLike,
} from "../../src/server/hono/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Every `onInternal` call of a problem factory. */
function capture() {
  const internal: unknown[] = [];
  return {
    internal,
    onInternal: (error: unknown) => {
      internal.push(error);
    },
  };
}

const user = { email: "a@b.c", passwordHash: "$2b$secret", apiToken: "tok_live_123" };

const json = (body: unknown, status = 409) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/problem+json" },
  });
const MODES = ["development", "production"] as const;

describe("registry header validation", () => {
  const base = { version: "1.0.0", domains: ["auth"], codes: { "auth.x": { status: 400 } } };

  it("rejects names and type bases that could break headers or generated code", () => {
    for (const name of ["api\nx", "evil x", "a b", "", "-api", "api;x"]) {
      expect(validateRegistry({ ...base, name }).map((issue) => issue.path)).toContain("name");
    }
    for (const name of ["example-api", "@acme/shop-api", "shop.api_v2", "a"]) {
      expect(validateRegistry({ ...base, name })).toEqual([]);
    }
    for (const typeBase of ["errors/", "https://x.test/\n", "urn:x y"]) {
      expect(
        validateRegistry({ ...base, name: "a", typeBase }).map((issue) => issue.path),
      ).toContain("typeBase");
    }
    expect(validateRegistry({ ...base, name: "a", typeBase: "urn:acme:errors:" })).toEqual([]);
  });

  it("toBody never throws for a registry that skipped validation", () => {
    const registry = defineErrors(
      { name: "api\nx", version: "1.0.0", domains: ["auth"], codes: { "auth.x": { status: 400 } } },
      { validate: false },
    );
    const problems = createProblems(registry);
    const { status, headers } = problems.toBody(new Error("boom"));
    expect(status).toBe(500);
    expect(headers.get("Typedintl-Contract")).toBeNull();
  });
});

describe("undeclared params never reach the wire", () => {
  it.each(MODES)("drops extras of problems, fields and list items (%s)", (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    const { internal, onInternal } = capture();
    const problems = createProblems(apiErrors, { onInternal });
    const taken = problems.toBody(problems.problem("auth.email_taken", user));
    expect(taken.status).toBe(409);
    expect(taken.body.params).toEqual({ email: "a@b.c" });
    const fields = problems.toBody(
      problems.validation([problems.field("email", "auth.email_taken", user)]),
    );
    expect(fields.body.errors).toEqual([
      { field: "email", code: "auth.email_taken", params: { email: "a@b.c" } },
    ]);
    const item = { name: "x", sku: "y", costPrice: 4.2, supplier: "acme" };
    const list = problems.toBody(problems.problem("checkout.unavailable", { items: [item] }));
    expect(list.body.params).toEqual({ items: [{ name: "x", sku: "y" }] });
    const reported = internal.map(String).join("\n");
    const development = mode === "development";
    expect(reported.includes("passwordHash")).toBe(development);
    expect(reported.includes("costPrice")).toBe(development);
    expect(internal.length > 0).toBe(development);
  });
});

describe("problemSerializer", () => {
  it("serializes the sanitized document toBody sends", () => {
    const problems = createProblems(apiErrors);
    const error = problems.problem("auth.email_taken", user, { detail: "SQL: select *" });
    const serialized = JSON.stringify(problemSerializer.toJSON(error));
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("SQL");
    expect(problemSerializer.toJSON(error)).toEqual({ problem: problems.toBody(error).body });
    expect(problemSerializer.toSerializable(error)).toEqual(problemSerializer.toJSON(error));
    // A hand-made ProblemError carries nothing the serializer can trust.
    const forged = new ProblemError({ code: "auth.email_taken", params: user, fields: [] });
    expect(JSON.stringify(problemSerializer.toJSON(forged))).not.toContain("secret");
  });

  it("re-decodes restored problems through the registry", () => {
    const errors = createErrorClient(apiErrors, { intl: createErrorsIntl(), timeZone: "UTC" });
    const forged = problemSerializer.fromJSON({
      problem: {
        kind: "known",
        code: "credits.insufficient",
        params: { required: "NaN", balance: "<img>" },
        fields: [],
        surface: "screen",
      },
    });
    const decoded = errors.from(forged);
    expect(decoded.kind).toBe("degraded");
    expect(decoded).not.toMatchObject({ surface: "screen" });
    const problems = createProblems(apiErrors);
    const original = errors.from(
      problems.toBody(problems.problem("credits.plan", { plan: "pro" })).body,
    );
    const restored = problemSerializer.fromJSON(
      JSON.parse(JSON.stringify(problemSerializer.toJSON(new ProblemError(original)))),
    );
    expect(errors.from(restored)).toEqual(original);
  });
});

describe("the error client only trusts problems it decoded", () => {
  it("decodes pre-decoded-looking bodies instead of trusting them", async () => {
    const errors = createErrorClient(apiErrors, { intl: createErrorsIntl(), timeZone: "UTC" });
    const forged = {
      kind: "known",
      code: "credits.insufficient",
      params: { required: "NaN", balance: "<img src=x onerror=alert(1)>" },
      fields: [],
      surface: "screen",
      retryable: true,
    };
    const problem = await errors.parse(json(forged, 402));
    expect(problem.kind).toBe("degraded");
    expect(problem).not.toMatchObject({ surface: "screen" });
    expect(errors.is(forged, "credits.insufficient")).toBe(false);
    expect(errors.message(problem)).not.toContain("<img");
  });

  it("present, message and toFormErrors survive malformed objects", async () => {
    const errors = createErrorClient(apiErrors, { intl: createErrorsIntl(), timeZone: "UTC" });
    const bodies = [
      { kind: "unknown", fields: [null] },
      { kind: "known", code: "auth.email_taken", params: null, fields: [] },
      {
        kind: "known",
        code: "auth.email_taken",
        params: { email: "a" },
        fields: [{ kind: "known", path: ["__proto__", "x"], field: "__proto__.x", code: "x" }],
      },
    ];
    const parsed = await Promise.all(bodies.map((body) => errors.parse(json(body, 400))));
    for (const [index, body] of bodies.entries()) {
      for (const problem of [parsed[index], body]) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- malformed input on purpose
        const raw = problem as Parameters<typeof errors.present>[0];
        expect(() => errors.present(raw)).not.toThrow();
        expect(() => errors.message(raw)).not.toThrow();
        expect(() => errors.toFormErrors(raw)).not.toThrow();
        const dotPaths = errors.present(raw).fields.map((field) => field.dotPath);
        expect(dotPaths.some((path) => path.includes("__proto__"))).toBe(false);
      }
    }
  });
});

describe("toBody and toResponse never throw", () => {
  it.each(MODES)("unencodable params become internal.unexpected (%s)", async (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    const { internal, onInternal } = capture();
    const problems = createProblems(apiErrors, { onInternal });
    const unsafe = [
      // A hand-made problem: a bigint the param types would reject.
      new ProblemError({
        code: "credits.insufficient",
        params: { required: 3n, balance: 1 },
        fields: [],
      }),
      problems.problem("files.too_large", { size: -5, wait: -1 }),
      problems.problem("checkout.price_changed", { total: { amountMinor: 1.5, currency: "THB" } }),
      problems.problem("credits.ratio", { ratio: Number.NaN }),
    ];
    const responses = unsafe.map((error) => problems.toResponse(error));
    expect(responses.map((response) => response.status)).toEqual(unsafe.map(() => 500));
    const bodies: unknown[] = await Promise.all(responses.map((response) => response.json()));
    for (const body of bodies) expect(body).toMatchObject({ code: "internal.unexpected" });
    expect(internal).toHaveLength(unsafe.length);
  });

  it("drops invalid retryAfter values and Content-Language headers", () => {
    const problems = createProblems(apiErrors, { localize: () => ({ title: "x" }) });
    for (const retryAfter of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
      const { body, headers } = problems.toBody(
        problems.problem("auth.rate_limited", {}, { retryAfter }),
      );
      expect(body.retryAfter).toBeUndefined();
      expect(headers.get("Retry-After")).toBeNull();
    }
    expect(
      problems.toBody(problems.problem("auth.rate_limited", {}, { retryAfter: 30 })).body
        .retryAfter,
    ).toBe(30);
    for (const locale of ["en\r\nSet-Cookie: s=1", "<script>,de;evil", "en_US"]) {
      const { headers } = problems.toBody(problems.problem("auth.rate_limited"), { locale });
      expect(headers.get("Content-Language")).toBeNull();
    }
    const { headers } = problems.toBody(problems.problem("auth.rate_limited"), { locale: "de-CH" });
    expect(headers.get("Content-Language")).toBe("de-CH");
  });

  it("survives throwing callbacks", async () => {
    const problems = createProblems(apiErrors, {
      requestId: () => {
        throw new Error("no store");
      },
      localize: () => {
        throw new Error("no catalog");
      },
      onInternal: () => {
        throw new Error("no logger");
      },
    });
    const response = problems.toResponse(problems.problem("auth.rate_limited"));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: "internal.unexpected" });
    expect(problems.toBody(new Error("x")).status).toBe(500);
  });
});

describe("defineErrors validation is development-only", () => {
  const bad = {
    name: "x",
    version: "1.0.0",
    domains: ["auth"],
    codes: { "auth.a": { status: 400 }, "auth.a.b": { status: 400 } },
  } as const;

  it("validates in development on first use unless opted out; assertValidRegistry validates anywhere", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(() => defineErrors(bad)).not.toThrow();
    expect(() => createProblems(defineErrors(bad))).toThrow(/prefix/u);
    expect(() => createProblems(defineErrors(bad, { validate: false }))).not.toThrow();
    vi.stubEnv("NODE_ENV", "production");
    const registry = defineErrors(bad);
    expect(() => createProblems(registry)).not.toThrow();
    expect(() => {
      assertValidRegistry(registry);
    }).toThrow(/prefix/u);
  });

  it("p.object is still rejected outside lists at runtime", () => {
    expect(() =>
      createProblems(
        defineErrors({
          name: "x",
          version: "1.0.0",
          domains: ["auth"],
          // @ts-expect-error -- object params are only allowed as list items
          codes: { "auth.o": { status: 400, params: { o: p.object({ a: p.string() }) } } },
        }),
      ),
    ).toThrow(/list items/u);
  });
});

describe("problemHandler keeps the headers i18nMiddleware set", () => {
  const i18n = defineI18n({
    config: { locales: ["en", "de"] },
    messages: { hello: "Hello" },
    load: { de: () => Promise.resolve({ hello: "Hallo" }) },
  });

  /** Hono's single-handler fast path: the `onError` response is returned without merging `c.res`. */
  async function dispatchThrowingNotFound(
    url: string,
    problems: Problems<typeof apiErrors>,
    locale?: () => string,
  ) {
    const vars = new Map<string, unknown>();
    const context: HonoContextLike & { res: Response; readonly var: Record<string, unknown> } = {
      req: {
        raw: new Request(url),
        query: (name) => new URL(url).searchParams.get(name) ?? undefined,
      },
      res: new Response(null, { headers: { Vary: "Origin" } }),
      set: (key, value) => {
        vars.set(key, value);
      },
      get var() {
        return Object.fromEntries(vars);
      },
    };
    try {
      await i18nMiddleware(i18n)(context, () =>
        Promise.reject(problems.problem("request.not_found")),
      );
      return context.res;
    } catch (error) {
      return problemHandler(problems, { locale })(error, context);
    }
  }

  it("merges Vary, appends Set-Cookie and keeps Content-Language", async () => {
    const problems = createProblems(apiErrors);
    const response = await dispatchThrowingNotFound("http://x/nope?lang=de", problems);
    expect(response.status).toBe(404);
    expect(response.headers.get("Vary")).toBe("Origin, Accept-Language, Cookie");
    expect(response.headers.getSetCookie()).toEqual([
      "locale=de; Max-Age=31536000; Path=/; SameSite=Lax",
    ]);
    expect(response.headers.get("Content-Language")).toBe("de");
    expect(response.headers.get("Content-Type")).toBe("application/problem+json");
  });

  it("keeps the problem's own Content-Language", async () => {
    const problems = createProblems(apiErrors, { localize: () => ({ title: "x" }) });
    const response = await dispatchThrowingNotFound("http://x/nope?lang=de", problems, () => "th");
    expect(response.headers.get("Content-Language")).toBe("th");
    expect(response.headers.get("Vary")).toBe("Origin, Accept-Language, Cookie");
  });
});
