import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

// Start calls this once per server request and once in the browser, so nothing created here
// is shared between visitors.
export function getRouter() {
  return createRouter({ routeTree, scrollRestoration: true });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
