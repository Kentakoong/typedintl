import { describe, expect, it } from "vitest";
import {
  codeFromLegacyNumber,
  defineErrors,
  errorFacts,
  isKnownCode,
  p,
  validationCodes,
} from "../../src/errors/registry-entry.js";

const apiErrors = defineErrors({
  name: "facts-api",
  version: "1.0.0",
  domains: ["team", "billing"],
  enums: { plan: ["free", "pro"] },
  extends: [validationCodes],
  codes: {
    "team.denied": { status: 403, surface: "screen" },
    "team.busy": { status: 503, retryable: true, params: { plan: p.enum("plan") } },
    "billing.card_declined": {
      status: 402,
      params: { items: p.list(p.object({ sku: p.string() })).optional() },
    },
    "team.draft": { origin: "client" },
  },
  extensions: {
    "x-code-list": {
      schemaVersion: 3,
      origin: { "team.denied": "auth" },
      legacyNumericCodes: { "team.denied": [3000, 3001], "billing.card_declined": [4020] },
      fields: { "team.denied": { sessionEffect: "refused" } },
    },
  },
} as const);

describe("errorFacts", () => {
  it("answers status, retryable, surface, origin and params per code, with the defaults", () => {
    expect(errorFacts(apiErrors, "team.denied")).toMatchObject({
      code: "team.denied",
      status: 403,
      retryable: false,
      surface: "screen",
      origin: "server",
      params: {},
    });
    expect(errorFacts(apiErrors, "team.busy")).toMatchObject({
      status: 503,
      retryable: true,
      surface: "toast",
      params: { plan: { type: "enum", enum: "plan" } },
    });
    expect(errorFacts(apiErrors, "billing.card_declined")?.params).toMatchObject({
      items: {
        type: "list",
        optional: true,
        of: { type: "object", fields: { sku: { type: "string" } } },
      },
    });
    expect(errorFacts(apiErrors, "team.draft")).toMatchObject({
      origin: "client",
      status: undefined,
    });
  });

  it("knows the codes of extends and the transport codes", () => {
    expect(errorFacts(apiErrors, "validation.failed")?.status).toBe(422);
    expect(errorFacts(apiErrors, "network.offline")).toMatchObject({
      origin: "client",
      retryable: true,
      status: undefined,
    });
    expect(errorFacts(apiErrors, "internal.unexpected")?.status).toBe(500);
  });

  it("is undefined for an unknown code, and never answers from Object.prototype", () => {
    expect(errorFacts(apiErrors, "team.nope")).toBeUndefined();
    expect(errorFacts(apiErrors, "constructor")).toBeUndefined();
    expect(errorFacts(apiErrors, "__proto__")).toBeUndefined();
    expect(isKnownCode(apiErrors, "toString")).toBe(false);
  });

  it("keeps the code-list fields of a code as extensions (fields win over the per-code maps)", () => {
    expect(errorFacts(apiErrors, "team.denied")?.extensions).toEqual({
      origin: "auth",
      legacyNumericCodes: [3000, 3001],
      sessionEffect: "refused",
    });
    expect(errorFacts(apiErrors, "billing.card_declined")?.extensions).toEqual({
      legacyNumericCodes: [4020],
    });
    expect(errorFacts(apiErrors, "team.busy")?.extensions).toEqual({});
  });

  it("returns the same object for a code every time, per registry", () => {
    expect(errorFacts(apiErrors, "team.busy")).toBe(errorFacts(apiErrors, "team.busy"));
    const other = defineErrors({
      name: "other",
      version: "1.0.0",
      domains: ["team"],
      codes: { "team.busy": { status: 429 } },
    });
    expect(errorFacts(other, "team.busy")?.status).toBe(429);
    expect(errorFacts(apiErrors, "team.busy")?.status).toBe(503);
  });

  it("works on a registry read from JSON", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A registry read back from JSON has the shape of the one it came from.
    const json = JSON.parse(JSON.stringify(apiErrors)) as typeof apiErrors;
    expect(errorFacts(json, "team.denied")?.status).toBe(403);
    expect(isKnownCode(json, "team.denied")).toBe(true);
    expect(codeFromLegacyNumber(json, 3001)).toBe("team.denied");
  });
});

describe("isKnownCode", () => {
  it("tells registry codes from anything else", () => {
    expect(isKnownCode(apiErrors, "team.denied")).toBe(true);
    expect(isKnownCode(apiErrors, "network.timeout")).toBe(true);
    expect(isKnownCode(apiErrors, "team.nope")).toBe(false);
    expect(isKnownCode(apiErrors, "")).toBe(false);
  });
});

describe("the registry the light entry builds", () => {
  it("has the enums table, and the legacy lookup, without an error client", () => {
    expect(apiErrors.enums).toEqual({ plan: ["free", "pro"], ...validationCodes.enums });
    expect(codeFromLegacyNumber(apiErrors, 4020)).toBe("billing.card_declined");
  });
});
