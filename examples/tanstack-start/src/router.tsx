import { createRouter } from "@tanstack/react-router";
import { setupNamespaceHydration } from "@typedintl/core/providers/tanstack-start";
import { createNamespaceSet, type NamespaceSet } from "@typedintl/core/namespace";
import { i18n, type Locale } from "./i18n";
import { routeTree } from "./routeTree.gen";

// Start calls this once per server request and once in the browser, so nothing created here
// is shared between visitors.
export function getRouter() {
  // The namespaces this request's components render (and its loaders preload), recorded as
  // they run: nothing lists them ahead.
  const namespaces = createNamespaceSet(i18n);
  const router = createRouter({ routeTree, context: { namespaces }, scrollRestoration: true });
  // Sends them with the page (what the render adds streams in once it ends), and loads them in
  // the browser as it hydrates, so it renders what the server did.
  setupNamespaceHydration(router, { i18n, namespaces });
  return router;
}

/** What every route's `context` holds. */
export interface RouterContext {
  readonly namespaces: NamespaceSet<Locale>;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
