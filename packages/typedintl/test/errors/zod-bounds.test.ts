import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createErrorClient, createProblems, mapIssueToCode } from "../../src/errors/index.js";
import { createZodV4ErrorMap, decodeError } from "../../src/forms/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

function setup() {
  const problems = createProblems(apiErrors);
  const errors = createErrorClient(apiErrors, { intl: createErrorsIntl(), timeZone: "UTC" });
  return { problems, errors };
}

const isCode = (code: string): boolean => Object.hasOwn(apiErrors.codes, code);

function zodIssue(schema: z.ZodType, value: unknown) {
  const result = schema.safeParse(value);
  if (result.success) throw new Error("expected an issue");
  return result.error.issues[0];
}

const valibotIssue = (type: string, requirement: unknown) => ({
  kind: "validation",
  type,
  requirement,
});

describe("ERR-04: shared Zod / Valibot mapping", () => {
  it("dates map to min_date / max_date with an RFC 3339 bound", () => {
    const min = zodIssue(z.date().min(new Date("2026-01-01T00:00:00Z")), new Date(0));
    expect(mapIssueToCode(min, isCode)).toEqual({
      code: "validation.min_date",
      params: { min: "2026-01-01T00:00:00Z" },
    });
    const max = zodIssue(z.date().max(new Date("2026-01-01T00:00:00.5Z")), new Date(2 ** 42));
    expect(mapIssueToCode(max, isCode)).toEqual({
      code: "validation.max_date",
      params: { max: "2026-01-01T00:00:00.500Z" },
    });
  });

  it("exclusive bounds map to greater_than / less_than", () => {
    expect(mapIssueToCode(zodIssue(z.number().gt(5), 5))).toEqual({
      code: "validation.greater_than",
      params: { min: 5 },
    });
    expect(mapIssueToCode(zodIssue(z.number().lt(5), 5))).toEqual({
      code: "validation.less_than",
      params: { max: 5 },
    });
    expect(mapIssueToCode(zodIssue(z.number().positive(), 0)).code).toBe("validation.greater_than");
    expect(mapIssueToCode(zodIssue(z.number().min(5), 4))).toEqual({
      code: "validation.min",
      params: { min: 5 },
    });
  });

  it("bigint bounds are exact or map to format range", () => {
    expect(mapIssueToCode(zodIssue(z.bigint().min(3n), 1n))).toEqual({
      code: "validation.min",
      params: { min: 3 },
    });
    expect(mapIssueToCode(zodIssue(z.bigint().gt(2n ** 70n), 1n))).toEqual({
      code: "validation.greater_than",
      params: { min: 2 ** 70 },
    });
    expect(mapIssueToCode(zodIssue(z.bigint().min(2n ** 53n + 1n), 1n))).toEqual({
      code: "validation.format",
      params: { format: "range" },
    });
  });

  it("Valibot value actions, with Date requirements", () => {
    const issue = valibotIssue;
    expect(mapIssueToCode(issue("gt_value", 1))).toEqual({
      code: "validation.greater_than",
      params: { min: 1 },
    });
    expect(mapIssueToCode(issue("max_value", 9))).toEqual({
      code: "validation.max",
      params: { max: 9 },
    });
    expect(mapIssueToCode(issue("lt_value", new Date("2026-01-01T00:00:00Z")))).toEqual({
      code: "validation.max_date",
      params: { max: "2025-12-31T23:59:59.999Z" },
    });
  });

  it("server and client agree, and the messages render the bound", () => {
    const { problems, errors } = setup();
    const schema = z.object({
      starts: z.date().min(new Date("2026-01-01T00:00:00Z")),
      count: z.number().gt(5),
    });
    const result = schema.safeParse({ starts: new Date(0), count: 5 });
    if (result.success) throw new Error("expected issues");
    const problem = errors.from(problems.toBody(problems.validation(result.error.issues)).body);
    const presented = errors.present(problem).fields.map((field) => field.message);
    expect(presented).toEqual([
      "Must be Jan 1, 2026, 12:00 AM or later.",
      "Must be greater than 5.",
    ]);
    const errorMap = createZodV4ErrorMap({ registry: apiErrors });
    const clientCodes = result.error.issues.map((issue) => {
      const message = errorMap({ ...issue });
      return decodeError(typeof message === "string" ? message : message?.message);
    });
    expect(clientCodes).toEqual(
      problem.fields.map((field) => ({ code: field.code, params: field.params })),
    );
  });
});
