import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  createProblems,
  defineErrors,
  errorMessages,
  p,
  type CodeOf,
  type DateTimeString,
  type ErrorCatalogIssues,
  type FieldCodeOf,
  type MessageArgsOf,
  type Money,
  type OriginOf,
  type ParamsInputOf,
  type ParamsOf,
  type PlainDateString,
  type Problem,
  type SurfaceOf,
  type UnknownEnumValue,
} from "../../src/errors/index.js";
import { tiError } from "../../src/forms/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors, type ApiErrors } from "../fixtures/error-contract.js";

describe("registry type utilities", () => {
  it("CodeOf includes own, preset and transport codes", () => {
    expectTypeOf<"auth.email_taken">().toExtend<CodeOf<ApiErrors>>();
    expectTypeOf<"validation.min_length">().toExtend<CodeOf<ApiErrors>>();
    expectTypeOf<"network.offline">().toExtend<CodeOf<ApiErrors>>();
    expectTypeOf<"internal.unexpected">().toExtend<CodeOf<ApiErrors>>();
    expectTypeOf<"auth.nope">().not.toExtend<CodeOf<ApiErrors>>();
  });

  it("ParamsOf keeps required params required and decodes by type", () => {
    expectTypeOf<ParamsOf<ApiErrors, "credits.insufficient">>().toEqualTypeOf<{
      readonly required: number;
      readonly balance: number;
      readonly resetsAt?: DateTimeString;
    }>();
    expectTypeOf<ParamsOf<ApiErrors, "checkout.price_changed">["total"]>().toEqualTypeOf<Money>();
    expectTypeOf<ParamsOf<ApiErrors, "checkout.expires">["on"]>().toEqualTypeOf<PlainDateString>();
    expectTypeOf<ParamsOf<ApiErrors, "credits.trial">["active"]>().toEqualTypeOf<boolean>();
    expectTypeOf<ParamsOf<ApiErrors, "credits.plan">["plan"]>().toEqualTypeOf<
      "free" | "pro" | UnknownEnumValue
    >();
    expectTypeOf<ParamsOf<ApiErrors, "checkout.unavailable">["items"]>().toEqualTypeOf<
      readonly { readonly name: string; readonly sku: string }[]
    >();
    // oxlint-disable-next-line typescript/no-generated-empty-object-type -- transport codes have no params
    expectTypeOf<keyof ParamsOf<ApiErrors, "network.offline">>().toEqualTypeOf<never>();
  });

  it("ParamsInputOf is strict for enums and accepts Date for datetime", () => {
    expectTypeOf<ParamsInputOf<ApiErrors, "credits.plan">["plan"]>().toEqualTypeOf<
      "free" | "pro"
    >();
    expectTypeOf<ParamsInputOf<ApiErrors, "auth.locked">["until"]>().toEqualTypeOf<
      DateTimeString | Date
    >();
  });

  it("MessageArgsOf keeps required params, formatted", () => {
    expectTypeOf<MessageArgsOf<ApiErrors, "credits.insufficient">>().toEqualTypeOf<{
      readonly required: number;
      readonly balance: number;
    }>();
    expectTypeOf<MessageArgsOf<ApiErrors, "checkout.price_changed">>().toEqualTypeOf<{
      readonly total: string;
    }>();
    expectTypeOf<MessageArgsOf<ApiErrors, "credits.trial">>().toEqualTypeOf<{
      readonly active: "true" | "false";
    }>();
  });

  it("SurfaceOf, OriginOf and FieldCodeOf", () => {
    expectTypeOf<SurfaceOf<ApiErrors, "auth.email_taken">>().toEqualTypeOf<"field">();
    expectTypeOf<SurfaceOf<ApiErrors, "credits.insufficient">>().toEqualTypeOf<"toast">();
    expectTypeOf<OriginOf<ApiErrors, "network.offline">>().toEqualTypeOf<"client">();
    expectTypeOf<OriginOf<ApiErrors, "auth.email_taken">>().toEqualTypeOf<"server">();
    expectTypeOf<"auth.email_taken">().toExtend<FieldCodeOf<ApiErrors>>();
    expectTypeOf<"validation.min_length">().toExtend<FieldCodeOf<ApiErrors>>();
    expectTypeOf<"credits.insufficient">().not.toExtend<FieldCodeOf<ApiErrors>>();
  });
});

