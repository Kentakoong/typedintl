---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Strict preset and two new `typedintl check` rules.

- `strict: true` in the config, or `typedintl check --strict`, reports `dynamic-key`, `hardcoded-text`, `hardcoded-zod-message` and `translator-escape` as errors. `rules` entries still win.
- `hardcoded-zod-message` reports literal messages in zod's message slots (`.min(1, "Required")`, `{ message }` / `{ error }`, `ctx.addIssue({ message })`, `z.string({ error })`); catalog keys, lowercase codes and `msg()` are left alone. Its severity is set with `rules["hardcoded-zod-message"]`.
- `translator-escape` (info by default) reports a translator from `useTranslations` / `getTranslations` passed on as a value, whose calls elsewhere are then not checked. Calls, members, aliases and React dependency arrays are fine.
- Both rules run in the scanner's existing single pass over each file.
