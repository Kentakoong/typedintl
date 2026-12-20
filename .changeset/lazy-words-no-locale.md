---
"@typedintl/core": patch
---

Under Vitest, `loadWithWords` no longer hangs in jsdom when no locale has been chosen. The words an `import()` reaches wait for the page's locale, so a test that rendered no provider and never called `setLocale` waited forever (a 0.5.0 regression, which came with the lazy-chunk preloads under Vitest). Under Vitest, a caller that waits for the words now gets them in the active locale (the default when nothing set one), and the page's locale still loads once it is known. Real browsers are unchanged: they still wait for the page's locale, so a visitor of another locale never downloads the default locale's words first.