describe("defineErrors type-level checks", () => {
  it("rejects bad names, undeclared domains, reserved segments and retired reuse", () => {
    defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["auth"],
      retired: [{ code: "auth.old" }],
      codes: {
        "auth.ok": { status: 400 },
        // @ts-expect-error -- must be lowercase
        "auth.Bad": { status: 400 },
        // @ts-expect-error -- undeclared domain
        "billing.x": { status: 400 },
        // @ts-expect-error -- reserved catalog section
        "generic.x": { status: 400 },
        // @ts-expect-error -- needs 2 to 4 segments
        auth: { status: 400 },
        // @ts-expect-error -- more than 4 segments
        "auth.a.b.c.d": { status: 400 },
        // @ts-expect-error -- retired
        "auth.old": { status: 400 },
      },
    });
  });

  it("accepts domains from presets", () => {
    const registry = defineErrors({
      name: "x",
      version: "1.0.0",
      extends: [apiErrors],
      domains: [],
      codes: { "auth.extra": { status: 400, params: { n: p.integer().optional() } } },
    });
    expectTypeOf<CodeOf<typeof registry>>().toExtend<string>();
    expectTypeOf<"auth.email_taken">().toExtend<CodeOf<typeof registry>>();
  });
});

describe("createProblems", () => {
  const problems = createProblems(apiErrors);
  it("requires params iff the code has required params", () => {
    problems.problem("auth.email_taken", { email: "x" });
    problems.problem("request.not_found");
    problems.problem("credits.insufficient", { required: 1, balance: 0 });
    // @ts-expect-error -- `required` and `balance` are required
    problems.problem("credits.insufficient");
    // @ts-expect-error -- email must be a string
    problems.problem("auth.email_taken", { email: 1 });
    // @ts-expect-error -- unknown enum value on the server
    problems.problem("credits.plan", { plan: "enterprise" });
    // @ts-expect-error -- unknown code
    problems.problem("auth.nope");
  });

  it("field() only accepts field codes", () => {
    problems.field("email", "auth.email_taken", { email: "x" });
    // @ts-expect-error -- toast code
    problems.field("email", "credits.insufficient", { required: 1, balance: 1 });
  });
});

describe("createErrorClient", () => {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { errors: enErrors } },
    syntax: icuSyntax,
  });
  const errors = createErrorClient(apiErrors, { intl });

  it("narrows with is()", () => {
    const problem = errors.from({});
    expectTypeOf(problem).toEqualTypeOf<Problem<ApiErrors>>();
    if (errors.is(problem, "credits.insufficient")) {
      expectTypeOf(problem.params.required).toEqualTypeOf<number>();
      expectTypeOf(problem.surface).toEqualTypeOf<"toast">();
    }
    if (problem.kind === "known" && problem.code === "auth.email_taken") {
      expectTypeOf(problem.params).toEqualTypeOf<{ readonly email: string }>();
    }
  });

  it("rejects an intl whose catalog misses error messages", () => {
    const partial = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          errors: {
            generic: {
              client: { message: "a" },
              server: { message: "b" },
              network: { message: "c" },
            },
            support: "{id}",
          },
        },
      },
      syntax: icuSyntax,
    });
    // @ts-expect-error -- the catalog has no messages for the registry codes
    createErrorClient(apiErrors, { intl: partial });
    // Untyped instances are accepted.
    createErrorClient(apiErrors, { intl: { t: (key: string) => key, getLocale: () => "en" } });
  });
});

