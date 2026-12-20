---
"@typedintl/core": minor
---

New `actionHint` option of `createErrorClient` and `bindErrors`: a hook on `present()` that gets the problem, the catalog key its message came from (`messageKey`, without the namespace) and that namespace, the presentation and the client's translator, and returns `{ hint, message, action }`. The hint lands on `presentation.hint` for the UI; a non-empty message or action replaces the catalog's. Use it for advice that depends on the screen, such as a message that asks the user to reload on a screen where reloading loses unsaved work. A throwing hook is ignored. New exports: the types `ActionHint` and `ActionHintInput`.
