/* oxlint-disable typescript/no-unsafe-type-assertion, typescript/consistent-type-assertions -- Catalogs the typed client would refuse (a date format on a string param, a missing message). */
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
    "room.flag": { status: 409, params: { v: p.boolean() }, title: "Flag room" },
    "room.count": { status: 409, params: { n: p.integer() }, title: "Count room" },
    "room.ordinal": { status: 409, params: { n: p.integer() }, title: "Ordinal room" },
    "room.any": { status: 409, params: { n: p.integer() } },
    "room.date_fmt": { status: 409, params: { v: p.string() }, title: "Date room" },
    "room.cost": { status: 409, params: { n: p.number() }, title: "Cost room" },
    "room.mix": { status: 409, params: { note: p.string(), tag: p.string() } },
    "room.proto": { status: 409, params: { toString: p.string() }, title: "Proto room" },
    "room.proto_print": {
      status: 409,
      params: { valueOf: p.string() },
      title: "Proto print room",
    },
    "room.nomsg": { status: 409, params: { v: p.string() }, title: "No message" },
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
    flag: { message: "{v, select, true {A} false {A} other {B}}", title: "Flag room" },
    count: {
      message: "{n, plural, =0 {A} =1 {A} =2 {A} other {B}}",
      title: "Count room",
    },
    ordinal: {
      message: "{n, selectordinal, one {1st} two {2nd} few {3rd} other {Nth}}",
      title: "Ordinal room",
    },
    any: { message: "{n, plural, other {Any amount.}}" },
    date_fmt: { message: "On {v}.", title: "Date room" },
    cost: { message: "Cost {n, number}.", title: "Cost room" },
    mix: { message: "{tag, select, x {X} other {Fixed.}}" },
    proto: { message: "{toString, select, a {A} other {Fixed.}}", title: "Proto room" },
    proto_print: { message: "Room {valueOf}.", title: "Proto print room" },
    nomsg: { message: "Has {v}.", title: "No message" },
  },
  enums: { size: { small: "small", large: "large" } },
  generic: {
    client: { message: "That didn't work." },
    server: { message: "Something went wrong." },
    network: { message: "Offline." },
  },
  support: "Error ID: {id}",
});

// The date format on a string param is something the typed catalog refuses.
const loose = {
  ...catalog,
  room: { ...catalog.room, date_fmt: { message: "On {v, date, short}.", title: "Date room" } },
};

function setup(misses: unknown[] = []) {
  const issues: ErrorClientIssue[] = [];
  const intl = createIntl({
    onMissing: (event) => {
      misses.push(event);
    },
    defaultLocale: "en",
    locales: { en: { errors: loose as never } },
    syntax: icuSyntax,
  });
  const errors = createErrorClient(registry, {
    intl: intl as never,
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

  it("renders the other case when a missing enum param only picks between cases", () => {
    const { errors } = setup();
    const problem = errors.from({ code: "room.pick", status: 409 });
    expect(problem.kind).toBe("degraded");
    expect(errors.message(problem)).toBe("Room.");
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

  it("does not render a boolean or number message whose cases differ from its fallback", () => {
    const { errors } = setup();
    expect(errors.message(errors.from({ code: "room.flag", status: 409 }))).toBe("Flag room");
    expect(errors.message(errors.from({ code: "room.count", status: 409 }))).toBe("Count room");
    expect(errors.message(errors.from({ code: "room.ordinal", status: 409 }))).toBe("Ordinal room");
  });

  it("renders a plural that only has other", () => {
    const { errors } = setup();
    expect(errors.message(errors.from({ code: "room.any", status: 409 }))).toBe("Any amount.");
  });

  it("falls back, never to a key, when a date or number format cannot take the probe", () => {
    const { errors } = setup();
    expect(errors.message(errors.from({ code: "room.date_fmt", status: 409 }))).toBe("Date room");
    expect(errors.message(errors.from({ code: "room.cost", status: 409 }))).toBe("Cost room");
  });

  it("never shows html, object or array wire values", () => {
    const { errors } = setup();
    for (const tag of ["<b>x</b>", { a: 1 }, ["x"]]) {
      const problem = errors.from({
        code: "room.mix",
        status: 409,
        params: { note: "<i>n</i>", tag },
      });
      const text = errors.message(problem);
      expect(text).toBe("Fixed.");
      expect(text).not.toMatch(/[<>]/u);
    }
  });

  it("reports a missing message for a degraded code that has none", () => {
    const issues: ErrorClientIssue[] = [];
    // A catalog without the code's message, which the typed client would refuse.
    const bare = createIntl({
      defaultLocale: "en",
      locales: {
        en: { errors: { generic: catalog.generic, support: "Error ID: {id}", room: {} } as never },
      },
      syntax: icuSyntax,
    });
    const errors = createErrorClient(registry, {
      intl: bare as never,
      onIssue: (issue) => {
        issues.push(issue);
      },
    });
    const problem = errors.from({ code: "room.nomsg", status: 409 });
    expect(problem.kind).toBe("degraded");
    expect(errors.message(problem)).toBe("That didn't work.");
    expect(issues).toContainEqual(
      expect.objectContaining({ kind: "missing-message", code: "room.nomsg" }),
    );
  });

  it("treats a missing param named like an Object.prototype member as missing", () => {
    const { errors } = setup();
    expect(errors.message(errors.from({ code: "room.proto", status: 409 }))).toBe("Fixed.");
    expect(errors.message(errors.from({ code: "room.proto_print", status: 409 }))).toBe(
      "Proto print room",
    );
  });

  it("reports nothing for its probe renders", () => {
    const misses: unknown[] = [];
    const { errors } = setup(misses);
    for (const code of ["room.print", "room.fixed", "room.flag", "room.cost", "room.date_fmt"]) {
      errors.message(errors.from({ code, status: 409 }));
      errors.present(errors.from({ code, status: 409 }));
    }
    expect(misses).toEqual([]);
  });

  it("reports a message served from the fallback locale once, as a known problem does", () => {
    const misses: unknown[] = [];
    const intl = createIntl({
      onMissing: (event) => {
        misses.push(event);
      },
      defaultLocale: "th",
      fallbackLocale: "en",
      locales: { th: { errors: {} as never }, en: { errors: loose as never } },
      syntax: icuSyntax,
    });
    const errors = createErrorClient(registry, { intl: intl as never });
    const known = errors.from({ code: "room.fixed", status: 409, params: { reason: "quota" } });
    expect(known.kind).toBe("known");
    errors.message(known);
    const expected = misses.splice(0);
    expect(expected).toHaveLength(1);
    const degraded = errors.from({ code: "room.fixed", status: 409 });
    expect(degraded.kind).toBe("degraded");
    expect(errors.message(degraded)).toBe("This room is fixed.");
    expect(misses).toEqual(expected);
    misses.length = 0;
    errors.present(degraded);
    expect(misses).toHaveLength(1);
    // The missing params are reported once, through onIssue, never as a missing-params event.
    for (const code of ["room.fixed", "room.limit", "room.any", "room.mix", "room.flag"]) {
      misses.length = 0;
      const problem = errors.from({ code, status: 409 });
      expect(problem.kind).toBe("degraded");
      errors.message(problem);
      expect(misses.map((miss) => (miss as { reason?: string }).reason)).not.toContain(
        "missing-params",
      );
      expect(misses).toHaveLength(1);
    }
  });
});
