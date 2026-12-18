import { namespaces } from "@typedintl/core/namespace";
import { defineI18n, type LocaleOf } from "@typedintl/core/providers/react";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import config from "../../typedintl.config";

// One instance for the server and the browser. `<IntlProvider locale>` renders a request in its
// own locale without touching the shared instance, so concurrent requests never mix languages.
// No catalog here: a namespace is its catalog module. A component imports it by a
// name with no language (`import checkout from "#locales/checkout"`) and `useTranslations(checkout)` is typed
// from it; the `typedintl()` Vite plugin turns that import into a handle that loads the words of
// the page's locale, in one chunk per locale for the modules a route uses.
export const i18n = defineI18n({ config, syntax: icuSyntax, load: namespaces() });
export const { IntlProvider, useTranslations, useLocale } = i18n;
export type Locale = LocaleOf<typeof i18n>;
