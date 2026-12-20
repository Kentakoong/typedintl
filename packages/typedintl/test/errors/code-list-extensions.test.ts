import { describe, expect, it } from "vitest";
import {
  codeFromLegacyNumber,
  codeListField,
  defineErrors,
  type RegistryWithExtensions,
} from "../../src/errors/index.js";

/** A registry as `typedintl contract pull` converts a code-list v3 source, then `--gen ts`. */
const apiErrors = defineErrors({
  name: "errors",
  version: "1.0.0",
  domains: ["team", "billing"],
  codes: {
    "team.denied": { status: 403, title: "Denied" },
    "billing.card_declined": { status: 402, title: "Card declined" },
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

describe("code-list extensions", () => {
  it("maps a legacy number to its code", () => {
    expect(codeFromLegacyNumber(apiErrors, 3000)).toBe("team.denied");
    expect(codeFromLegacyNumber(apiErrors, 3001)).toBe("team.denied");
    expect(codeFromLegacyNumber(apiErrors, 4020)).toBe("billing.card_declined");
    const unknown: number = 9999;
    expect(codeFromLegacyNumber(apiErrors, unknown)).toBeUndefined();
  });

  it("reads a kept code-list field of a code, from fields or a per-code map", () => {
    expect(codeListField(apiErrors, "team.denied", "sessionEffect")).toBe("refused");
    expect(codeListField(apiErrors, "team.denied", "origin")).toBe("auth");
    expect(codeListField(apiErrors, "team.denied", "legacyNumericCodes")).toEqual([3000, 3001]);
    expect(codeListField(apiErrors, "billing.card_declined", "legacyNumericCodes")).toEqual([4020]);
    const code: string = "billing.card_declined";
    expect(codeListField(apiErrors, code, "sessionEffect")).toBeUndefined();
  });

  it("answers undefined for a registry without code-list extensions or with odd ones", () => {
    const plain = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["a"],
      codes: { "a.b": { status: 400 } },
    });
    expect(codeFromLegacyNumber(plain, 1)).toBeUndefined();
    expect(codeListField(plain, "a.b", "sessionEffect")).toBeUndefined();
    const odd: RegistryWithExtensions = {
      extensions: {
        "x-code-list": { legacyNumericCodes: { "a.b": "7", __proto__: [1] }, fields: [] },
      },
    };
    expect(codeFromLegacyNumber(odd, 7)).toBeUndefined();
    expect(codeListField(odd, "a.b", "constructor")).toBeUndefined();
    expect(codeListField(odd, "toString", "fields")).toBeUndefined();
  });

  it("reads a JSON registry (the vendored file) the same way", () => {
    const vendored: unknown = JSON.parse(JSON.stringify(apiErrors));
    const registry: RegistryWithExtensions =
      typeof vendored === "object" && vendored !== null ? vendored : {};
    expect(codeFromLegacyNumber(registry, 4020)).toBe("billing.card_declined");
    expect(codeListField(registry, "team.denied", "sessionEffect")).toBe("refused");
  });
});
