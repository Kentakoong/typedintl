/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
// Type-only fixture (never executed): checked by `tsc -p` from register.test.ts.
import type { ReactNode } from "react";
import type { LeafPaths, RegisteredCatalog, RegisteredLocale, RegisteredSyntax } from "typedintl";
import { createErrorResolver, structuredCodeAdapter } from "typedintl/errors";
import { tiError } from "typedintl/forms";
import type { GetTranslationsFn } from "typedintl/providers/next";
import { T, useLocale, useOnLocaleChange, useTranslations } from "typedintl/providers/react";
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
  return String(t("title"));
}

export const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });

// tiError defaults to the registered catalog, so catalog keys resolve through the typed overload.
export const formError = tiError("validation.too_small", { minimum: 3 });
expectTypeOf(formError.code).toEqualTypeOf<LeafPaths<RegisteredCatalog>>();
