import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  defineErrors,
  errorMessages,
  p,
  type ErrorClientIssue,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const registry = defineErrors({
  name: "degraded-api",
  version: "1.0.0",
  domains: ["room"],
  enums: { size: ["small", "large"] },
  codes: {
    "room.fixed": { status: 409, params: { reason: p.string() } },
    "room.print": { status: 409, params: { name: p.string() }, title: "Room full" },
    "room.pick": { status: 409, params: { size: p.enum("size") }, title: "Room unavailable" },
    "room.limit": { status: 409, params: { limit: p.integer() } },
  },
});

const catalog = errorMessages(
  registry,
  icuSyntax,
)({
  room: {
    fixed: {
      message:
        "{reason, select, quota {Quota reached.} expired {Expired.} other {This room is fixed.}}",
    },
    print: { message: "Room {name} is full.", title: "Room full" },
    pick: {
      message: "{size, select, small {Small room.} large {Large room.} other {Room.}}",
      title: "Room unavailable",
    },
    limit: { message: "{limit, plural, other {Over the limit.}}" },
  },
  enums: { size: { small: "small", large: "large" } },
  generic: {
    client: { message: "That didn't work." },
    server: { message: "Something went wrong." },
    network: { message: "Offline." },
  },
  support: "Error ID: {id}",
});

function setup() {
  const issues: ErrorClientIssue[] = [];
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { errors: catalog } },
    syntax: icuSyntax,
  });
  const errors = createErrorClient(registry, {
    intl,
    onIssue: (issue) => {
      issues.push(issue);
    },
  });
  return { errors, issues };
}

describe("degraded problems render their own message", () => {
  it("renders the other case of a select when the param is missing", () => {
    const { errors, issues } = setup();
    const problem = errors.from({ code: "room.fixed", status: 409 });
    expect(problem).toMatchObject({ kind: "degraded", invalid: ["reason"] });
    expect(errors.message(problem)).toBe("This room is fixed.");
    expect(errors.present(problem).message).toBe("This room is fixed.");
    expect(issues).toContainEqual({
      kind: "invalid-params",
      code: "room.fixed",
      invalid: ["reason"],
    });
  });

  it("falls back when the message prints the missing param", () => {
    const { errors } = setup();
    const problem = errors.from({ code: "room.print", status: 409 });
    expect(problem.kind).toBe("degraded");
    expect(errors.message(problem)).toBe("Room full");
  });

  it("falls back when the missing param picks between two cases", () => {
    const { errors } = setup();
    const problem = errors.from({ code: "room.pick", status: 409 });
    expect(problem.kind).toBe("degraded");
    expect(errors.message(problem)).toBe("Room unavailable");
  });

  it("never shows an ill-typed value: it counts as missing", () => {
    const { errors, issues } = setup();
    const problem = errors.from({ code: "room.limit", status: 409, params: { limit: "5" } });
    expect(problem).toMatchObject({ kind: "degraded", invalid: ["limit"] });
    expect(errors.message(problem)).toBe("Over the limit.");
    expect(issues).toContainEqual({
      kind: "invalid-params",
      code: "room.limit",
      invalid: ["limit"],
    });
    const wrongType = errors.from({ code: "room.fixed", status: 409, params: { reason: 7 } });
    expect(wrongType.kind).toBe("degraded");
    expect(errors.message(wrongType)).toBe("This room is fixed.");
  });

  it("applies the same rule to field errors and form entries", () => {
    const { errors } = setup();
    const problem = errors.from({
      code: "room.fixed",
      status: 422,
      fields: [
        { path: ["a"], code: "room.fixed" },
        { path: ["b"], code: "room.print" },
      ],
    });
    expect(errors.present(problem).fields.map((field) => field.message)).toEqual([
      "This room is fixed.",
      "Room full",
    ]);
    const form = errors.toFormErrors(problem);
    expect(form.fields.map((field) => field.code)).toEqual([
      "errors.room.fixed.message",
      "errors.room.print.title",
    ]);
    expect(form.code).toBe("errors.room.fixed.message");
    expect(errors.t.dynamic(form.code ?? "")).toBe("This room is fixed.");
  });

  it("renders the same through the translator", () => {
    const { errors } = setup();
    expect(errors.t.dynamic("room.fixed")).toBe("This room is fixed.");
  });
});
