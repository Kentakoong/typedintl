import { describe, expectTypeOf, it } from "vitest";
import {
  defineErrors,
  errorFacts,
  isKnownCode,
  p,
  type DefinedRegistry,
  type ErrorFacts,
  type RegistryLike,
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

describe("vendor fields", () => {
  const vendored = defineErrors({
    name: "acme-api",
    version: "1.0.0",
    domains: ["cart"],
    codes: {
      "cart.limit": { status: 409, "x-acme": { legacyCode: 3002 } },
      "cart.gone": { status: 410, "x-acme": { legacyCodes: [4020, 4021] }, "x-team": "cart" },
      "cart.busy": { status: 503 },
    },
  } as const);

  it("are exact for a code, and undefined for one only other codes have", () => {
    const limit = errorFacts(vendored, "cart.limit");
    expectTypeOf(limit?.extensions["x-acme"].legacyCode).toEqualTypeOf<3002 | undefined>();
    expectTypeOf(limit?.extensions["x-team"]).toEqualTypeOf<undefined>();
    // @ts-expect-error -- cart.limit has no legacyCodes
    void limit?.extensions["x-acme"].legacyCodes;
    expectTypeOf(
      errorFacts(vendored, "cart.busy")?.extensions["x-acme"],
    ).toEqualTypeOf<undefined>();
  });

  it("are readable for a known code of any value", () => {
    const code: string = "cart.limit";
    if (!isKnownCode(vendored, code)) return;
    expectTypeOf(errorFacts(vendored, code)?.extensions["x-team"]).toEqualTypeOf<
      "cart" | undefined
    >();
  });

  it("are what any code may hold for a string", () => {
    const code: string = "cart.limit";
    const acme = errorFacts(vendored, code)?.extensions["x-acme"];
    expectTypeOf(acme?.legacyCode).toEqualTypeOf<3002 | undefined>();
    expectTypeOf(acme?.legacyCodes).toEqualTypeOf<readonly (4020 | 4021)[] | undefined>();
    expectTypeOf(errorFacts(vendored, code)?.extensions["other"]).toEqualTypeOf<unknown>();
  });

  it("find the code of a legacy number, one or a list, in one line", () => {
    const legacy: number = 3002;
    const one = Object.keys(vendored.codes).find(
      (code) => errorFacts(vendored, code)?.extensions["x-acme"]?.legacyCode === legacy,
    );
    const listed = Object.keys(vendored.codes).find(
      (code) =>
        errorFacts(vendored, code)?.extensions["x-acme"]?.legacyCodes?.some(
          (number) => number === legacy,
        ) === true,
    );
    expectTypeOf(one).toEqualTypeOf<string | undefined>();
    expectTypeOf(listed).toEqualTypeOf<string | undefined>();
  });

  it("are unknown for a registry read from JSON", () => {
    const json: RegistryLike = vendored;
    expectTypeOf(errorFacts(json, "cart.limit")?.extensions["x-acme"]).toEqualTypeOf<unknown>();
  });
});

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
type Id = `${Digit}${Digit}${Digit}`;
declare const large: DefinedRegistry<{
  readonly name: "acme-api";
  readonly version: "1.0.0";
  readonly domains: readonly ["cart"];
  readonly codes: {
    readonly [TId in Id as `cart.c${TId}`]: {
      readonly status: 409;
      readonly "x-acme": { readonly legacyCode: TId; readonly aliases: readonly [TId] };
    };
  };
}>;

// Inferred return types on purpose: TypeScript reduces the returned union there, which fails with
// TS2590 ("union type that is too complex") when each of the 1,000 codes has a type of its own.
const known = (code: string) => {
  if (!isKnownCode(large, code)) return undefined;
  const facts = errorFacts(large, code);
  return facts?.extensions;
};
const knownField = (code: string) => {
  if (!isKnownCode(large, code)) return undefined;
  const facts = errorFacts(large, code);
  return facts?.extensions["x-acme"];
};
const anyField = (code: string) => {
  const facts = errorFacts(large, code);
  return facts?.extensions["x-acme"];
};

describe("a union of codes narrowed by facts.code", () => {
  const listed = defineErrors({
    name: "acme-api",
    version: "1.0.0",
    domains: ["team"],
    codes: {
      "team.denied": { status: 403, "x-code-list": { sessionEffect: "refused" } },
      "team.gone": { status: 410, "x-code-list": { sessionEffect: "ended" } },
    },
  } as const);

  it("has exact extensions when the facts are read again with the narrowed code", () => {
    const code: string = "team.denied";
    const facts = isKnownCode(listed, code) ? errorFacts(listed, code) : undefined;
    if (facts?.code !== "team.denied") return;
    expectTypeOf(facts.extensions.sessionEffect).toEqualTypeOf<"refused" | "ended" | undefined>();
    expectTypeOf(errorFacts(listed, facts.code)?.extensions.sessionEffect).toEqualTypeOf<
      "refused" | undefined
    >();
  });
});

describe("vendor fields on each of 1,000 codes", () => {
  it("make one type for a known code and for a string", () => {
    type Field = { readonly legacyCode: Id; readonly aliases: readonly Id[] } | undefined;
    expectTypeOf<NonNullable<ReturnType<typeof known>>["x-acme"]>().toEqualTypeOf<Field>();
    expectTypeOf<ReturnType<typeof knownField>>().toEqualTypeOf<Field>();
    expectTypeOf<ReturnType<typeof anyField>>().toEqualTypeOf<Field>();
  });

  it("stay exact for a literal code", () => {
    expectTypeOf(errorFacts(large, "cart.c042")?.extensions["x-acme"]).toEqualTypeOf<
      { readonly legacyCode: "042"; readonly aliases: readonly ["042"] } | undefined
    >();
  });
});
