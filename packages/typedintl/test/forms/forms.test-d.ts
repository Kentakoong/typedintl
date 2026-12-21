import { describe, expectTypeOf, it } from "vitest";
import * as zm from "zod/mini";
import * as z from "zod/v4";
import { createIntl } from "../../src/core/index.js";
import {
  createFormErrorFormatter,
  createZodMiniErrorMap,
  createZodV4ErrorMap,
  formatConformErrors,
  formatError,
  formatFieldError,
  formErrors,
  tiError,
  typedResolver,
  type EncodedError,
  type TypedIntlError,
} from "../../src/forms/index.js";

const en = {
  validation: {
    required: "Required",
    too_small: "Min {minimum}",
  },
  auth: {
    taken: "Taken {email}",
  },
} as const;

describe("typedintl/forms type-level guarantees", () => {
  it("type-checks 0-arg and parameterized tiError against catalog", () => {
    const okZero = tiError<typeof en>("validation.required");
    expectTypeOf(okZero).toExtend<TypedIntlError>();

    const okParams = tiError<typeof en>("validation.too_small", { minimum: "3" });
    // @ts-expect-error a placeholder takes a string, not a number
    tiError<typeof en>("validation.too_small", { minimum: 3 });
    expectTypeOf(okParams).toExtend<TypedIntlError>();

    // @ts-expect-error missing required params
    tiError<typeof en>("validation.too_small");

    // @ts-expect-error unexpected params for 0-arg key
    tiError<typeof en>("validation.required", { minimum: 3 });

    // @ts-expect-error non-existent catalog key
    tiError<typeof en>("validation.nonexistent");

    // Untyped custom error codes work without catalog generic
    const custom0 = tiError("custom.zero");
    const custom1 = tiError("custom.param", { count: 2 });
    expectTypeOf(custom0).toEqualTypeOf<TypedIntlError<"custom.zero", undefined>>();
    expectTypeOf(custom1).toEqualTypeOf<TypedIntlError<"custom.param", { count: number }>>();
  });

  it("integrates directly with zod/v4, zod/mini, and intl.t without casts", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });

    const v4Map: z.core.$ZodErrorMap = createZodV4ErrorMap();
    const miniMap: zm.core.$ZodErrorMap = createZodMiniErrorMap({ t: intl.t });
    void v4Map;
    void miniMap;

    const v4Resolver = typedResolver(z.object({ email: z.email(), age: z.number() }));
    const miniResolver = typedResolver(zm.object({ name: zm.string() }));

    expectTypeOf(v4Resolver).returns.resolves.toExtend<{
      values: { email: string; age: number } | Record<string, never>;
      errors: Record<string, unknown>;
    }>();
    expectTypeOf(miniResolver).returns.resolves.toExtend<{
      values: { name: string } | Record<string, never>;
      errors: Record<string, unknown>;
    }>();

    const msg1 = formatError(tiError<typeof en>("validation.required"), intl.t);
    const fmt = createFormErrorFormatter(intl.t);
    const msg2 = formatFieldError({ message: "ok" }, intl.t);
    const arr = formatConformErrors(["a"], intl.t);
    const rec = formatConformErrors({ email: ["a"], name: null }, intl.t);

    expectTypeOf(msg1).toEqualTypeOf<string>();
    expectTypeOf(fmt).toEqualTypeOf<(err: unknown) => string>();
    expectTypeOf(msg2).toEqualTypeOf<string>();
    expectTypeOf(arr).toEqualTypeOf<string[]>();
    expectTypeOf(rec).toEqualTypeOf<{ email: string[]; name: string[] }>();
  });
});

describe("typedintl/forms formErrors types", () => {
  it("types codes and params by the catalog, and returns an encoded error", () => {
    const error = formErrors<typeof en>();
    expectTypeOf(error("validation.required")).toEqualTypeOf<EncodedError>();
    expectTypeOf(error("validation.too_small", { minimum: "3" })).toExtend<string>();
    // @ts-expect-error a placeholder takes a string, not a number
    error("validation.too_small", { minimum: 3 });

    // @ts-expect-error missing required params
    error("validation.too_small");
    // @ts-expect-error unexpected params for 0-arg key
    error("validation.required", { minimum: 3 });
    // @ts-expect-error non-existent catalog key
    error("validation.nonexistent");

    const scoped = formErrors<(typeof en)["auth"]>();
    expectTypeOf(scoped("taken", { email: "a@b.c" })).toEqualTypeOf<EncodedError>();
    // @ts-expect-error a key of another namespace
    scoped("validation.required");

    expectTypeOf(error.raw("validation.too_small", { bytes: 3 })).toEqualTypeOf<EncodedError>();
    // @ts-expect-error raw still checks the code against the catalog
    error.raw("validation.nonexistent", { bytes: 3 });
  });
});

describe("formErrors().rendered types", () => {
  const catalog = { quiz: { max: "At most {duration}." } } as const;
  const error = formErrors<typeof catalog>();

  it("types its values by the shape and its code by the catalog", () => {
    const tooLong = error.rendered("quiz.max", { maximum: "number", unit: "string" });

    expectTypeOf(tooLong.code).toEqualTypeOf<"quiz.max">();
    expectTypeOf(tooLong({ maximum: 60, unit: "min" })).toEqualTypeOf<EncodedError>();
    tooLong.render((params) => {
      expectTypeOf(params).toEqualTypeOf<{ readonly maximum: number; readonly unit: string }>();
      return undefined;
    });
    // @ts-expect-error A value of the wrong kind.
    tooLong({ maximum: "60", unit: "min" });
    // @ts-expect-error A value the shape names, missing.
    tooLong({ maximum: 60 });
    // @ts-expect-error A code the catalog lacks.
    error.rendered("quiz.min", { maximum: "number" });
    // @ts-expect-error A kind that is no typeof name.
    error.rendered("quiz.max", { maximum: "date" });
  });
});
