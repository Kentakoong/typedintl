---
"@typedintl/cli": minor
---

Catalogs are TypeScript or JavaScript modules only: typedintl no longer loads JSON catalogs, and `export`, `import` and `migrate` work on namespace modules.

- `typedintl export` without `--in` reads a locale's namespace modules, each key below its namespace (`checkout.title`), and takes the default locale as the source: `typedintl export --format po --locale fr --out fr.po`. A declared locale with no files yet exports the source keys, untranslated. Values it cannot read without running the module, such as a spread of an import, are left out with a warning. `--in` and `--source` also take one language file (`.ts`, `.js`) as well as JSON.
- `typedintl import --locale fr` merges each namespace's words into its language file of that locale, key by key. It replaces the string literals of the keys that changed and adds the missing ones. Keys the import lacks (a fuzzy PO entry, say), comments, spreads, constants, quotes and formatting stay. Lists merge item by item, and a key a spread gives is written over the spread's value. When a changed key is not a literal, a later spread would override it, or a file does not parse, it stops before writing anything. A new file goes where the `catalogs` pattern puts it, as `{ ... } satisfies TranslationOf<typeof ns>`. `--out <file.ts>` writes one language file. Importing nothing is an error. Exporting a locale and importing the file back leaves the language files byte for byte, in PO, XLIFF and JSON.
- `typedintl migrate --from i18next`, `--from next-intl` and `--from json` now write namespace modules in one run, even in a fresh project: `defineMessages({ ... })` for the default locale and `satisfies TranslationOf<typeof ns>` for the others. That means one module per `{lng}/{ns}.json` file or namespace-first folder, and one per top-level object of a whole-locale `{lng}.json`. It prints the `catalogs` pattern and the `"#locales/*"` import to set. A language file that exists is left as it is, with a warning, unless `--force`. Namespaces that differ only in case, or that cannot name a file on Windows, are an error, and so is a file whose name or folder names no locale. `--to ts` is the default for every source; `--to icu` still writes ICU JSON.

Behaviour change: JSON files are no longer catalogs. The default `catalogs` glob is `locales/**/*.{ts,mts,js,mjs}`, and the Vite and Next.js plugins no longer precompile, check or mark JSON files as trusted.

Behaviour change: A JSON catalog is a JSON file where the `catalogs` globs look, named for a locale (one the config declares, else a language tag), that no catalog module of the same locale and namespace has replaced. Other JSON, such as `tsconfig.json`, `package.json` or fixtures, is not one. `typedintl check` reports each JSON catalog as an `invalid-catalog` error that names the command to convert it, and checks the catalog modules as usual. When the project has no catalog modules, it checks nothing else and sets `stats.stoppedAtJsonCatalogs`. The build plugins fail on a JSON catalog, in every syntax, so an app that has not migrated does not build and then fail at runtime.

Behaviour change: `typedintl migrate --to ts` no longer writes the old forms: plain `as const` objects checked with `satisfies LocaleShape<...>`, and the `index.ts` barrel.

Migration:

1. A project with a `{namespace}` catalogs pattern of JSON files runs `typedintl migrate --to namespaces`. It writes the language files, points `catalogs` at them and converts the code.
2. Any other project of JSON catalogs runs `typedintl migrate --from json --in <dir> --in-place` (or `--from i18next` / `--from next-intl`). Then it sets the `catalogs` pattern and the `"#locales/*"` import that `migrate` prints.
3. An app that loads whole catalogs (`defineI18n({ messages: en, load: { fr: () => import("./locales/fr.json") } })`) moves its code to namespaces too. It replaces `messages` and `load` with `load: namespaces()` from `@typedintl/core/namespace`. Each `useTranslations("HomePage")` becomes `useTranslations(homePage)` with `import homePage from "#locales/HomePage"`. `typedintl check` lists the keys left to fix.
4. Once `typedintl check` passes, delete the JSON files: `--in-place` writes the language files next to them and leaves them in place.
