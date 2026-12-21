import { describe, expectTypeOf, it } from "vitest";
import { errorMessages } from "../../src/errors/index.js";
import type { apiErrors } from "../fixtures/error-contract.js";

describe("errorMessages from the registry type alone", () => {
  it("checks a catalog like the value form, without a registry value", () => {
    const ok = errorMessages<typeof apiErrors, "icu", true>({ part: true })({
      auth: { email_taken: { message: "{email} is already registered." } },
    });
    expectTypeOf(ok.auth.email_taken.message).toEqualTypeOf<"{email} is already registered.">();
  });

  it("rejects a message that uses a param the code lacks", () => {
    // @ts-expect-error `{nope}` is not a param of auth.email_taken
    errorMessages<typeof apiErrors, "icu", true>({ part: true })({
      auth: { email_taken: { message: "{nope}" } },
    });
  });

  it("rejects a catalog that leaves a code out, unless it is a part", () => {
    // @ts-expect-error the other codes have no message
    errorMessages<typeof apiErrors, "icu">()({
      auth: { email_taken: { message: "{email} is already registered." } },
    });
  });
});
