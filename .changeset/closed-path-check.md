---
"@typedintl/cli": patch
---

`typedintl check --workspace` no longer reports `language-file-import` for the relative path to a namespace that its package closes to others with a `null` export (`"exports": { "./locales/secret": null }`). `typedintl migrate` keeps that relative path because no package name can reach the namespace, and the check used to suggest a subpath that cannot resolve. A namespace whose subpath another entry still opens is reported as before.
