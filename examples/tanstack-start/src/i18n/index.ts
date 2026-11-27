import { createIntl } from "typedintl";
import { IntlProvider, createReactIntl } from "typedintl/providers/react";
import { icuSyntax } from "typedintl/syntax/icu";
import { defaultLocale, en, type Locale } from "./catalogs";

/**
 * Build an intl instance for ONE render tree.
 *
 * On the server a module-level instance would be shared by concurrent requests, so the
 * instance is created per render from plain data: `en` is inline, and `messages` holds the
 * namespaces of the active locale that the route loaders returned. Because the browser calls
 * this with the same arguments (the loader data is dehydrated into the HTML), both sides
 * render the same text.
 */
export function createAppIntl(locale: Locale, messages: Record<string, Record<string, unknown>>) {
  const intl = createIntl({
    defaultLocale,
    locales: { en, de: locale === "de" ? messages : undefined },
    syntax: icuSyntax,
  });
  // The catalog is inline, so this activates the locale synchronously.
  void intl.setLocale(locale);
  return intl;
}

export type AppIntl = ReturnType<typeof createAppIntl>;

/**
 * Hooks typed against the catalog. `createReactIntl` only reads the *type* of the instance
 * here: the hooks themselves read the per-request instance from the nearest `<IntlProvider>`.
 */
export const { useTranslations, useLocale } = createReactIntl(createAppIntl(defaultLocale, {}));

export { IntlProvider };
