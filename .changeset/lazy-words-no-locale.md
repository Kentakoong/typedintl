---
"@typedintl/core": patch
---

`loadWithWords` no longer hangs in the browser (or in jsdom) when no locale has been chosen yet. Before, the words an `import()` reaches waited for the page's locale, so a test that rendered no provider and never called `setLocale` waited forever (a 0.5.0 regression, which came with the lazy-chunk preloads under Vitest). A caller that waits for the words now gets them in the active locale (the default when nothing set one). The page's own locale still loads once it is known, and a preload that no caller waits for still waits for that locale, so a visitor of another locale does not download the default's words first.
