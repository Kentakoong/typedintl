import { describe, expectTypeOf, it } from "vitest";
import {
  createProblems,
  defineErrors,
  validationCodes,
  type ErrorRegistry,
  type ProblemError,
  type ServerProblem,
} from "../../src/errors/index.js";

const withoutPreset = defineErrors({
  name: "no-preset",
  version: "1.0.0",
  domains: ["billing"],
  codes: { "billing.denied": { status: 402 } },
});

const withPreset = defineErrors({
  name: "preset",
  version: "1.0.0",
  extends: [validationCodes],
  domains: ["billing"],
  codes: { "billing.denied": { status: 402 } },
});

describe("problems.validation()", () => {
  it("is not callable without validation.failed", () => {
    const problems = createProblems(withoutPreset);
    expectTypeOf(problems.validation).toBeNever();
    // @ts-expect-error -- the registry has no validation.failed (validationCodes preset)
    problems.validation([]);
  });

  it("is callable with the validationCodes preset and on untyped registries", () => {
    const problems = createProblems(withPreset);
    expectTypeOf(problems.validation([])).toEqualTypeOf<
      ProblemError<ServerProblem<"validation.failed">>
    >();
    const loose = createProblems<ErrorRegistry>(withPreset);
    expectTypeOf(loose.validation([])).toEqualTypeOf<
      ProblemError<ServerProblem<"validation.failed">>
    >();
  });
});

describe("defineErrors", () => {
  it("rejects unknown code fields at the type level", () => {
    defineErrors({
      name: "typo",
      version: "1.0.0",
      domains: ["auth"],
      // @ts-expect-error -- `retriable` is not a field of a code (did you mean retryable?)
      codes: { "auth.x": { status: 503, retriable: true } },
    });
    defineErrors({
      name: "ok",
      version: "1.0.0",
      domains: ["auth"],
      codes: { "auth.x": { status: 503, retryable: true, deprecated: { since: "1.0.0" } } },
    });
  });
});
