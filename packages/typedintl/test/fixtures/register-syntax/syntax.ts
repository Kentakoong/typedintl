// Separate program: augmenting `Register` is global, so it cannot share the main test program.
// Only the syntax is registered, as a monorepo of several ICU apps does: no instance, no catalog.
import type { LookupPath, RegisteredCatalog, RegisteredSyntax } from "@typedintl/core";
import { formErrors } from "@typedintl/core/forms";
import { expectTypeOf } from "vitest";

declare module "@typedintl/core" {
  interface Register {
    syntax: "icu";
  }
}

const en = {
  signup: {
    error: {
      form: {
        required: "Enter your name",
        tooLong: "Use at most {max, number} characters",
        seats: "{count, plural, one {# seat} other {# seats}} left",
      },
    },
  },
} as const;

expectTypeOf<RegisteredSyntax>().toEqualTypeOf<"icu">();
// The catalog stays unregistered.
expectTypeOf<RegisteredCatalog>().not.toEqualTypeOf<typeof en>();

// The encoder reads ICU params without a syntax argument.
const error = formErrors<LookupPath<typeof en, "signup">>();
error("error.form.required");
error("error.form.tooLong", { max: 40 });
error("error.form.seats", { count: 2 });
// @ts-expect-error an ICU number param is a number
error("error.form.tooLong", { max: "forty" });
// @ts-expect-error an ICU plural param is required
error("error.form.seats");
// @ts-expect-error codes come from the catalog
error("error.form.missing");
