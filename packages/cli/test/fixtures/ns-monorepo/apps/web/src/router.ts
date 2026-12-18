import { createNamespaceSet, type NamespaceSet } from "@typedintl/core/split";
import { i18n, type Locale } from "./i18n";

export interface RouterContext {
  readonly locale: Locale;
  readonly namespaces: NamespaceSet<typeof i18n>;
}

export function createContext(locale: Locale): RouterContext {
  return { locale, namespaces: createNamespaceSet(i18n) };
}
