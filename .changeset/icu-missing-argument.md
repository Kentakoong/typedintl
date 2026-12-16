---
"@typedintl/core": patch
---

An ICU message rendered without an argument it uses (`undefined` or `null`, which only a call that bypasses the param types can pass) is reported through `onMissing` as `reason: "missing-params"` with the argument's name in the event's new `param` field. It still renders `{name}` in its place. Syntax adapters get the reporter as `FormatContext.reportMissingParam`, which `createIntl` sets when it has `onMissing`.
