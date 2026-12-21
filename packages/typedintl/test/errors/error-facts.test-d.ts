import { describe, expectTypeOf, it } from "vitest";
import {
  defineErrors,
  errorFacts,
  isKnownCode,
  p,
  type ErrorFacts,
} from "../../src/errors/registry-entry.js";

const apiErrors = defineErrors({
  name: "facts-api",
  version: "1.0.0",
  domains: ["team"],
  enums: { plan: ["free", "pro"] },
  codes: {
    "team.denied": { status: 403, surface: "screen" },
    "team.busy": { status: 503, retryable: true, params: { plan: p.enum("plan") } },
    "team.draft": { origin: "client" },
  },
  extensions: {
    "x-code-list": {
      schemaVersion: 3,
      legacyNumericCodes: { "team.denied": [3000] },
      fields: { "team.denied": { sessionEffect: "refused" } },
    },
  },
} as const);
type Api = typeof apiErrors;

describe("errorFacts types", () => {
  it("are exact for a code of the registry", () => {
    const denied = errorFacts(apiErrors, "team.denied");
    expectTypeOf(denied).toEqualTypeOf<ErrorFacts<Api, "team.denied"> | undefined>();
    expectTypeOf(denied?.status).toEqualTypeOf<403 | undefined>();
    expectTypeOf(denied?.retryable).toEqualTypeOf<false | undefined>();
    expectTypeOf(denied?.extensions.sessionEffect).toEqualTypeOf<"refused" | undefined>();
    expectTypeOf(errorFacts(apiErrors, "team.busy")?.retryable).toEqualTypeOf<true | undefined>();
    expectTypeOf(errorFacts(apiErrors, "team.busy")?.params.plan.type).toEqualTypeOf<
      "enum" | undefined
    >();
    expectTypeOf(errorFacts(apiErrors, "team.draft")?.status).toEqualTypeOf<undefined>();
  });

  it("are general for a string, and for a code the registry lacks", () => {
    const code: string = "team.denied";
    expectTypeOf(errorFacts(apiErrors, code)?.status).toEqualTypeOf<number | undefined>();
    expectTypeOf(errorFacts(apiErrors, code)?.retryable).toEqualTypeOf<boolean | undefined>();
    expectTypeOf(errorFacts(apiErrors, "team.nope")?.status).toEqualTypeOf<number | undefined>();
  });

  it("isKnownCode narrows to the registry's codes", () => {
    const code: string = "team.denied";
    if (isKnownCode(apiErrors, code)) {
      expectTypeOf(code).toEqualTypeOf<
        | "team.denied"
        | "team.busy"
        | "team.draft"
        | "network.offline"
        | "network.timeout"
        | "network.aborted"
        | "response.invalid"
        | "internal.unexpected"
      >();
    }
  });

  it("registry.enums is typed from the literal", () => {
    expectTypeOf(apiErrors.enums.plan).toEqualTypeOf<readonly ["free", "pro"]>();
  });
});
