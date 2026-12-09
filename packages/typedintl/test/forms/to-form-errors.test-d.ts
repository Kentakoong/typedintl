import { describe, expectTypeOf, it } from "vitest";
import {
  createErrorClient,
  type FormErrorPayload,
  type FormFieldName,
} from "../../src/errors/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

interface SignupValues {
  readonly email: string;
  readonly items: readonly { readonly name: string }[];
}

describe("toFormErrors fields", () => {
  const errors = createErrorClient(apiErrors, { intl: createErrorsIntl() });
  const problem = errors.from({});

  it("any string without a values type", () => {
    expectTypeOf<FormFieldName>().toEqualTypeOf<string>();
    expectTypeOf(
      errors.toFormErrors(problem, { fields: ["anything"] }),
    ).toEqualTypeOf<FormErrorPayload>();
  });

  it("form value keys and paths under them with a values type", () => {
    errors.toFormErrors<SignupValues>(problem, {
      fields: ["email", "items", "items.0.name", "items[0].name"],
    });
    // @ts-expect-error -- not a field of SignupValues.
    errors.toFormErrors<SignupValues>(problem, { fields: ["password"] });
    // @ts-expect-error -- a prefix must be a whole key.
    errors.toFormErrors<SignupValues>(problem, { fields: ["emailx"] });
  });
});
