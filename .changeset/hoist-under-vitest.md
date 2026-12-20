---
"@typedintl/cli": minor
---

Under Vitest, the Vite plugin now starts a lazy chunk's words beside its `import()`, as it does in builds and in the browser. A test that renders a screen through `lazy(() => import("./screen"))` finds its words loading with its code, at any depth of lazy imports, so it no longer has to list those namespaces by hand, and nothing loads while the screen renders. Before, Vitest got no preload at all: a real app's test had to name 19 namespaces, and the list went stale whenever the screens changed. What a route loads before it renders (its loader's preload) the test still loads itself.
