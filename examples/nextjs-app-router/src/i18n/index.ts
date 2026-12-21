import { defineI18n, type LocaleOf } from "@typedintl/core";
import { bindErrors } from "@typedintl/core/errors";
import { namespaces } from "@typedintl/core/namespace";
import { createNextIntl } from "@typedintl/core/providers/next";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import NextLink from "next/link";
import errors from "#locales/errors";
import config from "../../typedintl.config";

// Locales and syntax, shared with the CLI through `typedintl.config.ts`. No `messages`: each
// namespace is its catalog module. A component imports it by a name with no language
// (`import checkout from "#locales/checkout"`, the `imports` entry of package.json) and `withTypedintl` turns the import into
// the namespace, which loads the words of the locale being rendered, German included, on demand.
//
// The error registry loads on first use: `bindErrors(() => import(...))` keeps it out of the first
// load, and its messages are the `errors` namespace (checked from the registry's type alone).
export const i18n = defineI18n({
  config,
  syntax: icuSyntax,
  load: namespaces(),
  errors: bindErrors(() => import("./api-errors"), { namespace: errors }),
});

/**
 * The single place that creates the Next.js integration. The same module is imported by Server
 * Components (it resolves to the server build through the `react-server` export condition) and by
 * Client Components (client build), and both return the same shape.
 */
export const {
  routes,
  getTranslations,
  getLocale,
  getMessages,
  setRequestLocale,
  IntlProvider,
  useTranslations,
  useErrorClient,
  useLocale,
  Link,
  usePathname: useLocalizedPathname,
  getPathname,
} = createNextIntl(i18n, {
  // "always": every URL names its locale (`/en/checkout`, `/de/kasse`). There is no unprefixed
  // default-locale URL for a cookie to fight with, and every page has one canonical URL.
  prefixMode: "always",
  // Typed routes: `routes.withLocale()` accepts only these keys, with their params. `Link`,
  // `getPathname` and `getSeoMetadata` take any path (concrete URLs, `usePathname()`), unchecked.
  pathnames: {
    "/": "/",
    "/checkout": { en: "/checkout", de: "/kasse" },
    "/products/[id]": { en: "/products/[id]", de: "/produkte/[id]" },
  },
  navigation: { Link: NextLink },
});

export type Locale = LocaleOf<typeof i18n>;

export const SITE_ORIGIN = process.env["NEXT_PUBLIC_SITE_ORIGIN"] ?? "http://localhost:3000";
