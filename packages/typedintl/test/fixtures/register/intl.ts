// Separate program: augmenting `Register` is global, so it cannot share the main test program.
import { createIntl } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";

// Nested ICU namespaces, shaped like examples/tanstack-start.
const checkout = {
  title: "Checkout",
  summary: {
    items: "{count, plural, one {# item} other {# items}} in your cart",
    total: "Total: {amount, number}",
  },
  payment: {
    card: {
      label: "Card number",
      errors: { expired: "This card expired {days, plural, one {# day} other {# days}} ago." },
    },
  },
} as const;

const en = {
  greeting: "Hello {name}",
  plain: "Plain",
  auth: { title: "Sign in" },
  home: {
    title: "Welcome back, {name}",
    terms: "Accept the <link>terms</link>.",
  },
  checkout,
  errors: { unknown: "Something went wrong" },
  validation: { too_small: "At least {minimum, number}" },
} as const;

// One instance per render tree, with the non-default locale's messages passed in as plain data.
function createAppIntl(locale: "en" | "fr", messages: Record<string, Record<string, unknown>>) {
  const instance = createIntl({
    defaultLocale: "en",
    locales: { en, fr: locale === "fr" ? messages : undefined },
    syntax: icuSyntax,
  });
  void instance.setLocale(locale);
  return instance;
}

export const intl = createAppIntl("en", {});

declare module "@typedintl/core" {
  interface Register {
    intl: typeof intl;
  }
}
