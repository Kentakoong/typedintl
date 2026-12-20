---
"@typedintl/cli": patch
"@typedintl/core": patch
---

`typedintl check` reports a `select` case in generic copy that a boolean or enum context param cannot take (`{unsavedWork, select, maybe {…} other {…}}`) as `error-param-type-mismatch`, as the `errorMessages` types and the client already do. A `formatters` replacement gets the `timeZone` option's zone as given; the built-in date formatter still writes a zone the runtime does not know in the viewer's zone.
