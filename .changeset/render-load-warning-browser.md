---
"@typedintl/core": patch
---

The "started loading during render" warning is for the browser only. A server render has nothing to start a namespace ahead, so waiting for its words there is the normal way, and the warning fired for correct code. A custom `onRenderLoad` still hears both.
