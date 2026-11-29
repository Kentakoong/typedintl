// Type-performance guard: a synthetic 900-code registry through every type-level entry point.
// Measure with `tsc --extendedDiagnostics` on this file (see the Error-Contract page of the wiki).
import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  createProblems,
  type CodeOf,
  type FieldCodeOf,
  type MessageArgsOf,
  type ParamsOf,
  type Problem,
} from "../../src/errors/index.js";
import { tiError } from "../../src/forms/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { largeErrors, largeMessages } from "../fixtures/large-registry.js";

type Large = typeof largeErrors;

describe("900-code registry", () => {
  it("derives codes and params", () => {
    expectTypeOf<"d29.code29">().toExtend<CodeOf<Large>>();
    expectTypeOf<"d00.group0.code">().toExtend<FieldCodeOf<Large>>();
    expectTypeOf<ParamsOf<Large, "d05.code1">>().toEqualTypeOf<{
      readonly x: number;
      readonly y?: string;
    }>();
    expectTypeOf<MessageArgsOf<Large, "d05.code4">>().toEqualTypeOf<{ readonly x: string }>();
  });

  it("server, client and forms entry points stay usable", () => {
    const problems = createProblems(largeErrors);
    problems.problem("d10.code1", { x: 3 });
    // @ts-expect-error -- x is required
    problems.problem("d10.code1");
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { errors: largeMessages } },
      syntax: icuSyntax,
    });
    const errors = createErrorClient(largeErrors, { intl });
    const problem: Problem<Large> = errors.from({});
    if (errors.is(problem, "d20.code2")) expectTypeOf(problem.params.x).toEqualTypeOf<number>();
    tiError(largeErrors, "d01.code5", { x: "a" });
  });
});
