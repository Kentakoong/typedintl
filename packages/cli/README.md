# @typedintl/cli

Stateless CI checker, catalog migrator and translation-tool bridge for [typedintl](https://github.com/Kentakoong/typedintl/tree/main/packages/typedintl). It validates catalogs and source code (missing and unused keys, ICU syntax, locale parity, plural categories, hardcoded text), converts i18next and next-intl catalogs to ICU, and exports and imports PO and XLIFF files.

Requires Node.js 22.12 or newer (22.18 or newer to load a `typedintl.config.ts` or TypeScript registry, through type stripping). ESM only.

## Install

```bash
pnpm add -D @typedintl/cli
```

`typedintl` is a peer dependency: the CLI uses the copy your app installs, so `typedintl compile` always matches your runtime. The binary is named `typedintl`.

## Commands

```text
typedintl check [options]
typedintl compile [--out <file>] [--check] [options]
typedintl migrate --from <i18next|next-intl|json> [--to <icu|ts>] [options]
typedintl export --format <json|po|xliff> --in <file> [--locale <loc>] [--out <file>]
typedintl import --format <json|po|xliff> --in <file> [--out <file>] [--flat]
```

| Command   | What it does                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------ |
| `check`   | Validate catalogs and sources. Output as `pretty`, `json`, `github` annotations or `sarif`.      |
| `compile` | Precompile ICU messages so the ICU parser stays out of your bundle (`--check` fails when stale). |
| `migrate` | Convert `{{name}}` and `_one`/`_other` keys to ICU, or generate `as const` TypeScript catalogs.  |
| `export`  | Write a JSON catalog as JSON, PO or XLIFF.                                                       |
| `import`  | Read a translated PO, XLIFF or JSON file back into a JSON catalog.                               |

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

Rules (`rules` values are `off`, `info`, `warning` or `error`): `missing-key`, `extra-key`, `undefined-key`, `unused-key`, `icu-syntax`, `icu-parity`, `plural-completeness`, `duplicate-value`, `missing-param`, `unknown-param`, `hardcoded-text` and `no-files`. The full reference is in [docs/cli.md](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/cli.md).

## GitHub Action

[`Kentakoong/typedintl-action`](https://github.com/Kentakoong/typedintl-action) runs `typedintl check` with the CLI version your project installs or locks, turns findings into pull request annotations, writes a job summary and can write SARIF for code scanning.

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
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version-file: package.json
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: Kentakoong/typedintl-action@v1 # or pin a commit SHA
        with:
          fail-on-warnings: "true"
          # sarif-file: typedintl.sarif  # for github/codeql-action/upload-sarif
```

Inputs: `working-directory`, `config`, `format` (default `github`), `sarif-file`, `fail-on-warnings`, `args` (one argument per line) and `version`. Outputs: `cli-version`, `exit-code`, `error-count`, `warning-count` and `sarif-file`. See the [action's README](https://github.com/Kentakoong/typedintl-action#readme) for the full reference and the code scanning example.

Without the action, run the CLI directly:

```yaml
- run: pnpm exec typedintl check --format github
```

See [docs/tooling/ci.md](https://github.com/Kentakoong/typedintl/blob/main/docs/tooling/ci.md) for details.

## Guides and integrations

- [Organizing translations](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/organizing-translations.md): file layouts the CLI understands, namespaces, working with translators (`export` and `import`)
- [Message syntax](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/message-syntax.md): ICU, plural categories per locale, precompiling with `compile`
- [CLI reference](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/cli.md) and [CI](https://github.com/Kentakoong/typedintl/blob/main/docs/tooling/ci.md)
- [Migrating](https://github.com/Kentakoong/typedintl/blob/main/docs/migrating.md): from next-intl, i18next and react-i18next, react-intl
- Integrations: [React](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/react.md), [React with Vite](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/react-vite.md), [Next.js App Router](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/nextjs.md), [TanStack Start](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/tanstack-start.md), [Node servers](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/node-servers.md), [Forms](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/forms.md), [API errors](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/api-errors.md)

## Examples

Runnable apps in the repository: [`nextjs-app-router`](https://github.com/Kentakoong/typedintl/tree/main/examples/nextjs-app-router), [`tanstack-start`](https://github.com/Kentakoong/typedintl/tree/main/examples/tanstack-start), [`react-vite`](https://github.com/Kentakoong/typedintl/tree/main/examples/react-vite) and [`node-hono`](https://github.com/Kentakoong/typedintl/tree/main/examples/node-hono).

## Programmatic API

The package exports `checkProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `formatDiagnostics`, `parseCliConfig`, `runCli` and in-memory and disk `SourceProvider`s. The `typedintl` binary is the supported interface.

## License

MIT
