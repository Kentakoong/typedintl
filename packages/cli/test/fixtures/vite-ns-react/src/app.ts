import {
  IntlProvider,
  type NamespaceRecorder,
  useTranslations,
} from "@typedintl/core/providers/react";
import { createElement, lazy, type ReactNode, Suspense } from "react";
import shell from "#locales/shell";
import type { I18n, Locale } from "./i18n";

/** Each page is a chunk of its own (`React.lazy`): its words load with it. */
const pages = {
  cart: lazy(() => import("./pages/cart")),
  account: lazy(() => import("./pages/account")),
};

export type Page = keyof typeof pages;

export interface AppProps {
  readonly i18n: I18n;
  readonly locale: Locale;
  readonly page: Page;
  /** The server render's namespace set: records each namespace the render used. */
  readonly namespaceSet?: NamespaceRecorder | undefined;
  /** Called once the page committed (hydrated, in the browser). */
  readonly onReady?: (() => void) | undefined;
}

function Header(): ReactNode {
  const t = useTranslations(shell);
  return createElement("h1", null, t("hello", { name: "Ada" }));
}

/** The shell's words, then the page's, behind a Suspense boundary. */
export function App({ i18n, locale, page, namespaceSet, onReady }: AppProps): ReactNode {
  return createElement(
    IntlProvider,
    { intl: i18n.intl, locale, namespaceSet },
    createElement(Header),
    createElement(Suspense, { fallback: null }, createElement(pages[page], { onReady })),
  );
}
