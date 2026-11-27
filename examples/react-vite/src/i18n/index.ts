import { createIntl } from "typedintl";
import { createReactIntl } from "typedintl/providers/react";
import { createICURuntimeSyntax } from "typedintl/syntax/icu/runtime";
import { en } from "./catalogs";
import { compiled } from "./icu.compiled";
import { baseNamespaces, isNamespace, loaders } from "./loaders";

/**
 * `typedintl/syntax/icu/runtime` formats ICU messages that `typedintl compile` already parsed,
 * so the ICU parser never reaches the bundle.
 */
export const intl = createIntl({
  defaultLocale: "en",
  locales: { en, de: undefined },
  syntax: createICURuntimeSyntax({ compiled }),
  // Called with `(locale)` to activate a locale and with `(locale, namespace)` for
  // `intl.loadNamespace(namespace)`. The default locale is inline and never loaded.
  load: async (locale, namespace) => {
    if (locale === "en") return {};
    const localeLoaders = loaders[locale];
    if (namespace === undefined) {
      const modules = await Promise.all(baseNamespaces.map((name) => localeLoaders[name]()));
      return modules.reduce<Record<string, Record<string, unknown>>>(
        (all, module) => ({ ...all, ...module }),
        {},
      );
    }
    return isNamespace(namespace) ? ((await localeLoaders[namespace]())[namespace] ?? {}) : {};
  },
  onMissing: (event) => {
    if (import.meta.env.DEV) console.warn("[i18n] missing", event);
  },
});

export { locales, type Locale } from "./catalogs";

// Register the instance once: the unbound exports of `typedintl/providers/react` then know the
// catalog, locales and syntax too.
declare module "typedintl" {
  interface Register {
    intl: typeof intl;
  }
}

export const { IntlProvider, useTranslations, useLocale, useOnLocaleChange, T } =
  createReactIntl(intl);
