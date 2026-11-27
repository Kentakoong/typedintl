# CI

Run `typedintl check` on every pull request so that a missing translation, an unused key or a broken ICU message fails the build before it ships. You can use the GitHub Action, or call the CLI yourself.

## The GitHub Action

[`Kentakoong/typedintl-action`](https://github.com/Kentakoong/typedintl-action) runs `typedintl check` and reports every finding as an inline pull request annotation, writes a job summary, sets outputs and can write a SARIF report for code scanning.

```yaml
name: i18n
on:
  pull_request:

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
```

`v1` is tagged once `@typedintl/cli` is published to npm. The action's README has the full reference: [inputs](https://github.com/Kentakoong/typedintl-action#inputs) (`working-directory`, `config`, `format`, `sarif-file`, `fail-on-warnings`, `args`, `version`) and [outputs](https://github.com/Kentakoong/typedintl-action#outputs) (`cli-version`, `exit-code`, `error-count`, `warning-count`, `sarif-file`).

### Which CLI version runs

The action never runs an unpinned `latest`:

1. The CLI installed in your project: `node_modules/.bin/typedintl` in `working-directory` or a parent directory up to the repository root (hoisted workspace installs included).
2. Otherwise `npx --yes @typedintl/cli@<version>`, with the version from the `version` input, then your lockfile (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock`), then the range in `package.json`.
3. Otherwise the step fails and asks you to add `@typedintl/cli` as a devDependency.

Install `@typedintl/cli` (and `typedintl`, its peer dependency) as dev dependencies so that CI runs the version your lockfile pins.

### Extra arguments

`args` takes one argument per line. Lines are never split on spaces or evaluated by a shell, so a value can contain spaces.

```yaml
- uses: Kentakoong/typedintl-action@v1
  with:
    working-directory: packages/web
    config: typedintl.config.json
    args: |
      --allow-empty
      --default-locale
      en
```

### No files matched

`check` exits 1 when the `include` patterns match no source files. In a monorepo, make sure `working-directory` points at the package that holds both your catalogs and your sources, or pass `--allow-empty` in `args` for a package that only holds catalogs.

## Code scanning with SARIF

SARIF results show up in the repository's Security tab and as pull request annotations through GitHub code scanning. Set `sarif-file`, let the step continue on failure so that the upload still runs, and fail the job afterwards. The action rewrites SARIF paths relative to the repository root, so this also works for a package in a monorepo.

```yaml
name: i18n
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  security-events: write # required by upload-sarif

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

      - id: typedintl
        uses: Kentakoong/typedintl-action@v1
        continue-on-error: true
        with:
          format: pretty # code scanning shows the findings; skip duplicate annotations
          sarif-file: typedintl.sarif

      - uses: github/codeql-action/upload-sarif@v4
        if: always() && steps.typedintl.outputs.sarif-file != ''
        with:
          sarif_file: ${{ steps.typedintl.outputs.sarif-file }}
          category: typedintl

      - name: Fail if typedintl found problems
        if: steps.typedintl.outcome == 'failure'
        run: exit 1
```

Notes:

- Exit codes pass through to the `exit-code` output: 0 clean, 1 findings (or no files matched), 2 usage or config error. On exit code 2 no SARIF is written.
- SARIF levels map from severities: `error` to `error`, `warning` to `warning`, `info` to `note`.
- Every result has a location. Project-level findings such as `no-files` point at the config file (or `package.json` when there is none).
- Each rule carries a short description and a help link to the [rules table](../reference/cli.md#rules).
- Pin third-party actions (including this one and `github/codeql-action/upload-sarif`) to a commit SHA in production workflows.

To produce SARIF without the action, redirect the CLI's output: `pnpm exec typedintl check --format sarif > typedintl.sarif`. SARIF paths are then relative to the directory the CLI ran in.

## Run the CLI directly

Without the action, `--format github` prints GitHub workflow commands, which GitHub turns into the same pull request annotations:

```yaml
- run: pnpm exec typedintl check --format github
```

Add `--fail-on-warnings` to fail on warnings too. The same check works as a package script that engineers also run locally:

```json
{
  "scripts": {
    "i18n:check": "typedintl check --fail-on-warnings"
  }
}
```

### Keep precompiled ICU messages fresh

If you ship [precompiled ICU messages](../guides/message-syntax.md#precompiling-icu-messages), fail the build when someone edits a catalog without re-running `typedintl compile`:

```yaml
- run: pnpm exec typedintl compile --check
```

It writes nothing and exits 1 when the generated module is missing or stale (and on invalid ICU), naming the file to regenerate. Locally, run `typedintl compile` before `build` (for example in a `prebuild` script).

## Pull requests that import translations

When a TMS integration or a translator opens a pull request with imported catalogs (`typedintl import`), the same job protects you: a missing key, a dropped placeholder or a missing plural category fails the build. Run `typedintl compile --check` in the same job if you precompile ICU. See [Working with translators](../guides/organizing-translations.md#working-with-translators).

## Recommended setup

1. Commit a `typedintl.config.json` so CI and local runs agree. See [CLI](../reference/cli.md#configuration).
2. Add `@typedintl/cli` to `devDependencies` (next to `typedintl`, its peer dependency).
3. Type your non-default locales with `LocaleShape` so the compiler already catches missing keys (see [Getting started](../getting-started.md#type-every-other-locale-with-localeshape)), and let `typedintl check` catch what types cannot: unused keys, placeholder mismatches, call-site params for JSON catalogs, plural categories and hardcoded text.
4. Start with `warning` severities, fix the backlog, then turn on `--fail-on-warnings`.
