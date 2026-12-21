import { describe, expectTypeOf, it } from "vitest";
import {
  codeFromLegacyNumber,
  codeListField,
  defineErrors,
  p,
  type CodeListFieldName,
  type LegacyNumberCode,
} from "../../src/errors/index.js";

const apiErrors = defineErrors({
  name: "errors",
  version: "1.0.0",
  domains: ["team", "billing"],
  codes: {
    "team.denied": { status: 403 },
    "billing.card_declined": { status: 402 },
  },
  extensions: {
    "x-code-list": {
      schemaVersion: 3,
      versionDerived: true,
      origin: { "team.denied": "auth" },
      legacyNumericCodes: { "team.denied": [3000, 3001], "billing.card_declined": [4020] },
      fields: { "team.denied": { sessionEffect: "refused" } },
    },
  },
} as const);
type Api = typeof apiErrors;

describe("code-list extension types", () => {
  it("infer the code of a legacy number", () => {
    expectTypeOf(codeFromLegacyNumber(apiErrors, 3000)).toEqualTypeOf<"team.denied" | undefined>();
    expectTypeOf(codeFromLegacyNumber(apiErrors, 4020)).toEqualTypeOf<
      "billing.card_declined" | undefined
    >();
    expectTypeOf<LegacyNumberCode<Api, 1>>().toEqualTypeOf<never>();
    const legacy: number = 3000;
    expectTypeOf(codeFromLegacyNumber(apiErrors, legacy)).toEqualTypeOf<
      "team.denied" | "billing.card_declined" | undefined
    >();
    expectTypeOf<
      LegacyNumberCode<{ extensions: Record<string, unknown> }>
    >().toEqualTypeOf<string>();
  });

  it("leave the registry-wide entries out of the field names", () => {
    expectTypeOf<CodeListFieldName<Api>>().toEqualTypeOf<
      "sessionEffect" | "origin" | "legacyNumericCodes"
    >();
  });

  it("infer a code's kept fields and their values", () => {
    expectTypeOf<CodeListFieldName<Api, "team.denied">>().toEqualTypeOf<
      "sessionEffect" | "origin" | "legacyNumericCodes"
    >();
    expectTypeOf<
      CodeListFieldName<Api, "billing.card_declined">
    >().toEqualTypeOf<"legacyNumericCodes">();
    expectTypeOf(codeListField(apiErrors, "team.denied", "sessionEffect")).toEqualTypeOf<
      "refused" | undefined
    >();
    expectTypeOf(codeListField(apiErrors, "team.denied", "legacyNumericCodes")).toEqualTypeOf<
      readonly [3000, 3001] | undefined
    >();
    // @ts-expect-error -- billing.card_declined keeps no sessionEffect
    codeListField(apiErrors, "billing.card_declined", "sessionEffect");
    const code: string = "team.denied";
    expectTypeOf(codeListField(apiErrors, code, "sessionEffect")).toEqualTypeOf<
      "refused" | undefined
    >();
  });

  it("fall back to string and unknown for a registry read from JSON", () => {
    const registry: { readonly extensions?: unknown } = {};
    expectTypeOf(codeFromLegacyNumber(registry, 1)).toEqualTypeOf<string | undefined>();
    expectTypeOf(codeListField(registry, "a.b", "anything")).toEqualTypeOf<unknown>();
  });
});

describe("per-code x-code-list fields", () => {
  const perCode = defineErrors({
    name: "errors",
    version: "1.0.0",
    domains: ["team"],
    codes: {
      "team.denied": { status: 403, "x-code-list": { sessionEffect: "refused" } },
      "team.gone": { status: 410 },
    },
  } as const);

  it("infer a code's own fields and their values", () => {
    expectTypeOf<CodeListFieldName<typeof perCode>>().toEqualTypeOf<"sessionEffect">();
    expectTypeOf<CodeListFieldName<typeof perCode, "team.gone">>().toEqualTypeOf<never>();
    expectTypeOf(codeListField(perCode, "team.denied", "sessionEffect")).toEqualTypeOf<
      "refused" | undefined
    >();
    // @ts-expect-error -- team.gone keeps no sessionEffect
    codeListField(perCode, "team.gone", "sessionEffect");
  });
});

describe("a client registry that wraps one pulled registry", () => {
  it("keeps the base's literal extensions, so the readers still infer codes", () => {
    const clientErrors = defineErrors({
      name: "errors",
      version: "1.0.0",
      domains: [],
      extends: [apiErrors],
      codes: {},
      context: { productName: p.string() },
    });
    expectTypeOf(clientErrors.extensions).toEqualTypeOf<Api["extensions"]>();
    expectTypeOf(codeFromLegacyNumber(clientErrors, 3000)).toEqualTypeOf<
      "team.denied" | undefined
    >();
    const own = defineErrors({
      name: "errors",
      version: "1.0.0",
      domains: [],
      extends: [apiErrors],
      codes: {},
      extensions: { mine: true },
    } as const);
    expectTypeOf(own.extensions.mine).toEqualTypeOf<true>();
  });
});
