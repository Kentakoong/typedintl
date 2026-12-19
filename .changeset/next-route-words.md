---
"@typedintl/core": patch
"@typedintl/cli": patch
---

Next.js: the words of Client Components come with the route, in `next dev` as in a build.

- `withTypedintl` wraps each App Router route segment (`page`, `layout`, `template`, `default`) whose Client Components import namespaces, with webpack and Turbopack alike. The segment's RSC payload then carries those namespaces' words in the request's locale (the request scope's, else the route's `[locale]` param; no other param is read) and their precompiled ICU messages, less the namespaces a layout or template around it, at or below the `[locale]` segment, sends already (those render with it whenever its locale changes, and before it). The browser renders with them before hydration and after a client navigation, with no request for words after the route's code. Before, nothing told the browser what a page needed, so each namespace started loading only when a Client Component rendered: during hydration on a first load, and once the route's code had run on a navigation. `next dev` warned "started loading during render" for each one. A build did the same without the warning (the warning is for development only), and its navigations hid the order because the route's code was prefetched.
- A render that suspended on a namespace, and whose words arrived within the same tick, no longer logs React's "uncached promise" error when React replays it.
- With `precompile: "client"` (the server keeps the ICU parser, the browser has none), the server parses the ICU messages of the words a route sends and sends them compiled, so those namespaces come with the route too instead of loading in the browser.
- `withTypedintl` warns when an app with namespace modules runs Turbopack on Next.js 15, which has no rule conditions: every locale renders the default locale's words there, and a build said nothing. Webpack on Next.js 15 is unaffected.
