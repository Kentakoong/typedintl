---
"@typedintl/cli": patch
---

Behaviour change: `@typedintl/cli` no longer exports `scanSourceFiles`, and the internal run options are no longer part of `CheckOptions`. Custom rules come from the `customRules` module of the config.
