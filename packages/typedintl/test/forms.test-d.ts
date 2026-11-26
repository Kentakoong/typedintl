import { describe, expectTypeOf, it } from "vitest";
import * as z from "zod/v4";
import * as zm from "zod/mini";
import { createIntl } from "../src/core/index.js";
import {
  createFormErrorFormatter,
  createZodMiniErrorMap,
  createZodV4ErrorMap,
  formatConformErrors,
  formatError,
  formatFieldError,
  tiError,
  typedResolver,
  type TypedIntlError,
} from "../src/forms/index.js";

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
    expectTypeOf(okZero).toMatchTypeOf<TypedIntlError>();

    const okParams = tiError<typeof en>("validation.too_small", { minimum: 3 });
    expectTypeOf(okParams).toMatchTypeOf<TypedIntlError>();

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

    expectTypeOf(v4Resolver).returns.resolves.toMatchTypeOf<{
      values: { email: string; age: number } | Record<string, never>;
      errors: Record<string, unknown>;
    }>();
    expectTypeOf(miniResolver).returns.resolves.toMatchTypeOf<{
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
