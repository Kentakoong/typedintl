import { bindErrors } from "@typedintl/core/errors";
import { namespaces } from "@typedintl/core/namespace";
import { defineI18n, type LocaleOf } from "@typedintl/core/providers/react";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import errors from "#locales/errors";
import config from "../../typedintl.config";

// One instance for the server and the browser. `<IntlProvider locale>` renders a request in its
// own locale without touching the shared instance, so concurrent requests never mix languages.
// No catalog here: a namespace is its catalog module. A component imports it by a
// name with no language (`import checkout from "#locales/checkout"`) and `useTranslations(checkout)` is typed
// from it; the `typedintl()` Vite plugin turns that import into a handle that loads the words of
// the page's locale, in one file per locale for the modules a route uses.
//
// The error registry loads on first use (`bindErrors(() => import(...))`); its messages are the
// `errors` namespace, which `useErrorClient()` loads on its own.
export const i18n = defineI18n({
  config,
  syntax: icuSyntax,
  load: namespaces(),
  errors: bindErrors(() => import("./api-errors"), { namespace: errors }),
});
export const { IntlProvider, useTranslations, useLocale, useErrorClient } = i18n;
export type Locale = LocaleOf<typeof i18n>;