describe("errorMessages", () => {
  const check = errorMessages(apiErrors, icuSyntax);

  it("accepts a complete catalog", () => {
    expectTypeOf(check(enErrors)).toEqualTypeOf(enErrors);
  });

  it("reports a missing code message", () => {
    const { request: _request, ...rest } = enErrors;
    // @ts-expect-error -- errors.request.malformed.message is missing
    check(rest);
  });

  it("reports undeclared and optional placeholders", () => {
    // @ts-expect-error -- {nope} is not a param
    check({ ...enErrors, auth: { ...enErrors.auth, rate_limited: { message: "{nope}" } } });
    // @ts-expect-error -- resetsAt is optional
    check({
      ...enErrors,
      credits: {
        ...enErrors.credits,
        insufficient: { message: "{required} {balance} {resetsAt}" },
      },
    });
  });

  it("reports type mismatches between ICU usage and param types", () => {
    // @ts-expect-error -- money params are pre-formatted strings
    check({
      ...enErrors,
      checkout: { ...enErrors.checkout, price_changed: { message: "{total, number}" } },
    });
    // @ts-expect-error -- string params cannot be plural
    check({
      ...enErrors,
      auth: { ...enErrors.auth, email_taken: { message: "{email, plural, other {#}}" } },
    });
  });

  it("requires param-free titles and actions, enum labels and generic sections", () => {
    // @ts-expect-error -- titles must be param-free
    check({
      ...enErrors,
      auth: { ...enErrors.auth, rate_limited: { message: "Slow down.", title: "Wait {n}" } },
    });
    // @ts-expect-error -- missing enum label
    check({ ...enErrors, enums: { ...enErrors.enums, plan: { free: "Free" } } });
    // @ts-expect-error -- missing generic.network
    check({ ...enErrors, generic: { client: { message: "a" }, server: { message: "b" } } });
    // @ts-expect-error -- support may only use {id}
    check({ ...enErrors, support: "Ref {ref}" });
  });
});

describe("ErrorCatalogIssues messages", () => {
  type Issues<T> = ErrorCatalogIssues<ApiErrors, T, "icu">;
  it("names the exact key and the fix", () => {
    type MoneyIssue = Issues<
      Omit<typeof enErrors, "checkout"> & {
        checkout: Omit<typeof enErrors.checkout, "price_changed"> & {
          price_changed: { message: "{total, number}" };
        };
      }
    >;
    expectTypeOf<MoneyIssue>().toEqualTypeOf<"[typedintl] errors.checkout.price_changed.message uses {total} as a number or date but money params are pre-formatted strings: write {total}">();
    type Optional = Issues<
      Omit<typeof enErrors, "credits"> & {
        credits: Omit<typeof enErrors.credits, "insufficient"> & {
          insufficient: { message: "{required}{balance}{resetsAt}" };
        };
      }
    >;
    expectTypeOf<Optional>().toEqualTypeOf<"[typedintl] errors.credits.insufficient.message uses {resetsAt}: optional params cannot appear in messages">();
    type Missing = Issues<Omit<typeof enErrors, "request">>;
    expectTypeOf<Missing>().toEqualTypeOf<
      | "[typedintl] errors.request.malformed.message is missing (code request.malformed)"
      | "[typedintl] errors.request.not_found.message is missing (code request.not_found)"
      | "[typedintl] errors.request.body_too_large.message is missing (code request.body_too_large)"
    >();
    expectTypeOf<Issues<typeof enErrors>>().toEqualTypeOf<never>();
  });
});

describe("tiError(registry, code, params)", () => {
  it("types params from the registry", () => {
    expectTypeOf(
      tiError(apiErrors, "credits.plan", { plan: "pro" }).code,
    ).toEqualTypeOf<"credits.plan">();
    tiError(apiErrors, "request.not_found");
    // @ts-expect-error -- params required
    tiError(apiErrors, "credits.plan");
    // @ts-expect-error -- unknown code
    tiError(apiErrors, "nope.nope");
  });
});
