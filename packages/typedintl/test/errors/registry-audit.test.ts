import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createProblems,
  defineErrors,
  p,
  toRegistryJson,
  validateRegistry,
  validationCodes,
} from "../../src/errors/index.js";
import { matchesParam } from "../../src/errors/registry/index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const paths = (input: unknown): string[] => validateRegistry(input).map((issue) => issue.path);

/** Ids of the canonical `domains`. */
const ids = (domains: unknown): unknown[] =>
  Array.isArray(domains)
    ? domains.map((domain: unknown) =>
        typeof domain === "object" && domain !== null && "id" in domain ? domain.id : domain,
      )
    : [];

describe("canonical form (toRegistryJson)", () => {
  // Every set in code-unit order, where en-US (and da-DK) collation disagree: "B" < "a",
  // "a1" < "a_" and "aa" < "z" (Danish sorts "aa" as å, after z).
  const registry = {
    name: "sets",
    version: "1.0.0",
    surfaces: ["toast", "Banner", "field"],
    domains: ["z", "a_", "aa", "a1"],
    enums: { tier: ["pro", "a", "B", "aa", "z"] },
    codes: {
      "a1.x": { status: 400 },
      "a_.x": { status: 400, params: { tier: { type: "enum", enum: "tier" } } },
      "aa.x": { status: 400, surface: "Banner" },
      "z.x": { status: 400 },
    },
    retired: [{ code: "z.old" }, { code: "aa.old" }, { code: "a_.old" }, { code: "a1.old" }],
  };
  const reordered = {
    ...registry,
    surfaces: ["field", "Banner", "toast"],
    domains: ["a1", "aa", "a_", "z"],
    enums: { tier: ["z", "B", "aa", "pro", "a"] },
    retired: registry.retired.toReversed(),
  };

  it("sorts every set in code-unit order, never with localeCompare", () => {
    vi.spyOn(String.prototype, "localeCompare").mockImplementation(() => {
      throw new Error("localeCompare depends on the host locale");
    });
    const json = toRegistryJson(registry);
    expect(json["surfaces"]).toEqual(["Banner", "field", "toast"]);
    expect(ids(json["domains"])).toEqual([
      "a1",
      "a_",
      "aa",
      "internal",
      "network",
      "response",
      "z",
    ]);
    expect(json["enums"]).toEqual({ tier: ["B", "a", "aa", "pro", "z"] });
    expect(json["retired"]).toEqual([
      { code: "a1.old" },
      { code: "a_.old" },
      { code: "aa.old" },
      { code: "z.old" },
    ]);
    expect(Object.keys(json["codes"] ?? {})).toEqual([
      "a1.x",
      "a_.x",
      "aa.x",
      "internal.unexpected",
      "network.aborted",
      "network.offline",
      "network.timeout",
      "response.invalid",
      "z.x",
    ]);
  });

  it("is the same JSON for inputs that only reorder sets", () => {
    expect(JSON.stringify(toRegistryJson(reordered))).toBe(
      JSON.stringify(toRegistryJson(registry)),
    );
    expect(validateRegistry(toRegistryJson(registry))).toEqual([]);
  });
});

