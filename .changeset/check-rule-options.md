---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Check rules a real app could move its own copy tests onto:

- A custom rule takes an `allow` list: each entry gives keys (exact, a prefix or a glob), optionally the finding `match`es it lets through, and a required reason. A finding gives its `match` as `{ message, match }`. A key glob that lets no finding through any more is reported by `stale-config-entry`, so the list never outlives the copy.
- `hand-formatted-value` also reports a unit word after a number (`{minutes} Minutes left`), a relative time built by hand (`{count} days ago`), a year after a copyright sign (`© 2026`), and a currency sign or common code beside a literal amount (`$5 a month`, `Costs 5$.`). New options: `locales` reads more locales than the default one (Thai units, the `น.` clock suffix and the `พ.ศ.` era are read there), `pluralUnits` reports a unit word or relative time a plural branch spells out (`# minutes`), and `ignore` skips keys.
- `cjk-latin-spacing` takes `latinArgs`, the placeholders whose value is always a Latin word: under `words` they are spaced like one (`{appName} の`). A digit inside a Latin word (`3D`, `UTF-8`, `360p`) is no number, and `C++` is a word. New option `ignore` skips keys.
- `count-without-plural` skips English participles (`{count} selected`, `{count} missing`), more qualifiers (`in stock`, `new`, `percent`), and a translation whose default-locale message is not reported.
- A key glob of `untranslated` keys or an `ignore` list that matches no key is reported by `stale-config-entry`.
