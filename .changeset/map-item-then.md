---
"@typedintl/core": patch
---

A `t.map(key, cb)` item is never a thenable. Its formatter for a field named `then` made the item callable as a promise, so an `async` callback that returned the item (`Promise.all(t.map("steps", async (item) => item))`) never settled. Behaviour change: the field is now left out of the item and of its type, as `messagesOf` already leaves out `then`: read it with `t("steps.0.then")`. Loaded catalogs and namespaces with a `then` key were never affected, since a key holds a string or an object and a promise adopts only a callable `then`; tests now cover them.