describe("validateRegistry matches the JSON Schema", () => {
  const base = {
    name: "strict",
    version: "1.0.0",
    domains: ["auth"],
    codes: { "auth.locked": { status: 423 }, "auth.gone": { status: 410 } },
  };
  const withCode = (def: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    ...base,
    ...extra,
    codes: { ...base.codes, "auth.x": { status: 400, ...def } },
  });

  it("rejects unknown fields at every level", () => {
    expect(paths({ ...base, extra: true })).toEqual(["extra"]);
    expect(paths(withCode({ retriable: true }))).toEqual(["codes.auth.x.retriable"]);
    expect(paths(withCode({ params: { a: { type: "string", optinal: true } } }))).toEqual([
      "codes.auth.x.params.a.optinal",
    ]);
    expect(paths(withCode({ params: { a: { type: "string", enum: "tier" } } }))).toEqual([
      "codes.auth.x.params.a.enum",
    ]);
    expect(
      paths(withCode({ params: { a: { type: "list", of: { type: "string", nope: 1 } } } })),
    ).toEqual(["codes.auth.x.params.a.of.nope"]);
    expect(paths({ ...base, domains: [{ id: "auth", team: "x" }] })).toEqual(["domains.0.team"]);
    expect(paths({ ...base, retired: [{ code: "auth.old", when: "1.0.0" }] })).toEqual([
      "retired.0.when",
    ]);
    expect(paths(withCode({ deprecated: { since: "1.0.0", by: "auth.locked" } }))).toEqual([
      "codes.auth.x.deprecated.by",
    ]);
  });

  it("checks deprecated and its replacedBy", () => {
    expect(paths(withCode({ deprecated: "yes" }))).toEqual(["codes.auth.x.deprecated"]);
    expect(paths(withCode({ deprecated: true }))).toEqual(["codes.auth.x.deprecated"]);
    expect(paths(withCode({ deprecated: { since: 1 } }))).toEqual([
      "codes.auth.x.deprecated.since",
    ]);
    const replaced = (replacedBy: string, extra: Record<string, unknown> = {}) =>
      validateRegistry(withCode({ deprecated: { replacedBy } }, extra)).map(
        (issue) => issue.message,
      );
    expect(replaced("auth.x")).toEqual(["a code cannot replace itself"]);
    expect(replaced("auth.old", { retired: [{ code: "auth.old" }] })).toEqual([
      '"auth.old" is retired',
    ]);
    expect(replaced("auth.nope")).toEqual(['"auth.nope" is not a code of this registry']);
    expect(replaced("auth.locked")).toEqual([]);
    const internalTarget = {
      ...base,
      codes: {
        "auth.x": { status: 400, deprecated: { replacedBy: "auth.y" } },
        "auth.y": { status: 400, visibility: "internal" },
      },
    };
    expect(paths(internalTarget)).toEqual(["codes.auth.x.deprecated.replacedBy"]);
    // An internal code may point at another internal code.
    const internalBoth = structuredClone(internalTarget);
    Object.assign(internalBoth.codes["auth.x"], { visibility: "internal" });
    expect(paths(internalBoth)).toEqual([]);
  });

  it("checks retired entries and duplicate surfaces", () => {
    expect(paths({ ...base, retired: [{ code: "Auth Old" }] })).toEqual(["retired.0.code"]);
    expect(paths({ ...base, retired: [{ code: "auth.old" }, { code: "auth.old" }] })).toEqual([
      "retired.1.code",
    ]);
    expect(paths({ ...base, retired: [{ code: "auth.old", since: 2 }] })).toEqual([
      "retired.0.since",
    ]);
    expect(paths({ ...base, retired: [{ code: "auth.old" }] })).toEqual([]);
    expect(paths({ ...base, surfaces: ["toast", "toast"] })).toEqual(["surfaces"]);
    expect(paths({ ...base, extensions: "x" })).toEqual(["extensions"]);
    expect(paths(withCode({ title: 1 }))).toEqual(["codes.auth.x.title"]);
  });

  it("accepts builder params (their optional() method) and plain JSON params", () => {
    const registry = defineErrors({
      name: "builders",
      version: "1.0.0",
      domains: ["auth"],
      enums: { kind: ["a", "b"] },
      codes: {
        "auth.x": {
          status: 400,
          params: {
            a: p.string(),
            b: p.integer().optional(),
            c: p.enum("kind"),
            d: p.list(p.object({ e: p.string(), f: p.enum("kind").optional() })),
          },
        },
        "auth.y": { status: 400, params: { g: { type: "date", optional: true } } },
      },
    });
    expect(validateRegistry(registry)).toEqual([]);
    expect(validateRegistry(toRegistryJson(registry))).toEqual([]);
  });

  it("a registry with unknown fields throws in development when a problem factory is made", () => {
    expect(() =>
      createProblems(
        defineErrors({
          name: "typo",
          version: "1.0.0",
          domains: ["auth"],
          // @ts-expect-error -- `retriable` is not a field of a code
          codes: { "auth.x": { status: 503, retriable: true } },
        }),
      ),
    ).toThrow(/codes\.auth\.x\.retriable: unknown field "retriable"/u);
  });
});

