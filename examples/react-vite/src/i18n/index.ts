import { apiErrors } from "@typedintl-examples/api-contract";
import { bindErrors } from "@typedintl/core/errors";
import { namespaces } from "@typedintl/core/namespace";
import { createReactI18n, type LocaleOf } from "@typedintl/core/providers/react";
// defineI18n from the ICU entry defaults to icuSyntax and leaves the simple syntax out of the bundle;
// the Vite plugin swaps in the parser-free build and precompiles each catalog.
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../../typedintl.config";
import errors from "./locales/en/errors";

// No catalog here: each namespace is its catalog module. A component imports the English module
// (`import home from "../i18n/locales/en/home"`) and `useTranslations(home)` is typed from it; the
// `typedintl()` Vite plugin turns that import into a handle that loads the active locale's words.
// createReactI18n adds the bound hooks, as defineI18n from "@typedintl/core/providers/react" does.
export const i18n = createReactI18n(
  defineI18n({
    config,
    // Each namespace is the catalog module a component imports; its words load per locale.
    load: namespaces(),
    // A missing or wrong error message in the `errors` namespace is a compile error here.
    errors: bindErrors(apiErrors, { namespace: errors }),
  }),
);
export const { IntlProvider, useTranslations, useLocale, useErrorClient, T } = i18n;
export type Locale = LocaleOf<typeof i18n>;
