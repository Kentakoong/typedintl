import NextLink from "next/link";
import { createNextIntl } from "typedintl/providers/next";
import { icuSyntax } from "typedintl/syntax/icu";
import { de, en } from "./catalogs";

/**
 * The single place that creates the instance. The same module is imported by Server Components
 * (it resolves to the server build through the `react-server` export condition) and by Client
 * Components (client build), and both return the same shape.
 */
export const {
  routes,
  getTranslations,
  getLocale,
  setRequestLocale,
  IntlProvider,
  useTranslations,
  useLocale,
  Link,
  usePathname: useLocalizedPathname,
  getPathname,
} = createNextIntl({
  defaultLocale: "en",
  locales: { en, de },
  syntax: icuSyntax,
  // "always": every URL names its locale (`/en/checkout`, `/de/kasse`). There is no unprefixed
  // default-locale URL for a cookie to fight with, and every page has one canonical URL.
  prefixMode: "always",
  // Typed routes: only these keys are accepted by `Link`, `getPathname` and `getSeoMetadata`.
  pathnames: {
    "/": "/",
    "/checkout": { en: "/checkout", de: "/kasse" },
    "/products/[id]": { en: "/products/[id]", de: "/produkte/[id]" },
  },
  navigation: { Link: NextLink },
});

export type Locale = (typeof routes.locales)[number];

export const SITE_ORIGIN = process.env["NEXT_PUBLIC_SITE_ORIGIN"] ?? "http://localhost:3000";
