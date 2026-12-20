---
"@typedintl/cli": patch
---

Under Vitest, the plugin no longer has Vitest transform a module that Vitest loads with Node: a dependency, a module in one of the project's `deps.moduleDirectories`, or one its `server.deps.external` names (unless `server.deps.inline` names it), read from each project's resolved config. The hoisting walk of an `import()` used to read such a module through Vitest's module graph. After `vi.resetModules()`, a `vi.importActual` of it in a `vi.doMock` factory then came back empty on a cold cache. Vitest runs these modules untransformed, so no namespace of theirs could start: no words are lost.
