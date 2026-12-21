---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Problem responses can follow a service's established RFC 9457 profile. `createProblems`, the generated Go `WriteOptions` and the generated Python `problem_response` take the same options:

- `instancePrefix` / `InstancePrefix` / `instance_prefix`: the start of `instance`, followed by the request id (default `urn:typedintl:<contract>:request:`). An empty string is the default here and for `contentType`, in all three languages.
- `emptyMembers` / `EmptyMembers` / `empty_members`: always send `params` (`{}`), `errors` (`[]`) and `retryAfter` (`null`), and `params` on every field error.
- `contentType` / `ContentType` / `content_type`: the `Content-Type` header (default `application/problem+json`).
- `members` and `fieldMembers` / `Members` and `FieldMembers` / `members` and `field_members`: extension members of a problem and of each field error, sent after the standard members in name order. A name that is a standard member or not 3 or more ASCII letters, digits and underscores starting with a letter is never sent. Values must be JSON: `null`, booleans, strings, finite numbers, arrays and plain objects (nested keys sent in name order, as Go sends map keys). A hook that fails, or returns `NaN`, a `Date`, a function or another value that is not JSON, gives `internal.unexpected` without extensions, and `onInternal` is called once, with the request id the response carries. The hooks see the whole problem on a 5xx, `detail` and `cause` included, which the body withholds.

Without these options every response is the same as before, and the Go writer allocates no more than before. `ProblemDocument.retryAfter` is now `number | null | undefined` (`null` with `emptyMembers`). `contractHeader(registry)` returns the `Typedintl-Contract` header value for a server that writes problem responses itself.
