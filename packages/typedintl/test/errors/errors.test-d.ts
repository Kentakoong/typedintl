import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorResolver,
  structuredCodeAdapter,
  type ResolvedError,
  type ResolvedFieldError,
  type ErrorWireAdapter,
  type NormalizedError,
  type ToastError,
  type VerifyErrorMessages,
} from "../../src/errors/index.js";

const en = {
  fields: {
    email: "Email",
  },
  errors: {
    auth: {
      invalid_token: "Your session expired",
      rate_limited: "Retry in {seconds}s",
    },
    billing: {
      out_of_credit: "Balance {balance} is below {cost}",
    },
    unknown: "Something went wrong",
  },
} as const;

describe("typedintl/errors type-level guards", () => {
  it("passes VerifyErrorMessages when all backend codes and placeholders match", () => {
    type ValidBackend = {
      // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Tests zero-param error code contract
      "auth.invalid_token": Record<never, never>;
      "auth.rate_limited": { readonly seconds: number };
      "billing.out_of_credit": { readonly balance: number; readonly cost: number };
    };

    type Check = VerifyErrorMessages<typeof en, ValidBackend>;
    expectTypeOf<Check>().toEqualTypeOf<true>();
    const ok: Check = true;
    void ok;

    type CheckWithColon = VerifyErrorMessages<
      typeof en,
      { "auth:rate_limited": { seconds: number } }
    >;
    expectTypeOf<CheckWithColon>().toEqualTypeOf<true>();

    type CheckUnion = VerifyErrorMessages<typeof en, "auth.invalid_token" | "auth.rate_limited">;
    expectTypeOf<CheckUnion>().toEqualTypeOf<true>();
  });

  it("fails VerifyErrorMessages when a backend error code is missing a translation", () => {
    type MissingCodeBackend = {
      // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Tests zero-param error code contract
      "auth.invalid_token": Record<never, never>;
      // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Tests zero-param error code contract
      "auth.non_existent": Record<never, never>;
    };

    type Check = VerifyErrorMessages<typeof en, MissingCodeBackend>;
    expectTypeOf<Check>().toEqualTypeOf<'Missing translation for error code "auth.non_existent"'>();

    // @ts-expect-error missing translation cannot satisfy true
    const invalid: VerifyErrorMessages<typeof en, MissingCodeBackend> = true;
    void invalid;

    // @ts-expect-error union with missing code fails
    const invalidUnion: VerifyErrorMessages<typeof en, "auth.invalid_token" | "auth.missing"> =
      true;
    void invalidUnion;
  });

  it("fails VerifyErrorMessages when a translation uses invalid placeholders", () => {
    type WrongParamName = {
      "auth.rate_limited": { readonly sec: number };
    };

    type CheckWrong = VerifyErrorMessages<typeof en, WrongParamName>;
    expectTypeOf<CheckWrong>().toEqualTypeOf<'Invalid placeholder "seconds" for error code "auth.rate_limited"'>();

    // @ts-expect-error invalid placeholder contract cannot satisfy true
    const badParam: VerifyErrorMessages<typeof en, WrongParamName> = true;
    void badParam;

    type MissingContractParams = {
      "billing.out_of_credit": { readonly balance: number };
    };
    // @ts-expect-error missing {cost} in backend contract fails
    const badMissingParam: VerifyErrorMessages<typeof en, MissingContractParams> = true;
    void badMissingParam;
  });

  it("types resolver methods cleanly", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });
    const resolver = createErrorResolver({
      intl,
      adapters: [structuredCodeAdapter],
    });

    const resolved = resolver.resolve({ code: "auth.invalid_token" });
    expectTypeOf(resolved).toEqualTypeOf<ResolvedError>();

    const fields = resolver.resolveFields({});
    expectTypeOf(fields).toEqualTypeOf<readonly ResolvedFieldError[]>();

    const toast = resolver.toToastError({});
    expectTypeOf(toast).toEqualTypeOf<ToastError>();
  });

  it("checks placeholders with the instance's syntax (ICU plural, i18next)", () => {
    const icuEn = {
      errors: {
        cart: { too_many: "{count, plural, one {# item} other {# items}} is too many" },
        quota: { exceeded: "Used {used, number} of {limit, number}" },
      },
    } as const;
    type IcuOk = VerifyErrorMessages<
      typeof icuEn,
      { "cart.too_many": { count: number }; "quota.exceeded": { used: number; limit: number } },
      "errors",
      "icu"
    >;
    expectTypeOf<IcuOk>().toEqualTypeOf<true>();
    type IcuBad = VerifyErrorMessages<
      typeof icuEn,
      { "cart.too_many": { total: number } },
      "errors",
      "icu"
    >;
    expectTypeOf<IcuBad>().toEqualTypeOf<'Invalid placeholder "count" for error code "cart.too_many"'>();

    const i18nEn = { errors: { auth: { locked: "Locked for {{minutes}} minutes" } } } as const;
    type I18nOk = VerifyErrorMessages<
      typeof i18nEn,
      { "auth.locked": { minutes: number } },
      "errors",
      "i18next"
    >;
    expectTypeOf<I18nOk>().toEqualTypeOf<true>();

    // Unknown syntaxes cannot be checked, so only missing translations are reported.
    type Unknown = VerifyErrorMessages<
      typeof icuEn,
      { "cart.too_many": { total: number } },
      "errors",
      "custom"
    >;
    expectTypeOf<Unknown>().toEqualTypeOf<true>();
  });

  it("rejects adapters that only accept a narrow input", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });
    const narrow: ErrorWireAdapter<{ readonly code: string }> = {
      parse: (raw): NormalizedError => ({ code: raw.code }),
    };
    // @ts-expect-error -- the resolver feeds adapters `unknown`, so they must accept it
    createErrorResolver({ intl, adapters: [narrow] });
    const safe: ErrorWireAdapter = {
      parse: (raw) =>
        typeof raw === "object" && raw !== null && "code" in raw && typeof raw.code === "string"
          ? { code: raw.code }
          : undefined,
    };
    expectTypeOf(
      createErrorResolver({ intl, adapters: [safe, structuredCodeAdapter] }),
    ).toHaveProperty("resolve");
  });
});
