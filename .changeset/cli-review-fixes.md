---
"@typedintl/cli": minor
---

CLI correctness fixes from the pre-release review.

### Breaking changes

- `typedintl` is now a **peer dependency** of `@typedintl/cli`: install it next to the CLI. `compile` emits IR with your project's `typedintl`, so the runtime never rejects it for a version mismatch, and it prints the version it used.
- `plural-completeness` reports a missing non-`other` CLDR category (French `many`, Polish `few`) as a **warning**; a missing `other` stays an error. `rules["plural-completeness"]` overrides both.
- `migrate`, `export --locale` and `export --default-locale` default to the config `defaultLocale` instead of `en`.
- `export` escapes a literal `.` or `\` inside a key segment (`"auth.login"` in a flat catalog is exported as `auth\.login`), so `import` restores the original flat or nested shape. Import with `--flat` still returns plain dotted keys.
- Source discovery skips `dist`, `build`, `out` and `coverage` only directly under the project root (`src/**/build` is now scanned), and follows symlinks whose target stays inside the root.

### Fixes

- The scanner recognises `<expr>.t(...)` (`intl.t`, `i18n.t`), `.t.scope/list/map/match`, aliases (`const translate = intl.t`, `const nav = intl.t.scope("nav")`) and destructuring (`const { t } = intl`). New `translationFunctions` config option for custom wrappers. Previously these calls were invisible: missing params and keys went unreported and used keys were flagged `unused-key`.
- A catalog that cannot be parsed (including one with a UTF-8 BOM, now accepted) no longer aborts the run: it is reported as an `invalid-catalog` error with its path and position.
- Invalid config files print one `[typedintl] Invalid config <file>: <field>: <problem>` line per issue (and name the file on JSON syntax errors) instead of raw Zod JSON.
- `compile --check` ignores CRLF/LF differences and trailing newlines, and reports a missing output as "missing" rather than "stale". ICU errors no longer carry a doubled `[typedintl]` prefix.
- `migrate --from i18next` writes valid ICU for `{{- name}}`, `{{user.name}}` (renamed to `{user_name}` with a warning) and `{{x, number}}` / `{{d, datetime}}`; formats without an ICU equivalent are dropped with a warning.
- SARIF output percent-encodes URIs, uses `%SRCROOT%`, gives every rule a description and help link, and always includes a location.
- Worker threads are used from 500 files up (they were slower below a few thousand), the default pool is `min(cpus - 1, 8)`, a worker that exits without a result no longer hangs the run, and `check --verbose` prints pool and fallback debug lines.
- Unreadable directories and symlinks pointing outside the project are reported as warnings instead of being skipped silently.
- The `runCli` JSDoc and docs now state that usage and runtime errors exit with code 2.
- GitHub Action: the `npx` fallback is pinned to the action's own CLI version instead of `latest`, a CLI hoisted to a parent `node_modules/.bin` is found, and `args` accepts one argument per line.
