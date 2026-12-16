import { createRouter } from "@tanstack/react-router";
import { createNamespaceSet, hydrateNamespaces, type NamespaceSet } from "@typedintl/core/split";
import { i18n } from "./i18n";
import { routeTree } from "./routeTree.gen";

// Start calls this once per server request and once in the browser, so nothing created here
// is shared between visitors.
export function getRouter() {
  // The namespaces this request's routes preload: sent with the page (`dehydrate`), so the
  // browser loads the same ones before it hydrates (`hydrate`) and renders what the server did.
  const namespaces = createNamespaceSet(i18n);
  return createRouter({
    routeTree,
    context: { namespaces },
    scrollRestoration: true,
    dehydrate: () => ({ namespaces: namespaces.dehydrate() }),
    hydrate: (state) => hydrateNamespaces(i18n, state.namespaces),
  });
}

/** What every route's `context` holds. */
export interface RouterContext {
  readonly namespaces: NamespaceSet<typeof i18n>;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
