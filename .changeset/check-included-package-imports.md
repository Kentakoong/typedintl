---
"@typedintl/cli": patch
---

`typedintl check` resolves `#locales/…` in a file of another workspace project (pulled in by `include: ["../../packages/ui/src/**"]`) through that file's nearest `package.json`. It reported such an import as `indirect-namespace`, or took the app's own namespace of the same name for it.
