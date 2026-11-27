# @typedintl/cli

Stateless CI checker, catalog migrator and translation-tool bridge for [typedintl](../typedintl). It validates catalogs and source code (missing and unused keys, ICU syntax, locale parity, plural categories, hardcoded text), converts i18next and next-intl catalogs to ICU, and exports and imports PO and XLIFF files.

Requires Node.js 22.12 or newer. ESM only.

## Install

```bash
pnpm add -D @typedintl/cli
```

or run it once with `npx @typedintl/cli check`. The binary is named `typedintl`.

## Commands

```text
typedintl check [options]
typedintl migrate --from <i18next|next-intl|json> [--to <icu|ts>] [options]
typedintl export --format <json|po|xliff> --in <file> [--locale <loc>] [--out <file>]
typedintl import --format <json|po|xliff> --in <file> [--out <file>] [--flat]
```

| Command   | What it does                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------- |
| `check`   | Validate catalogs and sources. Output as `pretty`, `json`, `github` annotations or `sarif`.     |
| `migrate` | Convert `{{name}}` and `_one`/`_other` keys to ICU, or generate `as const` TypeScript catalogs. |
| `export`  | Write a JSON catalog as JSON, PO or XLIFF.                                                      |
| `import`  | Read a translated PO, XLIFF or JSON file back into a JSON catalog.                              |

Run `typedintl <command> --help` for every flag. Exit codes: `0` success, `1` the check failed (including when **no source files matched**; pass `--allow-empty` if that is expected), `2` usage or runtime error.

```bash
typedintl check --format github --fail-on-warnings
typedintl migrate --from i18next --to icu --in locales --dry-run
typedintl export --format po --locale fr --in locales/fr.json --out fr.po
typedintl import --format po --in fr.po --out locales/fr.json
```

## Configuration

Create `typedintl.config.json` (or `.typedintlrc.json`) in the project root. Every key is optional:

```json
{
  "defaultLocale": "en",
  "locales": ["en", "fr"],
  "catalogs": ["locales/**/*.{json,ts,mts,js,mjs}"],
  "include": ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
  "exclude": ["**/node_modules/**", "**/dist/**", "**/*.d.ts"],
  "syntax": "icu",
  "dynamicPrefixes": ["errors."],
  "ignoreUnused": ["legal."],
  "allowedStrings": ["OK"],
  "failOnWarnings": false,
  "workers": true,
  "rules": { "unused-key": "off", "extra-key": "error" }
}
```

Rules (`rules` values are `off`, `info`, `warning` or `error`): `missing-key`, `extra-key`, `undefined-key`, `unused-key`, `icu-syntax`, `icu-parity`, `plural-completeness`, `duplicate-value`, `hardcoded-text` and `no-files`. The full reference is in [docs/cli.md](https://github.com/Kentakoong/typedintl/blob/main/docs/cli.md).

## GitHub Action

The repository root contains a composite action that runs `typedintl check` and turns findings into pull request annotations.

```yaml
# .github/workflows/i18n.yml
name: i18n
on: [pull_request]
permissions:
  contents: read
jobs:
  typedintl:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22.x
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: Kentakoong/typedintl@main # pin to a release tag or commit SHA
        with:
          fail-on-warnings: "true"
```

Inputs: `config`, `format` (default `github`), `working-directory`, `fail-on-warnings`, `args` and `cli-version` (the `npx` fallback version, used only when the CLI is not installed locally; pin it). Output: `exit-code`.

### Upload SARIF to code scanning

The CLI prints SARIF on stdout. Redirect it to a file and upload it:

```yaml
permissions:
  contents: read
  security-events: write
steps:
  - uses: actions/checkout@v4
  - uses: pnpm/action-setup@v4
  - uses: actions/setup-node@v4
    with:
      node-version: 22.x
      cache: pnpm
  - run: pnpm install --frozen-lockfile
  - id: check
    run: pnpm exec typedintl check --format sarif > typedintl.sarif
    continue-on-error: true
  - uses: github/codeql-action/upload-sarif@v3
    if: always()
    with:
      sarif_file: typedintl.sarif
      category: typedintl
  - if: steps.check.outcome == 'failure'
    run: exit 1
```

See [docs/ci.md](https://github.com/Kentakoong/typedintl/blob/main/docs/ci.md) for details.

## Programmatic API

The package exports `checkProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `formatDiagnostics`, `parseCliConfig`, `runCli` and in-memory and disk `SourceProvider`s. The `typedintl` binary is the supported interface.

## License

MIT
