---
"@typedintl/core": minor
---

`t.has(key)`: whether a string message exists at `key`, relative to the translator's namespace (`intl.t.scope("auth").has("title")` is `intl.has("auth.title")`), in the active locale or its fallback chain. It works on every translator, root, scoped or React (`useTranslations(ns).has`), and on the testing mock (fixture keys, or every key without fixtures). `formatError` already probes `t.has`, so formatters for several namespaces can be combined (`a(issue) || b(issue)`) even when missing messages render as fallback copy.
