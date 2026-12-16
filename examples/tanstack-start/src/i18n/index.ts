import { lazyMessages } from "@typedintl/core";
import { defineI18n, type LocaleOf } from "@typedintl/core/providers/react";
import { splitNamespaces } from "@typedintl/core/split";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import config from "../../typedintl.config";
import type * as en from "./locales/en";

// One instance for the server and the browser. `<IntlProvider locale>` renders a request in its
// own locale without touching the shared instance, so concurrent requests never mix languages.
export const i18n = defineI18n({
  config,
  // Types `t()` from the English catalog without bundling it: English loads like every locale.
  messages: lazyMessages<typeof en>(),
  syntax: icuSyntax,
  // Split by namespace: each `locales/<locale>/<namespace>.ts` is its own chunk, and a page loads
  // only the namespaces its routes preload (`context.namespaces.preload(locale, [...])`).
  load: splitNamespaces(import.meta.glob(["./locales/*/*.ts", "!./locales/*/index.ts"])),
});
export const { IntlProvider, useTranslations, useLocale } = i18n;
export type Locale = LocaleOf<typeof i18n>;