const parent = (status: number, values: readonly string[]) =>
  defineErrors({
    name: `parent-${status}`,
    version: "1.0.0",
    domains: ["shared"],
    enums: { kind: values },
    codes: { "shared.code": { status } },
  });

describe("extends collisions", () => {
  it("reports codes and enums two parents define differently", () => {
    expect(() =>
      createProblems(
        defineErrors({
          name: "child",
          version: "1.0.0",
          extends: [parent(409, ["a", "b"]), parent(410, ["a", "c"])],
          domains: [],
          codes: {},
        }),
      ),
    ).toThrow(
      /extends\.1\.codes\.shared\.code: conflicts with extends\.0[\s\S]*extends\.1\.enums\.kind: conflicts with extends\.0/u,
    );
  });

  it("accepts parents that agree (enum values compare as sets); the first parent wins", () => {
    const merged = defineErrors({
      name: "child",
      version: "1.0.0",
      extends: [parent(409, ["a", "b"]), parent(409, ["b", "a"]), validationCodes],
      domains: [],
      codes: {},
    });
    expect(merged.codes["shared.code"].status).toBe(409);
    const unchecked = defineErrors(
      {
        name: "child",
        version: "1.0.0",
        extends: [parent(409, ["a"]), parent(410, ["b"])],
        domains: [],
        codes: {},
      },
      { validate: false },
    );
    expect(unchecked.codes["shared.code"].status).toBe(409);
    expect(unchecked.enums["kind"]).toEqual(["a"]);
  });

  it("lists a code retired by several parents once", () => {
    const base = defineErrors({
      name: "base",
      version: "1.0.0",
      domains: ["shared"],
      codes: { "shared.code": { status: 400 } },
      retired: [{ code: "shared.old" }],
    });
    const merged = defineErrors({
      name: "child",
      version: "1.0.0",
      extends: [base, base],
      domains: [],
      codes: {},
    });
    expect(merged.retired).toEqual([{ code: "shared.old" }]);
  });
});

describe("public projection", () => {
  // `validate: false`: validation rejects a public code replaced by an internal one, but the
  // projection must not leak one from an unvalidated registry either.
  const registry = defineErrors(
    {
      name: "pub",
      version: "1.0.0",
      domains: ["auth", { id: "ops", owner: "sre" }],
      enums: { reason: ["a"], tier: ["free"] },
      codes: {
        "auth.old": {
          status: 400,
          deprecated: { since: "1.0.0", replacedBy: "ops.secret", reason: "internal story" },
        },
        "auth.older": {
          status: 400,
          deprecated: { replacedBy: "auth.new", reason: "renamed" },
        },
        "auth.new": { status: 400, params: { tier: p.enum("tier") } },
        "ops.secret": {
          status: 500,
          visibility: "internal",
          deprecated: { replacedBy: "ops.other" },
          params: { reason: p.enum("reason") },
        },
        "ops.other": { status: 500, visibility: "internal" },
      },
      retired: [{ code: "auth.gone", since: "0.9.0", reason: "acme customer incident" }],
    },
    { validate: false },
  );

  it("validates (contract pull of a served public registry works)", () => {
    const json = toRegistryJson(registry, { public: true });
    expect(validateRegistry(json)).toEqual([]);
    // Idempotent: projecting the projection changes nothing.
    expect(toRegistryJson(json, { public: true })).toEqual(json);
  });

  it("leaks no internal codes, enums, domains or reasons", () => {
    const json = toRegistryJson(registry, { public: true });
    const codes = json["codes"] ?? {};
    expect(codes).toMatchObject({
      "auth.old": { deprecated: { since: "1.0.0" } },
      "auth.older": { deprecated: { replacedBy: "auth.new" } },
    });
    expect(json["enums"]).toEqual({ tier: ["free"] });
    expect(ids(json["domains"])).not.toContain("ops");
    expect(json["retired"]).toEqual([{ code: "auth.gone", since: "0.9.0" }]);
    const text = JSON.stringify(json);
    for (const leaked of ["ops", "internal story", "renamed", "acme", '"reason"']) {
      expect(text).not.toContain(leaked);
    }
    // The full projection keeps everything.
    expect(JSON.stringify(toRegistryJson(registry))).toContain("internal story");
  });
});

