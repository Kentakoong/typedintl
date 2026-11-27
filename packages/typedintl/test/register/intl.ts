// Separate program: augmenting `Register` is global, so it cannot share the main test program.
import { createIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = {
  greeting: "Hello {name}",
  plain: "Plain",
  auth: { title: "Sign in" },
  errors: { unknown: "Something went wrong" },
  validation: { too_small: "At least {minimum, number}" },
} as const;

export const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr: en },
  syntax: icuSyntax,
});

declare module "typedintl" {
  interface Register {
    intl: typeof intl;
  }
}
