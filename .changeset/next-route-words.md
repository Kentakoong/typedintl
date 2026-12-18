---
"@typedintl/core": patch
"@typedintl/cli": patch
---

Next.js: the words of Client Components come with the route, in `next dev` as in a build.

- `withTypedintl` wraps each App Router route segment (`page`, `layout`, `template`, `default`) whose Client Components import namespaces, with webpack and Turbopack alike. The segment's RSC payload then carries those namespaces' words in the request's locale (and their precompiled ICU messages). The browser renders with them before hydration and after a client navigation, with no request for words after the route's code. Before, nothing told the browser what a page needed, so each namespace started loading only when a Client Component rendered: during hydration on a first load, and once the route's code had run on a navigation. `next dev` warned "started loading during render" for each one. A build did the same without the warning (the warning is for development only), and its navigations hid the order because the route's code was prefetched.
- A render that suspended on a namespace, and whose words arrived within the same tick, no longer logs React's "uncached promise" error when React replays it.
