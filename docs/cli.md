# CLI

`@typedintl/cli` provides one binary, `typedintl`, with five commands:

| Command             | Purpose                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| `typedintl check`   | Validate catalogs and source code: missing and unused keys, ICU syntax, parity, hardcoded text.            |
| `typedintl compile` | Precompile ICU messages for `typedintl/syntax/icu/runtime`, so the ICU parser stays out of your bundle.    |
| `typedintl migrate` | Convert i18next, next-intl or plain JSON catalogs to ICU, and optionally to `as const` TypeScript modules. |
| `typedintl export`  | Export a JSON catalog to JSON, PO or XLIFF for translation management systems.                             |
| `typedintl import`  | Import a translated PO, XLIFF or JSON file back into a JSON catalog.                                       |

It is stateless: it reads files, prints diagnostics and exits. It needs Node.js 22.12 or newer and is ESM only. Source code is analyzed with `oxc-parser`, so it does not need your TypeScript project to compile and it runs in parallel worker threads.

```bash
pnpm add -D @typedintl/cli
pnpm exec typedintl check
# or without installing
npx @typedintl/cli check
```

Global flags: `-v, --version` and `-h, --help`. Every command also accepts `-h, --help`.

## Exit codes

| Code | Meaning                                                                                                                                                                                                  |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Success (`check` found no errors, and no warnings when `--fail-on-warnings` is set).                                                                                                                     |
| `1`  | `check` reported errors (or warnings with `--fail-on-warnings`), or **no source files matched** and `--allow-empty` was not given. `compile` found invalid ICU, or `compile --check` found stale output. |
| `2`  | Usage or runtime error: unknown command, bad flag value, unreadable or invalid file.                                                                                                                     |

## `typedintl check`

```bash
typedintl check [options]
```

| Option                  | Default                                        | Description                                                   |
| ----------------------- | ---------------------------------------------- | ------------------------------------------------------------- |
| `-c, --config <file>`   | `typedintl.config.json` or `.typedintlrc.json` | Config file.                                                  |
| `-f, --format <format>` | `pretty`                                       | `pretty`, `json`, `github` (workflow annotations) or `sarif`. |
| `--cwd <dir>`           | current directory                              | Project root.                                                 |
| `--default-locale <l>`  | from config (`en`)                             | Override the default locale.                                  |
| `--fail-on-warnings`    | off                                            | Exit 1 when warnings are reported.                            |
| `--no-workers`          | off                                            | Scan files on the main thread.                                |
| `--allow-empty`         | off                                            | Do not fail when no source files match `include`.             |

**No files matched is a failure.** If the `include` patterns match nothing (a typo in a glob, a wrong `--cwd`), `check` exits 1 instead of passing silently, because nothing was checked. Pass `--allow-empty` for packages that legitimately have no source files, such as a catalogs-only package. The same condition is reported as the `no-files` rule.

### Rules

Each rule has a default severity that you can override in `rules`.

| Rule                  | Default | What it reports                                                                                                                                        |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `missing-key`         | error   | A key in the default locale that another locale lacks.                                                                                                 |
| `extra-key`           | warning | A key in another locale that the default locale does not have (an orphan).                                                                             |
| `undefined-key`       | error   | Source code uses a key that the default locale catalog does not define.                                                                                |
| `unused-key`          | warning | A key in the default catalog that no source file references (and no dynamic prefix covers).                                                            |
| `icu-syntax`          | error   | A message that is not valid ICU MessageFormat (when `syntax` is `icu`).                                                                                |
| `icu-parity`          | error   | A translation whose placeholders or tags differ from the default locale's message.                                                                     |
| `plural-completeness` | error   | A `plural` or `selectordinal` (or i18next `_one`/`_other` key group) that lacks a CLDR category the locale needs, such as `few` and `many` for Polish. |
| `duplicate-value`     | warning | Two default-locale keys with the same text, at least `duplicateMinLength` characters long. Candidates to merge.                                        |
| `missing-param`       | error   | A `t("key", { … })`, `t("key")` or `<T id="key" params={{ … }} />` call that omits a param the default-locale message uses. See below.                 |
| `unknown-param`       | warning | Such a call passes a param the default-locale message does not use (often a typo).                                                                     |
| `hardcoded-text`      | warning | Human-facing text written directly in JSX or UI props instead of a catalog.                                                                            |
| `no-files`            | warning | No source files matched `include`. (Also makes the exit code 1, unless `--allow-empty`.)                                                               |

The scanner recognizes calls such as `t("key")`, `t(($) => $.a.b)`, `t.list`, `t.map`, `t.match`, `t.scope("ns")`, `msg("key")`, `useTranslations("ns")` and `getTranslations("ns")`. `t.scope`, `useTranslations` and `getTranslations` establish namespace scopes that prefix later keys. It also reads `<T id="key" />` with a literal `id`. Keys built at runtime cannot be resolved; cover those with `dynamicPrefixes`.

**Call-site params** (`missing-param`, `unknown-param`). TypeScript checks params against `as const` TypeScript catalogs, but a JSON import widens every message to `string`, so it cannot. The CLI fills that gap: when a key is a literal and the params argument is absent or a plain object literal, the param names are compared with the placeholders of the default-locale message:

