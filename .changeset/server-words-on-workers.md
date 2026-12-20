---
"@typedintl/cli": minor
"@typedintl/core": minor
---

Server words with no code in the app.

- `serverWords` takes `"auto"`, the new default. A build for Cloudflare Workers (an environment that resolves the `workerd` condition, as `@cloudflare/vite-plugin` sets it) whose config names a static assets binding (`wrangler.json`, `wrangler.jsonc`, `wrangler.toml` or `cloudflare.config.ts`) holds no words. The Worker reads each words file from that binding when a request needs it, at the path the browser fetches it from under Vite's `base`, once per isolate. Nothing to write in the Worker's entry. A reader the app sets with `readWordsWith(...)` is used instead when there is one. Every other server build (Node), and a Worker whose config names no assets binding, keeps its words as code, as before.
- When a server environment reads the client's words files, the client is built first, once, even under a builder that builds the Worker first (`@cloudflare/vite-plugin`'s).
- A server build that read the client build fails when a file it reads or hints, in any locale, is missing from the client's output folder. The message names each file, its locale and namespaces, and the cause. `serverWords: "client"` with no client build to read now fails too; before, it kept its words as code with a warning.
- With a relative `base`, or an `experimental.renderBuiltUrl` that decides URLs at run time, the server keeps its preload hints: `namespacePreloadLinks(set, { code, locale })` hints each file under the URL of the page's own code chunks. A file that `renderBuiltUrl` names by URL is hinted at that URL. Before, these builds gave no hints and warned.
- `@typedintl/core/namespace` exports `workerWordsFile`, which a Worker's build calls. You don't call it yourself.
