---
"@typedintl/core": minor
---

`t()` never throws because of `onMissing` or a `missing` function. An `onMissing` that threw used to break the `t()` call that reported, and with it the render. Now each distinct error (by handler and message) is logged once with `console.error`, up to 10 in all, and `t()` returns what it would have. A `missing` function that throws answers the key.

New export `createMissingReporter({ sink, dedupeMs, max })` from `@typedintl/core` (minor), with the types `MissingReport`, `DroppedMissingReports` and `MissingReporterOptions`: an `onMissing` handler that sends each distinct miss once per window (one hour by default, at least one second), at most `max` per window (50 by default), as a flat report of names: reason, key, locale, and the fallback locale, namespace, argument name or error name when the event has one. When the cap drops misses, one `{ reason: "dropped", count }` report follows with the next window. Windows run on a monotonic clock. It never sends argument values or error messages, caps each string at 200 characters (keys are otherwise sent as `t()` got them), never throws, and remembers at most `max` reports. The sink defaults to `console.warn`. An app that wrote its own deduplicating reporter can pass its sink here and delete the rest.