- ICU: every argument, including `plural`, `select` and `selectordinal` names and formatted `{n, number}` / `{d, date}` arguments, plus one renderer per tag (`<link>…</link>` needs `link`, as in the TypeScript types).
- simple: `{name}` placeholders and tags.
- i18next: `{{name}}` (also `{{- name}}` and `{{name, format}}`; `{{user.name}}` needs `user`), and `count` for keys that exist only as plural forms (`items_one`, `items_other`); params from all forms are accepted.

Calls whose params are a variable, contain a spread (`{ ...rest }`) or a computed key are skipped, as are `<T>` elements with a spread attribute. Lower or disable the rules in `rules`, e.g. `"unknown-param": "off"`.

**Hardcoded text** is reported for static text in JSX children and in the props `title`, `placeholder`, `alt`, `label`, `aria-label`, `tooltip`, `helperText` and `errorMessage`. URLs, paths, colors, CSS units, MIME types and identifier-like strings are ignored, as are test files (`*.test.*`, `*.spec.*`, `__tests__`) and the components in `ignoreComponents`. Add `// typedintl-ignore-next-line` above a line to suppress a finding.

### Configuration

Put a `typedintl.config.json` (or `.typedintlrc.json`) in the project root. All keys are optional:

```json
{
  "defaultLocale": "en",
  "locales": ["en", "fr", "de"],
  "catalogs": ["locales/**/*.{json,ts,mts,js,mjs}"],
  "include": ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
  "exclude": ["**/node_modules/**", "**/dist/**", "**/.tsbuild/**", "**/*.d.ts"],
  "syntax": "icu",
  "dynamicPrefixes": ["errors.", "status"],
  "ignoreUnused": ["legal.", "emails.*", "meta.title"],
  "allowedStrings": ["OK", "typedintl"],
  "ignoreComponents": ["Code", "Pre", "Icon", "Svg"],
  "duplicateSeverity": "warning",
  "duplicateMinLength": 4,
  "hardcodedSeverity": "warning",
  "failOnWarnings": false,
  "workers": true,
  "compileOut": "src/i18n/icu.compiled.ts",
  "rules": { "unused-key": "off", "extra-key": "error" }
}
```

| Key                                      | Default                                        | Description                                                                                                          |
| ---------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `defaultLocale`                          | `"en"`                                         | The reference locale. Other locales are compared against it.                                                         |
| `locales`                                | discovered from catalog paths                  | Locales to expect. Add this to catch a locale whose catalog file is missing entirely.                                |
| `catalogs`                               | `["locales/**/*.{json,ts,mts,js,mjs}"]`        | Glob patterns for catalogs, or a map `{ "en": "locales/en.json", "fr": ["a.json", "b.json"] }` from locale to files. |
| `include`                                | `["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"]` | Source files to scan for key usage and hardcoded text.                                                               |
| `exclude`                                | node_modules, dist, `.tsbuild`, `.d.ts`        | Globs to skip.                                                                                                       |
| `syntax`                                 | `"icu"`                                        | `"icu"`, `"simple"` or `"i18next"`. Selects the message checks (ICU syntax and parity, or i18next plural suffixes).  |
| `dynamicPrefixes`                        | `[]`                                           | Key prefixes that are used dynamically. Keys under them are never reported unused.                                   |
| `ignoreUnused`                           | `[]`                                           | Keys that may stay unused: an exact key, a prefix ending in `.` or `*` (`legal.`, `emails.*`), or a glob.            |
| `allowedStrings`                         | `[]`                                           | Texts exempt from `hardcoded-text`.                                                                                  |
| `ignoreComponents`                       | `["Code", "Pre", "Icon", "Svg"]`               | JSX elements whose text content is not UI copy.                                                                      |
| `duplicateSeverity`, `hardcodedSeverity` | `"warning"`                                    | `off`, `info`, `warning` or `error`.                                                                                 |
| `duplicateMinLength`                     | `4`                                            | Shortest value considered for duplicate detection.                                                                   |
| `failOnWarnings`                         | `false`                                        | Same as `--fail-on-warnings`.                                                                                        |
| `workers`                                | `true`                                         | `true`, `false`, or a number of worker threads.                                                                      |
| `compileOut`                             | `"src/i18n/icu.compiled.ts"`                   | Output of `typedintl compile` (`.ts`, `.mts`, `.cts`, `.js` or `.mjs`).                                              |
| `rules`                                  | none                                           | Per-rule severity overrides, taking precedence over `duplicateSeverity` and `hardcodedSeverity`.                     |

The file is validated: an unknown severity or a wrong type exits with code 2 and a message naming the field.

How locales and namespaces are inferred from paths: with `locales/en.json` the locale is `en`; with `locales/en/common.json` the locale is `en` and the file contributes the namespace `common` (so its keys become `common.*`); an `index` file contributes no namespace. When `locales` is configured, any path segment that equals a configured locale is used.

### Output formats

