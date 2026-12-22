---
"@typedintl/cli": patch
---

The Vite plugin no longer leaves an unhandled rejection when a module's import fails to resolve, for example because the dev server restarts or closes in the middle of a request. Node ends a process on one, so it could stop a dev server.
