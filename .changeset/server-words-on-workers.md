---
"@typedintl/cli": minor
"@typedintl/core": minor
---

Server words with no code in the app.

- `serverWords` takes `"auto"`, the new default. A build for Cloudflare Workers (an environment that resolves the `workerd` condition, as `@cloudflare/vite-plugin` sets it) holds no words when its Wrangler config names a static assets binding, or when there is no Wrangler config (then `ASSETS`). The Worker reads each words file from that binding once per isolate, when a request first needs it. It looks under the path of Vite's `base`, and at the root when the file isn't there (where the Cloudflare plugin stores the client build). Nothing to write in the Worker's entry.
- The Worker imports `cloudflare:workers` only when it reads a file and the app set no reader, so a built Worker still loads in Node with a `readWordsWith(...)` of the app's own. That reader always wins.
- The build fails when the config `@cloudflare/vite-plugin` resolved (`wrangler.json`) names another assets binding, or none. Every other server build (Node) keeps its words as code, as before. So does a Worker whose config names no binding, or whose `base` is a full URL, with a warning.
- On Vite 7 and later, when a server environment reads the client's words files, the client is built just before it, once, even under a builder that builds the Worker first (`@cloudflare/vite-plugin`'s). Other plugins' `buildApp` steps, such as Nitro's, which empties its output folder, run first. Vite 6 has no `buildApp` hook: build the client first there.
- A server build that read the client build fails when a file it reads or hints, in any locale, is missing from the client's output folder (or from below its base path there). The message names each file, its locale and namespaces, and the cause.
- With a relative `base`, or an `experimental.renderBuiltUrl` that decides URLs at run time, the server keeps its preload hints: `namespacePreloadLinks(set, { code, locale })` hints each file under the URL of the page's own code chunks. A file that `renderBuiltUrl` names by URL is hinted at that URL. Before, these builds gave no hints and warned.

Behaviour change: `serverWords` defaults to `"auto"`, where 0.5.0 defaulted to `"bundled"`. A build for Cloudflare Workers now holds no words in its code and reads them from its static assets binding; set `serverWords: "bundled"` to keep them as code. Node builds are unchanged.

Behaviour change: `serverWords: "client"` with no client build to read now fails the build. Before, it kept its words as code with a warning.
