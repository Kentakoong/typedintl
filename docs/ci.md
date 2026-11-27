# CI

Run `typedintl check` on every pull request so that a missing translation, an unused key or a broken ICU message fails the build before it ships. You can use the composite GitHub Action, or call the CLI yourself.

## The GitHub Action

The repository root contains a composite action (`action.yml`) that runs `typedintl check` and exposes its exit code.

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

### Inputs

| Input               | Default  | Description                                                                                                    |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `config`            | `""`     | Path to the config file (`--config`). Empty uses `typedintl.config.json` or `.typedintlrc.json`.               |
| `format`            | `github` | `pretty`, `json`, `github` or `sarif`. `github` creates inline annotations on the pull request.                |
| `working-directory` | `.`      | Directory to run in, for monorepo packages.                                                                    |
| `fail-on-warnings`  | `false`  | Pass `"true"` to exit 1 on warnings too.                                                                       |
| `args`              | `""`     | Extra arguments, split on whitespace. Quotes are **not** interpreted, so a value with spaces cannot be passed. |
| `cli-version`       | `latest` | `@typedintl/cli` version for the `npx` fallback, used only when the CLI is not installed locally. Pin it.      |

### Outputs

| Output      | Description                                     |
| ----------- | ----------------------------------------------- |
| `exit-code` | The exit code of `typedintl check` (0, 1 or 2). |

### How the CLI is found

1. `./node_modules/.bin/typedintl` in the working directory, if it exists.
2. `pnpm exec typedintl`, if `pnpm` is available and a `pnpm-lock.yaml` exists.
3. Otherwise `npx --yes @typedintl/cli@<cli-version>`.

Install `@typedintl/cli` as a dev dependency so that CI uses the version your lockfile pins. The `npx` fallback downloads whatever `cli-version` names.

### Safe by construction

Inputs reach the script only through environment variables, and every expansion is quoted, so values that attackers can influence (a pull request title, a branch name passed in `args`) are never interpreted by the shell. `args` is split into words without any shell evaluation.

### No files matched

`check` exits 1 when the `include` patterns match no source files. In a monorepo, make sure `working-directory` points at the package that holds both your catalogs and your sources, or pass `args: "--allow-empty"` for a package that only holds catalogs.

```yaml
- uses: Kentakoong/typedintl@main
  with:
    working-directory: packages/web
    config: typedintl.config.json
    args: --allow-empty
```

## Code scanning with SARIF

SARIF results show up in the repository's Security tab and as pull request annotations through GitHub code scanning. The CLI prints SARIF on stdout, so call it directly and redirect the output to a file. Let the step continue on failure so that the upload still runs, and let a later step fail the job.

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

      - name: Fail if typedintl found problems
        if: steps.check.outcome == 'failure'
        run: exit 1
```

Notes:

- Exit codes pass through: 0 clean, 1 findings (or no files matched), 2 usage or config error. When the exit code is 2 the SARIF file may be empty or missing, and the upload step will report that.
- SARIF levels map from severities: `error` to `error`, `warning` to `warning`, `info` to `note`.
- Diagnostics without a file (for example a locale-level parity finding) are reported without a location.
- `github/codeql-action/upload-sarif` is a third-party action. Pin it to a commit SHA in production workflows.

## Plain CLI in a script

```yaml
- run: pnpm exec typedintl check --format github --fail-on-warnings
```

or as a package script that engineers also run locally:

```json
{
  "scripts": {
    "i18n:check": "typedintl check --fail-on-warnings"
  }
}
```

### Keep precompiled ICU messages fresh

If you ship [precompiled ICU messages](syntax.md#precompiling-icu-messages), fail the build when someone edits a catalog without re-running `typedintl compile`:

```yaml
- run: pnpm exec typedintl compile --check
```

It writes nothing and exits 1 when the generated module is missing or stale (and on invalid ICU), naming the file to regenerate. Locally, run `typedintl compile` before `build` (for example in a `prebuild` script).

## Recommended setup

1. Commit a `typedintl.config.json` so CI and local runs agree. See [CLI](cli.md#configuration).
2. Add `@typedintl/cli` to `devDependencies`.
3. Type your non-default locales with `LocaleShape` so the compiler already catches missing keys (see [Getting started](getting-started.md#type-every-other-locale-with-localeshape)), and let `typedintl check` catch what types cannot: unused keys, placeholder mismatches, call-site params for JSON catalogs, plural categories and hardcoded text.
4. Start with `warning` severities, fix the backlog, then turn on `--fail-on-warnings`.
