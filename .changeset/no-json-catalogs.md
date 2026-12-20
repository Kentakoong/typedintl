---
"@typedintl/cli": minor
---

Catalogs are TypeScript or JavaScript modules only: typedintl no longer loads JSON catalogs, and `export`, `import` and `migrate` work on namespace modules.

- `typedintl export` without `--in` reads a locale's namespace modules, each key below its namespace (`checkout.title`), and takes the default locale as the source: `typedintl export --format po --locale fr --out fr.po`. `--in` and `--source` also take one language file (`.ts`, `.js`) as well as JSON.
- `typedintl import --locale fr` writes each namespace's words into its language file of that locale. An existing file keeps its imports and comments, and only its words change. A new file goes where the `catalogs` pattern puts it, as `{ ... } satisfies TranslationOf<typeof ns>`. `--out <file.ts>` writes one language file. Exporting a locale and importing the file back leaves the language files byte for byte, in PO, XLIFF and JSON.
- `typedintl migrate --from i18next`, `--from next-intl` and `--from json` now write namespace modules in one run, even in a fresh project: `defineMessages({ ... })` for the default locale and `satisfies TranslationOf<typeof ns>` for the others, one per `{lng}/{ns}.json` file or namespace-first folder, and one per top-level object of a whole-locale `{lng}.json`. It prints the `catalogs` pattern and the `"#locales/*"` import to set. `--to ts` is the default for every source; `--to icu` still writes ICU JSON.

Breaking changes:

- JSON files are no longer catalogs. The default `catalogs` glob is `locales/**/*.{ts,mts,js,mjs}`, and the Vite and Next.js plugins no longer precompile, check or mark JSON files as trusted. `typedintl check` stops at a JSON catalog with one `invalid-catalog` error per file that names the command to convert it, and checks nothing else. The build plugins warn about JSON files that the `catalogs` globs match and leave them alone.
- `typedintl migrate --to ts` no longer writes the old forms: plain `as const` objects checked with `satisfies LocaleShape<...>`, and the `index.ts` barrel.

Migration: a project with a `{namespace}` catalogs pattern of JSON files runs `typedintl migrate --to namespaces`, which writes the language files, points `catalogs` at them and converts the code. Any other project of JSON catalogs runs `typedintl migrate --from json --in <dir> --in-place` (or `--from i18next` / `--from next-intl`), then sets the `catalogs` pattern and the `"#locales/*"` import that `migrate` prints.
