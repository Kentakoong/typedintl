import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  createProblems,
  defineErrors,
  errorMessages,
  p,
  type ParamsInputOf,
  type ServerCodeOf,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors, type ApiErrors } from "../fixtures/error-contract.js";

describe("problem() and field() params", () => {
  const problems = createProblems(apiErrors);

  it("codes without params take no params", () => {
    problems.problem("auth.rate_limited");
    problems.problem("auth.rate_limited", {});
    problems.problem("auth.rate_limited", undefined, { retryAfter: 3 });
    // @ts-expect-error -- auth.rate_limited declares no params
    problems.problem("auth.rate_limited", { bogus: 1 });
    // @ts-expect-error -- validation.failed declares no params
    problems.problem("validation.failed", { bogus: 1 });
  });

  it("types the fields option with the registry's field codes", () => {
    problems.problem("validation.failed", undefined, {
      fields: [problems.field("email", "auth.email_taken", { email: "a" })],
    });
    problems.problem("validation.failed", undefined, {
      // @ts-expect-error -- nope.nope is not a code
      fields: [{ field: "a", code: "nope.nope", params: {} }],
    });
    problems.problem("validation.failed", undefined, {
      // @ts-expect-error -- email must be a string
      fields: [{ field: "a", code: "auth.email_taken", params: { email: 1 } }],
    });
  });

  it("checks date, datetime and currency strings", () => {
    problems.problem("checkout.expires", { on: "2026-09-30" });
    // @ts-expect-error -- not a YYYY-MM-DD date
    problems.problem("checkout.expires", { on: "soon" });
    problems.problem("auth.locked", { until: new Date(), attempts: 1 });
    problems.problem("auth.locked", { until: "2026-09-30T16:59:59Z", attempts: 1 });
    // @ts-expect-error -- not an RFC 3339 UTC timestamp
    problems.problem("auth.locked", { until: "yesterday", attempts: 1 });
    problems.problem("checkout.currency", { currency: "THB" });
    // @ts-expect-error -- currency codes are uppercase
    problems.problem("checkout.currency", { currency: "dollars" });
    // @ts-expect-error -- currency codes are uppercase
    problems.problem("checkout.price_changed", { total: { amountMinor: 1, currency: "thb" } });
  });

  it("isProblem narrows to the registry's problems", () => {
    const error: unknown = undefined;
    if (problems.isProblem(error) && error.problem.code === "credits.plan") {
      expectTypeOf(error.problem.params).toEqualTypeOf<ParamsInputOf<ApiErrors, "credits.plan">>();
    }
  });
});

describe("errors.t is typed per code", () => {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { errors: enErrors } },
    syntax: icuSyntax,
  });
  const errors = createErrorClient(apiErrors, { intl });

  it("checks params of code keys and passes other keys through", () => {
    errors.t("credits.plan", { plan: "pro" });
    errors.t("errors.credits.plan.message", { plan: "pro" });
    errors.t("auth.rate_limited");
    errors.t("errors.generic.server.message");
    // @ts-expect-error -- plan must be a string
    errors.t("credits.plan", { plan: 1 });
    // @ts-expect-error -- plan is required
    errors.t("errors.credits.plan.message", {});
    errors.t.dynamic("credits.plan", {});
    expectTypeOf(errors.t.has("credits.plan")).toEqualTypeOf<boolean>();
  });
});

describe("errorMessages checks every locale", () => {
  const check = errorMessages(apiErrors, icuSyntax);

  it("reports undeclared placeholders and stale or misspelled keys", () => {
    check({ ...enErrors, auth: { ...enErrors.auth, email_taken: { message: "{email} ถูกใช้" } } });
    // @ts-expect-error -- {emial} is not a param
    check({ ...enErrors, auth: { ...enErrors.auth, email_taken: { message: "{emial} ถูกใช้" } } });
    // @ts-expect-error -- credits.gone is not a code of the registry
    check({ ...enErrors, credits: { ...enErrors.credits, gone: { message: "Gone." } } });
    // @ts-expect-error -- messge is not message, title or action
    check({
      ...enErrors,
      auth: { ...enErrors.auth, rate_limited: { message: "Slow.", messge: "Slow." } },
    });
    // @ts-expect-error -- plan has no value "team"
    check({
      ...enErrors,
      enums: { ...enErrors.enums, plan: { ...enErrors.enums.plan, team: "T" } },
    });
    check({ ...enErrors, fields: { email: "Email" } });
  });

  it("string syntax ids must be loaded", () => {
    // @ts-expect-error -- no syntax "nope" is loaded
    errorMessages(apiErrors, "nope");
    errorMessages(apiErrors, "icu");
  });
});

describe("defineErrors type-level checks", () => {
  it("rejects bad segments, missing status, unknown surfaces and top-level objects", () => {
    defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["auth"],
      codes: {
        "auth.ok": { status: 400, surface: "field" },
        "auth.client_only": { origin: "client" },
        "auth.list": { status: 400, params: { items: p.list(p.object({ a: p.string() })) } },
        // @ts-expect-error -- segments start with a letter
        "auth.1bad": { status: 400 },
        // @ts-expect-error -- status is required unless origin is client
        "auth.nostatus": {},
        // @ts-expect-error -- feild is not a surface
        "auth.typo": { status: 400, surface: "feild" },
        // @ts-expect-error -- object params are only allowed as list items
        "auth.obj": { status: 400, params: { o: p.object({ a: p.string() }) } },
      },
    });
    defineErrors({
      name: "x",
      version: "1.0.0",
      surfaces: ["banner"],
      domains: ["auth"],
      codes: {
        "auth.ok": { status: 400, surface: "banner" },
        // @ts-expect-error -- this registry's surfaces are ["banner"]
        "auth.toast": { status: 400, surface: "toast" },
      },
    });
  });
});

describe("servers never send client-origin codes", () => {
  const registry = defineErrors({
    name: "x",
    version: "1.0.0",
    domains: ["auth"],
    codes: {
      "auth.ok": { status: 400, surface: "field" },
      "auth.both": { status: 409, origin: "both", surface: "field" },
      "auth.popup": { origin: "client", surface: "field" },
    },
  });
  const problems = createProblems(registry);

  it("problem() and field() reject client-only codes", () => {
    problems.problem("auth.ok");
    problems.problem("auth.both");
    problems.problem("internal.unexpected");
    // @ts-expect-error -- auth.popup is client-only
    problems.problem("auth.popup");
    // @ts-expect-error -- network.offline is a client-only transport code
    problems.problem("network.offline");
    problems.field("email", "auth.both");
    // @ts-expect-error -- auth.popup is client-only
    problems.field("email", "auth.popup");
  });

  it("ServerCodeOf keeps server and both codes", () => {
    expectTypeOf<ServerCodeOf<typeof registry>>().toEqualTypeOf<
      "auth.ok" | "auth.both" | "internal.unexpected"
    >();
  });
});
