---
"@typedintl/cli": patch
---

`typedintl check` fixes:

- A boolean code param printed as a plain `{flag}` is reported by the CLI and by the `errorMessages` types alike, worded the same way: write `{flag, select, true {…} false {…} other {…}}`. Behaviour change: this applies to the context params a code's title and action print too.
- Behaviour change: `@typedintl/cli` no longer exports `scanSourceFiles`, and the internal run options are no longer part of `CheckOptions`. Custom rules come from the `customRules` module of the config.
