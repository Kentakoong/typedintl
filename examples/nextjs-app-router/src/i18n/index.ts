import { defineI18n, type LocaleOf } from "@typedintl/core";
import { createNextIntl } from "@typedintl/core/providers/next";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import NextLink from "next/link";
import config from "../../typedintl.config";
import * as en from "./locales/en";

// Locales, catalogs and syntax, shared with the CLI through `typedintl.config.ts`. German is
// loaded on demand: the client bundle carries only English, and the layout hands Client
// Components the German messages they need (`getMessages`).
export const i18n = defineI18n({
  config,
  messages: en,
  load: { de: () => import("./locales/de") },
  syntax: icuSyntax,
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
