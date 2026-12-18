---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Preload hints for a page's namespace chunks. With `splitNamespaces`, a browser used to request each namespace chunk only after the entry script ran and asked for it. The server can now name them in the page's `<head>`, so they download with the page. In a simulation with a large app at 10 Mbit/s, giving the browser the chunk URLs up front moved the arrival of the last namespace chunk from 1,879 ms to 732 ms.

- `namespacePreloadLinks(chunks, namespaces)` from `@typedintl/core/split` returns one `{ rel: "modulepreload", href }` per chunk of the namespaces a request preloaded (a `createNamespaceSet` set, or its `dehydrate()` output), with every chunk those import. It covers exactly the locales and namespaces the page hydrates with, fallback namespaces included.
- `@typedintl/core/split/chunks` is the chunk map it reads. The `typedintl()` Vite plugin (`@typedintl/cli/vite`) records it in the client build and hands it to the server build that follows (TanStack Start, or any app build of both environments). Without the plugin, in development and in the browser it is empty, and no hint is rendered.

```ts
// TanStack Start: src/routes/__root.tsx
import { namespacePreloadLinks } from "@typedintl/core/split";
import namespaceChunks from "@typedintl/core/split/chunks";

export const Route = createRootRouteWithContext<RouterContext>()({
  // `head` runs after the route loaders, so the set holds what they preloaded.
  head: ({ match }) => ({
    links: namespacePreloadLinks(namespaceChunks, match.context.namespaces),
  }),
});
```

Namespaces are named as the `catalogs` pattern of `typedintl.config` names them, so keep it in step with the pattern `splitNamespaces` reads. Chunks the entry loads anyway are left out. A namespace that only loads during render is not hinted: preload it with its route.
