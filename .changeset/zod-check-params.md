---
"@typedintl/cli": minor
---

New rule `zod-check-params` (a warning): zod drops the `params` option of its built-in checks (`.min()`, `.max()`, `.email()`, `.startsWith()` and the rest, `z.string({ params })`, `z.email({ params })`, `z.minLength(n, { params })`), so a translated message never sees those values. The rule reports such a `params` and says what keeps them: the values in the message (`msg("key", values)`, an encoder's values), or `.refine()` / `.superRefine()` / `z.custom()`, which keep params. Only a schema's options object is read: a `params` key in `z.object({ params: … })`, in a mask such as `z.pick(schema, { params: true })` or among enum values is data, and is not reported. Only a call on a zod schema is read (`z.string().max()`, a schema held in a name), not a method of the same name on another object (`api.max(10, { params })`). Data passed to the function forms (`z.parse`, `z.safeParse`, `z.parseAsync`, `z.safeParseAsync`, the `encode` and `decode` families, `z._default`, `z.prefault`, `z.catch`) is not reported. It follows zod imported under any name (`import * as zod`, `import { z as v }`) and check functions imported by name (`import { email } from "zod/mini"`).

Behaviour change: `zod-check-params` is a warning, so it newly fails `typedintl check` only with `failOnWarnings`.
