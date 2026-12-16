---
"@typedintl/cli": minor
---

`import`, `export` and `migrate` refuse or keep what they cannot convert, instead of losing it silently.

- `import` fails, and writes nothing, for a file it cannot read: an XLIFF document without an `<xliff version="1.2">` root (XLIFF 2.0 included), a PO line that is not a keyword, quoted string or comment, a PO file with no entries at all, and JSON that is not an object.
- `import` lists PO plural entries (`msgid_plural`/`msgstr[n]`) as skipped plural entries (`skipped.plural`) with a warning, instead of reporting them untranslated; continuation lines of `msgid_plural` and `msgstr[n]` no longer leak into the key.
- `import` fails when one key is a message and the parent of another (`a` and `a.b`), instead of keeping one of them. `unflattenMessages` throws for such keys too.
- `export --format xliff` fails for a key, message or source text with a character XML cannot carry (a control character other than tab or a line break, or a lone surrogate); PO and JSON still export it.
- `migrate --from i18next` converts category suffixes (`_one`, `_two`, ...) to a plural only when the set has an `_other` form; other keys ending in a category stay keys of their own, with a note. A plural whose base and `<base>_plural` are both taken goes to `<base>_plural_2` (and so on) instead of replacing a key.
- `migrate --layout auto` tells a locale folder or file name from a namespace by the config's `locales` (the new `locales` option of `migrateCatalogs`), else by whether CLDR knows the language, so `ui/en.json` or `faq/en.json` is namespace-first.

Breaking: `import` exits 1 on input it used to turn into `{}`. Migration: export XLIFF 1.2 (or PO) from your translation tool, and fix the reported line.
Breaking: i18next keys such as `step_one` without a `step_other` are no longer merged into a plural. Migration: add the `_other` form to keys meant as plurals.
Breaking: `import` of both `a` and `a.b` fails. Migration: rename one of the two keys.