describe("datetime params", () => {
  const def = { type: "datetime" } as const;
  const registry = defineErrors({ name: "dates", version: "1.0.0", domains: [], codes: {} });

  it.each([
    "2026-02-30T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-01-01T24:00:00Z",
    "2026-01-01T23:60:00Z",
    "2026-01-01T23:59:60Z",
    "2026-01-01T00:00:00",
    "2026-01-01T00:00:00+07:00",
  ])("rejects %s", (value) => {
    expect(matchesParam(registry, def, value)).toBe(false);
  });

  it.each(["2024-02-29T23:59:59Z", "2026-09-30T16:59:59.123456789Z", "0001-01-01T00:00:00Z"])(
    "accepts %s",
    (value) => {
      expect(matchesParam(registry, def, value)).toBe(true);
    },
  );
});

describe("problems", () => {
  const apiErrors = defineErrors({
    name: "@acme/api",
    version: "1.0.0",
    domains: ["billing"],
    codes: {
      "billing.down": { status: 503 },
      "billing.denied": { status: 402 },
    },
  });

  it("instance is a valid URN with the contract name and request id percent-encoded", () => {
    const problems = createProblems(apiErrors, { requestId: () => "abc def/ä:%" });
    const { body } = problems.toBody(problems.problem("billing.denied"));
    expect(body.instance).toBe("urn:typedintl:%40acme%2Fapi:request:abc%20def%2F%C3%A4%3A%25");
    expect(body.requestId).toBe("abc def/ä:%");
    // RFC 8141: urn:<NID>:<NSS>, NSS made of pchar (unreserved, pct-encoded, sub-delims, : @) and /.
    expect(body.instance).toMatch(
      /^urn:[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]:(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[0-9A-F]{2})+$/u,
    );
    // A lone surrogate is encoded as U+FFFD instead of throwing.
    const lone = createProblems(apiErrors, { requestId: () => "x\uD800" });
    expect(lone.toBody(lone.problem("billing.denied")).body.instance).toBe(
      "urn:typedintl:%40acme%2Fapi:request:x%EF%BF%BD",
    );
  });

  it("registered 5xx problems get a request id, the one onInternal receives", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(apiErrors, { onInternal });
    const error = problems.problem("billing.down");
    const { body } = problems.toBody(error);
    expect(body.requestId).toMatch(/^req_/u);
    expect(body.instance).toBe(`urn:typedintl:%40acme%2Fapi:request:${body.requestId ?? ""}`);
    expect(onInternal).toHaveBeenCalledExactlyOnceWith(error, body.requestId);
    // 4xx without a configured id still carry none.
    expect(problems.toBody(problems.problem("billing.denied")).body.requestId).toBeUndefined();
  });

  it("validation() without the validationCodes preset tells onInternal the missing code", () => {
    const onInternal = vi.fn<(error: unknown, requestId: string) => void>();
    const problems = createProblems(apiErrors, { onInternal });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- simulates an untyped JS caller
    const validation = problems.validation as unknown as (input: readonly unknown[]) => unknown;
    const { status, body } = problems.toBody(validation([{ message: "x", path: ["a"] }]));
    expect(status).toBe(500);
    expect(body.code).toBe("internal.unexpected");
    const cause = onInternal.mock.calls[0]?.[0];
    expect(cause).toBeInstanceOf(TypeError);
    expect(String(cause)).toContain("Invalid problem params (unknown code validation.failed)");
  });
});
