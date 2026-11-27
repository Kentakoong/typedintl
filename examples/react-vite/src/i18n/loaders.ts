import type { Locale } from "./catalogs";

type Loader = () => Promise<Record<string, Record<string, unknown>>>;

/** Namespaces every page needs: fetched together when a locale is activated. */
export const baseNamespaces = [
  "common",
  "home",
  "signup",
  "fields",
  "validation",
  "errors",
] as const;
/** Feature namespaces: fetched on first use, with Suspense (`useTranslations(ns, promise)`). */
export const lazyNamespaces = ["checkout"] as const;

export type Namespace = (typeof baseNamespaces)[number] | (typeof lazyNamespaces)[number];

/**
 * One dynamic import per locale and namespace: the bundler emits one small chunk for each.
 * `Record<Namespace, Loader>` makes forgetting a namespace for a locale a compile error.
 */
export const loaders: Record<Exclude<Locale, "en">, Record<Namespace, Loader>> = {
  de: {
    common: () => import("./locales/de/common"),
    home: () => import("./locales/de/home"),
    signup: () => import("./locales/de/signup"),
    fields: () => import("./locales/de/fields"),
    validation: () => import("./locales/de/validation"),
    errors: () => import("./locales/de/errors"),
    checkout: () => import("./locales/de/checkout"),
  },
};

export function isNamespace(value: string): value is Namespace {
  return [...baseNamespaces, ...lazyNamespaces].some((name) => name === value);
}
