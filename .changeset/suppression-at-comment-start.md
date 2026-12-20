---
"@typedintl/cli": patch
---

`typedintl-ignore-next-line` counts only when it opens the comment (after a JSDoc-style `*`, if there is one). A comment that only mentions the directive, such as a note in a config or in prose, no longer silences the next line or reports `stale-suppression`.

Behaviour change: a comment whose directive follows other words (`// see typedintl-ignore-next-line`) no longer counts as a suppression.