- **`pretty`** prints one line per diagnostic, `SEVERITY file:line:col (rule) message`, and a summary.
- **`json`** prints the full result: `diagnostics`, `errors`, `warnings`, `infos`, `passed` and `stats`.
- **`github`** prints GitHub Actions workflow commands (`::error file=...`), so findings become annotations on the pull request diff.
- **`sarif`** prints a SARIF 2.1.0 log for GitHub code scanning. See [CI](ci.md).

## `typedintl compile`

```bash
typedintl compile [--out <file>] [--check] [options]
```

Parses every ICU message in the configured catalogs (all locales, same `catalogs` config as `check`) once and writes a module exporting `compiled`, the map from template to the evaluator's IR. Pass it to `createICURuntimeSyntax` from `typedintl/syntax/icu/runtime`, which formats without the ICU parser (about 8.4 KB gzip smaller). See [Precompiling ICU messages](syntax.md#precompiling-icu-messages).

| Option                | Default                                        | Description                                                                             |
| --------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| `-c, --config <file>` | `typedintl.config.json` or `.typedintlrc.json` | Config file. `syntax` must be `icu`.                                                    |
| `-o, --out <file>`    | `compileOut` (`src/i18n/icu.compiled.ts`)      | Output module. `.ts`/`.mts`/`.cts` is typed; `.js`/`.mjs` also gets a `.d.ts`/`.d.mts`. |
| `--check`             | off                                            | Write nothing; exit 1 when the output is missing or differs from a fresh compile.       |
| `--cwd <dir>`         | current directory                              | Project root.                                                                           |

Only templates that need parsing are stored (plain strings are formatted without an IR), each once, sorted, so the output is deterministic and diffs cleanly. Invalid ICU makes the command print `file:line:col` errors, write nothing and exit 1. The output starts with a "Generated by" header: commit it (or generate it before building), and exclude it from your formatter, since `--check` compares it byte for byte.

## `typedintl migrate`

Convert catalogs in place or into another directory. JSON in, JSON or TypeScript out.

```bash
typedintl migrate --from i18next --to icu --in locales --dry-run
typedintl migrate --from json --to ts --in locales --out src/locales
```

| Option                 | Default                 | Description                                            |
| ---------------------- | ----------------------- | ------------------------------------------------------ |
| `--from <source>`      | required                | `i18next`, `next-intl` or `json`.                      |
| `--to <target>`        | `icu` (`ts` for `json`) | `icu` writes `.json`; `ts` writes `as const` modules.  |
| `--in <path>`          | `locales/**/*.json`     | A `.json` file or a directory of them.                 |
| `--out <dir>`          | rewrite in place        | Output directory.                                      |
| `--default-locale <l>` | `en`                    | The locale that other `.ts` modules are typed against. |
| `--dry-run`            | off                     | Print the planned changes without writing.             |

What it converts from i18next: `{{name}}` becomes `{name}` (format hints after a comma are dropped), and `item_one` / `item_other` key groups become one ICU `plural` message (`item: "{count, plural, one {...} other {...}}"`), using the first placeholder found as the count variable and `count` otherwise. next-intl messages are already ICU and are carried over, as are arrays and nested objects.

With `--to ts` the default locale becomes `export const en = {...} as const;` and every other locale becomes `export const fr = {...} as const satisfies LocaleShape<typeof en>;`, which gives you parity checking from the compiler. Review the output: features that have no ICU equivalent (i18next nesting `$t(...)`, context suffixes) are not converted. See [Migrating](migrating.md).

## `typedintl export` and `import`

Round-trip catalogs through translation tools. Nested catalogs are flattened to dotted keys on export and unflattened on import.

```bash
typedintl export --format po --locale fr --in locales/fr.json --out fr.po
typedintl export --format xliff --locale fr --default-locale en --source locales/en.json --in locales/fr.json --out fr.xlf
typedintl import --format po --in fr.po --out locales/fr.json
```

| Export option          | Default  | Description                                          |
| ---------------------- | -------- | ---------------------------------------------------- |
| `--in <file>`          | required | Catalog JSON to export.                              |
| `-f, --format`         | `po`     | `json`, `po` or `xliff`.                             |
| `-l, --locale`         | `en`     | Locale of the catalog.                               |
| `--default-locale <l>` | `en`     | Source locale written into XLIFF.                    |
| `--source <file>`      | none     | Source-language catalog JSON, for reference strings. |
| `--out <file>`         | stdout   | Write to a file.                                     |

| Import option  | Default  | Description                                                 |
| -------------- | -------- | ----------------------------------------------------------- |
| `--in <file>`  | required | PO, XLIFF or JSON file to import.                           |
| `-f, --format` | `po`     | `json`, `po` or `xliff`.                                    |
| `--flat`       | off      | Keep dotted keys instead of unflattening to nested objects. |
| `--out <file>` | stdout   | Write to a file.                                            |

PO output is escaped (a newline in a message cannot start a new PO entry), and XLIFF is built and parsed with a real XML library.

## Programmatic use

`@typedintl/cli` also exports its building blocks (`checkProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `formatDiagnostics`, `parseCliConfig`, `runCli` and the `SourceProvider` interface), which makes it possible to run the checker against an in-memory file set in tests. The binary is the supported interface.
