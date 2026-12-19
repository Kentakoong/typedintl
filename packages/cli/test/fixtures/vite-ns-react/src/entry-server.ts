import { createNamespaceSet, type DehydratedNamespaces } from "@typedintl/core/namespace";
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { App, type Page } from "./app";
import { createI18n, type Locale } from "./i18n";

export { namespaces, words } from "./words";
export { createI18n } from "./i18n";
// The server's view of the client build: the preload hints of a page's words chunks.
export { namespacePreloadLinks } from "@typedintl/core/namespace/chunks";

/** A server render: the page's HTML, and the namespaces it used for the browser to load first. */
export interface RenderedPage {
  readonly html: string;
  readonly state: DehydratedNamespaces;
}

/** Renders a page as a server does for one request: its own instance and namespace set. */
export async function renderPage(locale: Locale, page: Page): Promise<RenderedPage> {
  const i18n = createI18n();
  const namespaceSet = createNamespaceSet(i18n);
  const { prelude } = await prerender(createElement(App, { i18n, locale, page, namespaceSet }));
  const html = await new Response(prelude).text();
  return { html, state: namespaceSet.dehydrate() };
}
