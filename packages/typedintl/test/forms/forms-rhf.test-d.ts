import { useForm, type Resolver } from "react-hook-form";
import { describe, expectTypeOf, it } from "vitest";
import * as z from "zod/v4";
import { createIntl } from "../../src/core/index.js";
import { applyApiErrorsRHF, formatFieldError, typedResolver } from "../../src/forms/index.js";

const intl = createIntl({ defaultLocale: "en", locales: { en: { errors: { taken: "Taken" } } } });
const schema = z.object({ email: z.string(), age: z.number() });
type Values = z.infer<typeof schema>;

// Type-level only: the hooks are never called, so no React renderer is needed.
declare const runHook: <T>(hook: () => T) => T;

describe("typedintl/forms against the real react-hook-form types", () => {
  it("typedResolver is a Resolver and keeps handleSubmit values typed", () => {
    expectTypeOf(typedResolver(schema)).toExtend<Resolver<Values>>();
    const form = runHook(() => useForm({ resolver: typedResolver(schema) }));
    form.handleSubmit((values) => {
      expectTypeOf(values).toEqualTypeOf<Values>();
    });
  });

  it("applyApiErrorsRHF accepts form.setError and formatFieldError accepts root errors", () => {
    const form = runHook(() => useForm<Values>({ resolver: typedResolver(schema) }));
    applyApiErrorsRHF(form.setError, { fields: [{ path: "email", code: "taken" }] }, { t: intl.t });
    expectTypeOf(
      formatFieldError(form.formState.errors.root?.["serverError"], intl.t),
    ).toEqualTypeOf<string>();
    expectTypeOf(formatFieldError(form.formState.errors.email, intl.t)).toEqualTypeOf<string>();
  });
});
