---
"@typedintl/cli": minor
---

New rule `zod-check-params` (a warning): zod drops the `params` option of its built-in checks (`.min()`, `.max()`, `.email()`, `.startsWith()` and the rest, `z.string({ params })`, `z.email({ params })`, `z.minLength(n, { params })`), so a translated message never sees those values. The rule reports such a `params` and says what keeps them: the values in the message (`msg("key", values)`, an encoder's values), or `.refine()` / `.superRefine()` / `z.custom()`, which keep params.
