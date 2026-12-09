import type {
  LeafPaths,
  RegisteredCatalog,
  RegisteredLocale,
  RegisteredSyntax,
} from "@typedintl/core";
import { createErrorResolver, structuredCodeAdapter } from "@typedintl/core/errors";
import { tiError } from "@typedintl/core/forms";
import type { GetTranslationsFn } from "@typedintl/core/providers/next";
import { T, useLocale, useOnLocaleChange, useTranslations } from "@typedintl/core/providers/react";
/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
// Type-only fixture (never executed): checked by `tsc -p` from register.test.ts.
import type { ReactNode } from "react";
import { expectTypeOf } from "vitest";
import { intl } from "./intl.js";

expectTypeOf<RegisteredLocale>().toEqualTypeOf<"en" | "fr">();
expectTypeOf<RegisteredSyntax>().toEqualTypeOf<"icu">();
expectTypeOf<RegisteredCatalog["auth"]["title"]>().toEqualTypeOf<"Sign in">();

export function Registered(): ReactNode {
  const t = useTranslations();
  void t("greeting", { name: "Ada" });
  void t("plain");
  // @ts-expect-error typo key is rejected once Register is augmented
  void t("greting", { name: "Ada" });
  // @ts-expect-error missing required param
  void t("greeting");

  const tAuth = useTranslations("auth");
  void tAuth("title");
  // @ts-expect-error root keys are not in the auth scope
  void tAuth("plain");

  // The namespace literal is inferred, so the scope is that namespace (not every scope's union).
  const tCheckout = useTranslations("checkout");
  expectTypeOf<Parameters<typeof tCheckout>[0]>().toEqualTypeOf<
    | "title"
    | "summary.items"
    | "summary.total"
    | "payment.card.label"
    | "payment.card.errors.expired"
  >();
  void tCheckout("summary.items", { count: 2 });
  void tCheckout("payment.card.errors.expired", { days: 3 });
  // @ts-expect-error ICU plural param is required
  void tCheckout("summary.items");
  // @ts-expect-error ICU plural param is a number
  void tCheckout("summary.items", { count: "2" });
  // @ts-expect-error keys of other namespaces are not in scope
  void tCheckout("terms");

  const tCard = useTranslations("checkout.payment.card", Promise.resolve());
  void tCard("errors.expired", { days: 1 });
  // @ts-expect-error missing ICU param in a nested scope
  void tCard("errors.expired");

  const tHome = useTranslations("home");
  void tHome("title", { name: "Ada" });
  // @ts-expect-error missing ICU param
  void tHome("title");
  void tHome("terms", { link: (children) => children });
  // @ts-expect-error the tag renderer is required
  void tHome("terms");

  const [locale, setLocale] = useLocale();
  expectTypeOf(locale).toEqualTypeOf<"en" | "fr">();
  void setLocale("fr");
  // @ts-expect-error unknown locale
  void setLocale("de");

  useOnLocaleChange((next) => {
    expectTypeOf(next).toEqualTypeOf<"en" | "fr">();
  });

  return (
    <>
      <T id="plain" />
      <T id="greeting" params={{ name: "Ada" }} />
      {/* @ts-expect-error typo id */}
      <T id="plian" />
    </>
  );
}

export async function server(getTranslations: GetTranslationsFn): Promise<string> {
  const t = await getTranslations("auth");
  // @ts-expect-error typo key under the registered catalog
  void t("titel");
  const tCheckout = await getTranslations("checkout");
  void tCheckout("summary.items", { count: 2 });
  // @ts-expect-error ICU plural param is required
  void tCheckout("summary.items");
  return String(t("title"));
}

export const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });

// tiError defaults to the registered catalog, so catalog keys resolve through the typed overload.
export const formError = tiError("validation.too_small", { minimum: 3 });
expectTypeOf(formError.code).toEqualTypeOf<LeafPaths<RegisteredCatalog>>();
