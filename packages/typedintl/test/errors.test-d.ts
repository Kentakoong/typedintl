import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../src/core/index.js";
import {
  createErrorResolver,
  structuredCodeAdapter,
  type ResolvedError,
  type ResolvedFieldError,
  type ToastError,
  type VerifyErrorMessages,
} from "../src/errors/index.js";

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
});
