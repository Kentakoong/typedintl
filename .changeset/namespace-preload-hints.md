---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Preload hints for a page's namespace chunks. With `splitNamespaces`, a browser used to request each namespace chunk only after the entry script ran and asked for it. The server can now name them in the page's `<head>`, so they download with the page. In a simulation with a large app at 10 Mbit/s, giving the browser the chunk URLs up front moved the arrival of the last namespace chunk from 1,879 ms to 732 ms.

```ts
// vite.config.ts
import { typedintl } from "@typedintl/cli/vite";
export default defineConfig({ plugins: [typedintl(), tanstackStart(), react()] });

// TanStack Start: src/routes/__root.tsx
import { namespacePreloadLinks } from "@typedintl/core/split/chunks";

export const Route = createRootRouteWithContext<RouterContext>()({
  // `head` runs after the route loaders, so the set holds what they preloaded.
  head: ({ match }) => ({ links: namespacePreloadLinks(match.context.namespaces) }),
});
```

- `namespacePreloadLinks(namespaces)` from the new `@typedintl/core/split/chunks` returns one `{ rel: "modulepreload", href }` per chunk of the namespaces a request preloaded (a `createNamespaceSet` set, or its `dehydrate()` output), with every chunk those import. It covers exactly the locales and namespaces the page hydrates with, fallback namespaces included.
- The `typedintl()` Vite plugin (`@typedintl/cli/vite`) records, in the client build, which chunks hold each catalog module, and writes the record to `.vite/typedintl-namespace-chunks.json` in the client output. A server build resolves `@typedintl/core/split/chunks` to it. An app build of both environments (TanStack Start) needs no option; a server built by a separate command passes `typedintl({ clientOutDir: "dist/client" })`.
- In the browser bundle, in development and without the plugin, `@typedintl/core/split/chunks` is a stub that returns no links: an isomorphic `head` ships neither the chunk map nor the helper.
- `namespacePreloadLinks(chunks, namespaces)` from `@typedintl/core/split` is the same helper with a chunk map you pass, for example to change its `base` for a CDN.

Namespaces are named as the `catalogs` of `typedintl.config` name them, so keep it in step with the pattern `splitNamespaces` reads; outside production the helper warns once when none of a locale's names match. Chunks the entry loads anyway are left out. A namespace that only loads during render is not hinted: preload it with its route. A relative `base` or `experimental.renderBuiltUrl` gives no hints, with a build warning, because the chunk URLs are not known at build time.

Adding the plugin to an app that did not use it also turns on ICU precompilation (`precompile: false` keeps the parser).
