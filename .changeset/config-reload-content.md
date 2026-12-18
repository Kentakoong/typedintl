---
"@typedintl/cli": patch
---

A config or registry module edited twice within the file system's timestamp resolution is reloaded: the CLI now busts Node's module cache by the file's content instead of its modification time, so a long-lived process no longer reads the earlier version.
