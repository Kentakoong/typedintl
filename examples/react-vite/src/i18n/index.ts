import { bindErrors } from "@typedintl/core/errors";
import { namespaces } from "@typedintl/core/namespace";
import { createReactI18n, type LocaleOf } from "@typedintl/core/providers/react";
// defineI18n from the ICU entry defaults to icuSyntax and leaves the simple syntax out of the bundle;
// the Vite plugin swaps in the parser-free build and precompiles each catalog.
import { defineI18n } from "@typedintl/core/syntax/icu";
import errors from "#locales/errors";
import errorWords from "#locales/errorWords";
import config from "../../typedintl.config";
import { appErrors } from "./app-errors";

// No catalog here: each namespace is its catalog module. A component imports it by a
// name with no language (`import home from "#locales/home"`) and `useTranslations(home)` is typed from it; the
// `typedintl()` Vite plugin turns that import into a handle that loads the active locale's words.
// createReactI18n adds the bound hooks, as defineI18n from "@typedintl/core/providers/react" does.
export const i18n = createReactI18n(
  defineI18n({
    config,
    // Each namespace is the catalog module a component imports; its words load per locale.
    load: namespaces(),
    // Error messages are read from `errors`, then `errorWords`: a code missing from both, or a
    // wrong message in either, is a compile error here.
    errors: bindErrors(appErrors, {
      namespace: [errors, errorWords],
      // The registry's context params: any error message may use {appName}.
      context: { appName: "Typed Shop" },
      // Tag a problem shown with the generic server message: the form offers to retry.
      actionHint: ({ messageKey }) =>
        messageKey === "generic.server" ? { hint: "retry" } : undefined,
    }),
  }),
);
export const { IntlProvider, useTranslations, useLocale, useErrorClient, T } = i18n;
export type Locale = LocaleOf<typeof i18n>;
