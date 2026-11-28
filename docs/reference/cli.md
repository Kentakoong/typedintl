# CLI

`@typedintl/cli` provides one binary, `typedintl`, with these commands:

| Command                     | Purpose                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `typedintl check`           | Validate catalogs and source code: missing and unused keys, ICU syntax, parity, hardcoded text.               |
| `typedintl compile`         | Precompile ICU messages for `typedintl/syntax/icu/runtime`, so the ICU parser stays out of your bundle.       |
| `typedintl migrate`         | Convert i18next, next-intl or plain JSON catalogs to ICU, and optionally to `as const` TypeScript modules.    |
| `typedintl export`          | Export a JSON catalog to JSON, PO or XLIFF for translation management systems.                                |
| `typedintl import`          | Import a translated PO, XLIFF or JSON file back into a JSON catalog.                                          |
| `typedintl gen`             | Project an error registry to canonical JSON, or JSON to a typed TypeScript data module.                       |
| `typedintl contract`        | Vendor an error registry with a lock (`pull`), check it for drift in CI (`check`), classify changes (`diff`). |
| `typedintl import-registry` | Convert a registry from another format (code-list schema v3) to `typedintl/errors-registry@1`.                    |

It is stateless: it reads files, prints diagnostics and exits. It needs Node.js 22.12 or newer and is ESM only. `typedintl` is a peer dependency: the CLI uses the copy installed in your project, so `compile` emits IR for the exact runtime you ship. Source code is analyzed with `oxc-parser`, so it does not need your TypeScript project to compile and it runs in parallel worker threads.

```bash
pnpm add typedintl
pnpm add -D @typedintl/cli
pnpm exec typedintl check
```

Global flags: `-v, --version`, `-h, --help` and `--allow-outside-root` (see [Trust and the project root](#trust-and-the-project-root)). Every command also accepts `-h, --help`.

`oxc-parser` hands each AST over through raw transfer where the platform supports it, which reserves about 6 GiB of virtual memory per thread. On hosts that refuse that (strict memory overcommit, low `ulimit -v`), the first failing parse is retried without raw transfer and the rest of the process does without it. Set `TYPEDINTL_NO_RAW_TRANSFER=1` to never try it; this applies to the CLI and to the build plugins.

## Exit codes

| Code | Meaning                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Success (`check` found no errors, and no warnings when `--fail-on-warnings` is set).                                                                                                                                                                                                                                                                                                                                |
| `1`  | `check` reported errors (or warnings with `--fail-on-warnings`), or **no source files matched** and `--allow-empty` was not given. `compile` found invalid ICU or an unparsable catalog, or `compile --check` found missing or stale output. `contract check` found drift, `contract diff` a forbidden change or (with `--require-bump`) a too-small bump, `contract pull` / `import-registry` an invalid registry. |
| `2`  | Usage or runtime error: unknown command or option, bad option value, invalid config file, unreadable file.                                                                                                                                                                                                                                                                                                          |

An unparsable catalog does not abort `check`: it is reported as an `invalid-catalog` error with its path and position, and the other catalogs are still checked.

## `typedintl check`

```bash
typedintl check [options]
```

| Option                  | Default                                                 | Description                                                   |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| `-c, --config <file>`   | `typedintl.config.{ts,mts,json}` or `.typedintlrc.json` | Config file.                                                  |
| `-f, --format <format>` | `pretty`                                                | `pretty`, `json`, `github` (workflow annotations) or `sarif`. |
| `--cwd <dir>`           | current directory                                       | Project root.                                                 |
| `--default-locale <l>`  | from config (`en`)                                      | Override the default locale.                                  |
| `--fail-on-warnings`    | off                                                     | Exit 1 when warnings are reported.                            |
| `--no-workers`          | off                                                     | Scan files on the main thread.                                |
| `--allow-empty`         | off                                                     | Do not fail when no source files match `include`.             |
| `--verbose`             | off                                                     | Print debug lines to stderr (worker pool use, fallbacks).     |
| `--render-errors`       | off                                                     | Render every error code in every locale (see below).          |

**No files matched is a failure.** If the `include` patterns match nothing (a typo in a glob, a wrong `--cwd`), `check` exits 1 instead of passing silently, because nothing was checked. Pass `--allow-empty` for packages that legitimately have no source files, such as a catalogs-only package. The same condition is reported as the `no-files` rule.

### Rules

Each rule has a default severity that you can override in `rules`.

| Rule                              | Default | What it reports                                                                                                                                                                                                           |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing-key`                     | error   | A key in the default locale that another locale lacks.                                                                                                                                                                    |
| `extra-key`                       | warning | A key in another locale that the default locale does not have (an orphan).                                                                                                                                                |
| `undefined-key`                   | error   | Source code uses a key that the default locale catalog does not define.                                                                                                                                                   |
| `unused-key`                      | warning | A key in the default catalog that no source file references (and no dynamic prefix covers).                                                                                                                               |
| `icu-syntax`                      | error   | A message that is not valid ICU MessageFormat (when `syntax` is `icu`).                                                                                                                                                   |
| `icu-parity`                      | error   | A translation whose placeholders or tags differ from the default locale's message.                                                                                                                                        |
| `plural-completeness`             | warning | A `plural` or `selectordinal` (or i18next `_one`/`_other` key group) that lacks a CLDR category the locale needs, such as `many` for French. An error when `other` itself is missing. A `rules` override applies to both. |
| `duplicate-value`                 | warning | Two default-locale keys with the same text, at least `duplicateMinLength` characters long. Candidates to merge.                                                                                                           |
| `missing-param`                   | error   | A `t("key", { … })`, `t("key")` or `<T id="key" params={{ … }} />` call that omits a param the default-locale message uses. See below.                                                                                    |
| `unknown-param`                   | warning | Such a call passes a param the default-locale message does not use (often a typo).                                                                                                                                        |
| `hardcoded-text`                  | warning | Human-facing text written directly in JSX or UI props instead of a catalog.                                                                                                                                               |
| `invalid-catalog`                 | error   | A catalog file that cannot be parsed (invalid JSON or TypeScript). Its messages are skipped; the rest of the run continues. A UTF-8 BOM is accepted.                                                                      |
| `no-files`                        | warning | No source files matched `include`. (Also makes the exit code 1, unless `--allow-empty`.)                                                                                                                                  |
| `error-message-missing`           | error   | With `errors.registry`: an error code (transport codes excepted) without `<namespace>.<code>.message` in a locale.                                                                                                        |
| `error-message-orphan`            | warning | With `errors.registry`: a message under the error namespace for a code that is not in the registry.                                                                                                                       |
| `error-param-undeclared`          | error   | With `errors.registry`: an error message uses a param its code does not declare.                                                                                                                                          |
| `error-param-optional-in-message` | error   | With `errors.registry`: an error message uses an optional param.                                                                                                                                                          |
| `error-param-type-mismatch`       | error   | With `errors.registry`: an error message formats a param in a way its type does not allow, e.g. `{total, number}` on `money` or `{n, plural}` on a `string`.                                                              |
| `error-enum-label-missing`        | error   | With `errors.registry`: a registry enum value without a label (`<namespace>.enums.<enum>.<value>`) in a locale.                                                                                                           |
| `error-generic-missing`           | warning | With `errors.registry`: `<namespace>.generic.client`, `.generic.server`, `.generic.network` or `<namespace>.support` is missing in a locale.                                                                              |
| `error-title-has-params`          | error   | With `errors.registry`: an error `title` or `action` uses a placeholder. They render without params (degraded problems have none).                                                                                        |
| `error-action-parity`             | error   | With `errors.registry`: an error `action` exists in a locale but not in the default locale (an action exists in every locale or in none).                                                                                 |
| `error-render-failed`             | error   | With `--render-errors`: an error message (or its title or action) throws, renders empty, keeps a `{placeholder}` or renders its own key.                                                                                  |
| `error-registry-invalid`          | error   | The configured `errors.registry` cannot be loaded or is invalid; the other error rules are skipped.                                                                                                                       |

**Rendering error messages** (`--render-errors`). With `errors.registry` configured, every code that has a message is rendered in every locale through the real runtime: `createIntl` with your catalogs and `syntax`, then `createErrorClient(registry).present()`, with a sample value for each param synthesized from its type (integer `3`, number `2.5`, string `"sample"`, the first enum value, two-item lists, `2026-09-30T16:59:59Z`, `2026-09-30`, 90 seconds, 1 MiB, `{ amountMinor: 123456, currency: "USD" }`). It catches what static checks miss, such as an apostrophe that escapes a placeholder in ICU (`'{max}'`). Findings are reported as `error-render-failed`.

The scanner recognizes calls such as `t("key")`, `t(($) => $.a.b)`, `t.list`, `t.map`, `t.match`, `t.scope("ns")`, `msg("key")`, `useTranslations("ns")` and `getTranslations("ns")`, and the same forms on any object's `t` member: `intl.t("key")`, `i18n.t("key")`, `intl.t.scope("ns")("key")`, `intl.t.list("key")`. `t.scope`, `useTranslations` and `getTranslations` establish namespace scopes that prefix later keys. Simple aliases are followed: `const translate = intl.t`, `const nav = intl.t.scope("nav")` and destructuring (`const { t } = intl`, `const { t: tr } = useI18n()`). For your own wrappers, list them in `translationFunctions`, as names (`"translate"`) or member paths (`"i18n.translate"`). It also reads `<T id="key" />` with a literal `id`. Keys built at runtime cannot be resolved; cover those with `dynamicPrefixes`.

**Call-site params** (`missing-param`, `unknown-param`). TypeScript checks params against `as const` TypeScript catalogs, but a JSON import widens every message to `string`, so it cannot. The CLI fills that gap: when a key is a literal and the params argument is absent or a plain object literal, the param names are compared with the placeholders of the default-locale message:

- ICU: every argument, including `plural`, `select` and `selectordinal` names and formatted `{n, number}` / `{d, date}` arguments, plus one renderer per tag (`<link>…</link>` needs `link`, as in the TypeScript types).
- simple: `{name}` placeholders and tags.
- i18next: `{{name}}` (also `{{- name}}` and `{{name, format}}`; `{{user.name}}` needs `user`), and `count` for keys that exist only as plural forms (`items_one`, `items_other`); params from all forms are accepted.

Calls whose params are a variable, contain a spread (`{ ...rest }`) or a computed key are skipped, as are `<T>` elements with a spread attribute. Lower or disable the rules in `rules`, e.g. `"unknown-param": "off"`.

**Hardcoded text** is reported for static text in JSX children and in the props `title`, `placeholder`, `alt`, `label`, `aria-label`, `tooltip`, `helperText` and `errorMessage`. URLs, paths, colors, CSS units, MIME types and identifier-like strings are ignored, as are test files (`*.test.*`, `*.spec.*`, `__tests__`) and the components in `ignoreComponents`. Add `// typedintl-ignore-next-line` above a line to suppress a finding.

### Configuration

Put a `typedintl.config.ts` (or `.mts`), `typedintl.config.json` or `.typedintlrc.json` in the project root; the first one found in that order is used. All keys are optional.

A `typedintl.config.ts` is the same file the app imports with `defineI18n({ config })` (see [`defineConfig`](typedintl.md#typedintlconfig)):

```ts
import { defineConfig } from "typedintl/config";

export default defineConfig({
  locales: ["en", "de"], // the first is the default unless defaultLocale is set
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  lazy: ["checkout"], // used by the app; ignored by the CLI
  include: ["src/**/*.{ts,tsx}"],
});
```

The CLI imports it with Node's built-in type stripping, so it needs Node.js 22.18 or newer and erasable TypeScript only (no `enum`, `namespace` or parameter properties). On older Node, the CLI exits with an error suggesting `typedintl.config.json`. In a JSON config, `defaultLocale` still defaults to `"en"`. (The runtime library and the CLI with a JSON config need only Node.js 22.12.)

A TypeScript `errors.registry` module is loaded the same way, with the same limits: relative imports need their extension (`./codes.ts`, not `./codes`), and TypeScript cannot be imported from `node_modules`. The CLI says so when an import fails. Otherwise point `errors.registry` at a `.json` registry (`typedintl gen errors --lang json`).

The JSON form:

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
  "translationFunctions": ["translate", "i18n.translate"],
  "duplicateSeverity": "warning",
  "duplicateMinLength": 4,
  "hardcodedSeverity": "warning",
  "failOnWarnings": false,
  "workers": true,
  "compileOut": "src/i18n/icu.compiled.ts",
  "rules": { "unused-key": "off", "extra-key": "error" }
}
```

| Key                                      | Default                                         | Description                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defaultLocale`                          | `"en"`                                          | The reference locale. Other locales are compared against it.                                                                                                                                                                                                                                                                                                                                                                                    |
| `locales`                                | discovered from catalog paths                   | Locales to expect. Add this to catch a locale whose catalog file is missing entirely.                                                                                                                                                                                                                                                                                                                                                           |
| `catalogs`                               | `["locales/**/*.{json,ts,mts,js,mjs}"]`         | A `{locale}/{namespace}` pattern (`"src/i18n/locales/{locale}/{namespace}.ts"`, `"locales/{locale}.json"`), glob patterns, or a map `{ "en": "locales/en.json", "fr": ["a.json", "b.json"] }` from locale to files. In a pattern, `{locale}` must come before `{namespace}`, and `index` files in the namespace position are excluded.                                                                                                          |
| `errors`                                 | none                                            | Error contract: `{ "registry": "contract/errors.ts", "namespace": "errors" }`. `registry` is a `.json` registry or a module exporting a `defineErrors` registry (`.ts` is imported with type stripping). With it, keys of the `namespace` section (default `"errors"`) are matched against the registry instead of the source, and the `error-*` rules run. See [Checking catalogs in CI](../guides/error-contract.md#checking-catalogs-in-ci). |
| `include`                                | `["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"]`  | Source files to scan for key usage and hardcoded text.                                                                                                                                                                                                                                                                                                                                                                                          |
| `exclude`                                | node_modules, dist, `.tsbuild`, `.d.ts`         | Globs to skip.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `syntax`                                 | `"icu"` (`"simple"` in a `typedintl.config.ts`) | `"icu"`, `"simple"` or `"i18next"`. Selects the message checks (ICU syntax and parity, or i18next plural suffixes). A TypeScript config without `syntax` is checked as `"simple"`, the syntax `defineI18n` uses without an adapter.                                                                                                                                                                                                             |
| `dynamicPrefixes`                        | `[]`                                            | Key prefixes that are used dynamically. Keys under them are never reported unused.                                                                                                                                                                                                                                                                                                                                                              |
| `ignoreUnused`                           | `[]`                                            | Keys that may stay unused: an exact key, a prefix ending in `.` or `*` (`legal.`, `emails.*`), or a glob.                                                                                                                                                                                                                                                                                                                                       |
| `allowedStrings`                         | `[]`                                            | Texts exempt from `hardcoded-text`.                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ignoreComponents`                       | `["Code", "Pre", "Icon", "Svg"]`                | JSX elements whose text content is not UI copy.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `translationFunctions`                   | `[]`                                            | Extra functions called like `t`: identifiers (`"translate"`) or member paths (`"i18n.translate"`).                                                                                                                                                                                                                                                                                                                                              |
| `duplicateSeverity`, `hardcodedSeverity` | `"warning"`                                     | `off`, `info`, `warning` or `error`.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `duplicateMinLength`                     | `4`                                             | Shortest value considered for duplicate detection.                                                                                                                                                                                                                                                                                                                                                                                              |
| `failOnWarnings`                         | `false`                                         | Same as `--fail-on-warnings`.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workers`                                | `true`                                          | `true`, `false`, or a number of worker threads. Workers are used from 500 source files up (below that, starting threads costs more than it saves); the default pool is one thread per CPU minus one, at most 8.                                                                                                                                                                                                                                 |
| `compileOut`                             | `"src/i18n/icu.compiled.ts"`                    | Output of `typedintl compile` (`.ts`, `.mts`, `.cts`, `.js` or `.mjs`).                                                                                                                                                                                                                                                                                                                                                                         |
| `rules`                                  | none                                            | Per-rule severity overrides, taking precedence over `duplicateSeverity` and `hardcodedSeverity`.                                                                                                                                                                                                                                                                                                                                                |

The file is validated (a UTF-8 BOM is accepted). An unknown severity, a wrong type or a JSON syntax error exits with code 2 and prints one line per problem:

```text
[typedintl] Invalid config typedintl.config.json: rules.unused-key: expected one of "off" | "info" | "warning" | "error"
```

Source discovery follows symlinked files and directories as long as their target stays inside the project root (symlinks pointing outside it are skipped with a warning). `node_modules`, `.git` and framework caches (`.next`, `.turbo`, `.svelte-kit`, …) are skipped at any depth; `dist`, `build`, `out` and `coverage` only directly under the project root, so `src/**/build` is still scanned.

How locales and namespaces are inferred from paths: with `locales/en.json` the locale is `en`; with `locales/en/common.json` the locale is `en` and the file contributes the namespace `common` (so its keys become `common.*`); an `index` file contributes no namespace. When `locales` is configured, any path segment that equals a configured locale is used. The map form of `catalogs` (`{ "en": "src/features/*/en.json" }`) assigns files to locales explicitly and adds no namespace. TypeScript catalogs are read statically from one file (the `default` export, else the first exported `const`; imports are not followed). `as const`, `satisfies`, parentheses, spreads of local objects, `composeCatalogs(...)`, `variableList(...)` and `errorMessages(registry)({...})` are unwrapped. See [Organizing translations](../guides/organizing-translations.md#file-layouts) for the recommended layouts.

### Trust and the project root

`typedintl check` and `typedintl compile` (and `gen errors` with a module registry) **import and run code from the project**: `typedintl.config.ts` and the `errors.registry` module. Treat running them like running `npm test`: do not run the CLI on an untrusted checkout in an environment holding secrets (CI tokens, cloud credentials), for example in a workflow triggered by pull requests from forks.

The config and the registry must resolve, through symlinks, inside the workspace root: the nearest ancestor of the project (`--cwd`, default the current directory) with a `pnpm-workspace.yaml`, a `package.json` declaring `workspaces`, or a `.git` directory or file. Outside any workspace, the boundary is the project root. So a registry in a sibling monorepo package (`../api-contract/src/errors.ts`) loads, while a path that leaves the repository, even in a JSON config or through a symlink, is refused before anything is imported. Pass `--allow-outside-root` to load such a file anyway. Modules those files import are not checked.

### Output formats

- **`pretty`** prints one line per diagnostic, `SEVERITY file:line:col (rule) message`, and a summary.
- **`json`** prints the full result: `diagnostics`, `errors`, `warnings`, `infos`, `passed` and `stats`.
- **`github`** prints GitHub Actions workflow commands (`::error file=...`), so findings become annotations on the pull request diff.
- **`sarif`** prints a SARIF 2.1.0 log for GitHub code scanning. See [CI](../tooling/ci.md).

## `typedintl compile`

```bash
typedintl compile [--out <file>] [--check] [options]
```

Parses every ICU message in the configured catalogs (all locales, same `catalogs` config as `check`) once and writes a module exporting `compiled`, the map from template to the evaluator's IR. Pass it to `createICURuntimeSyntax` from `typedintl/syntax/icu/runtime`, which formats without the ICU parser (about 8.2 KB gzip smaller). See [Precompiling ICU messages](../guides/message-syntax.md#precompiling-icu-messages).

| Option                | Default                                                 | Description                                                                             |
| --------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `-c, --config <file>` | `typedintl.config.{ts,mts,json}` or `.typedintlrc.json` | Config file. `syntax` must be `icu`.                                                    |
| `-o, --out <file>`    | `compileOut` (`src/i18n/icu.compiled.ts`)               | Output module. `.ts`/`.mts`/`.cts` is typed; `.js`/`.mjs` also gets a `.d.ts`/`.d.mts`. |
| `--check`             | off                                                     | Write nothing; exit 1 when the output is missing or differs from a fresh compile.       |
| `--cwd <dir>`         | current directory                                       | Project root.                                                                           |

Only templates that need parsing are stored (plain strings are formatted without an IR), each once, sorted, so the output is deterministic and diffs cleanly. Invalid ICU makes the command print `file:line:col` errors, write nothing and exit 1. The output starts with a "Generated by" header: commit it (or generate it before building), and exclude it from your formatter, since `--check` compares the content (ignoring CRLF/LF line endings and trailing newlines, so Git `autocrlf` checkouts pass). `--check` reports a missing output as "missing" and a different one as "stale".

The IR is produced by the `typedintl` installed in your project (the CLI's peer dependency), and the command prints which one, e.g. `Compiled 12 ICU messages -> src/i18n/icu.compiled.ts (typedintl <version>, IR v1)`. If `createICURuntimeSyntax` rejects the compiled module's version, the CLI that compiled it saw a different `typedintl` than your app: align the versions and re-run `typedintl compile`.

## Build plugins: `@typedintl/cli/vite` and `@typedintl/cli/next`

The bundler counterpart of `typedintl compile`: each catalog module gets its own precompiled IR at build time and the ICU parser leaves the bundle, with nothing generated on disk. App code keeps `icuSyntax` from `typedintl/syntax/icu`. See [Precompiling ICU messages](../guides/message-syntax.md#precompiling-icu-messages).

```ts
import { withTypedintl } from "@typedintl/cli/next"; // Next 15.5+ or 16.4+: export default withTypedintl(config)
import { typedintl } from "@typedintl/cli/vite"; // Vite 6.4+, 7.3+ or 8.4+: plugins: [typedintl()]
```

Verified with Next 15.5 and 16.4 (`next build` with webpack and with Turbopack) and Vite 6.4, 7.3 and 8.4.

| Option       | Default                                               | Description                                                                                                                                                                                              |
| ------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`       | Vite `root` / `process.cwd()`                         | Directory holding `typedintl.config.ts`, like the CLI's `--cwd`. `catalogs` and `exclude` globs are relative to it. For `next build <dir>`, pass `withTypedintl(config, { root: import.meta.dirname })`. |
| `configPath` | `typedintl.config.{ts,mts,json}`, `.typedintlrc.json` | Config file relative to `root`, like the CLI's `--config`. It needs `syntax: "icu"`; with any other syntax the plugins do nothing.                                                                       |
| `precompile` | `true` (Vitest: see below)                            | `false` keeps `typedintl/syntax/icu` (with the parser) and only checks ICU syntax in catalogs.                                                                                                           |
| `exclude`    | `[]`                                                  | Importer globs (such as `"src/admin/**"`) whose `typedintl/syntax/icu` imports keep the full parser, for code that formats messages that are not in a catalog.                                           |

| Bundler          | Catalog transform                                                                                                                                                                                    | Alias of the exact specifier `typedintl/syntax/icu`                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Vite             | `transform` hook (`enforce: "pre"`) for `.ts`/`.js` catalogs; JSON catalogs after `vite:json` (`order: "post"`). Client and SSR                                                                      | `resolveId` to `typedintl/syntax/icu/precompiled`, except for importers in `node_modules`, in the `typedintl` package, or in `exclude` |
| Next (webpack)   | `module.rules` pre-loader `@typedintl/cli/next/loader`, server and client; JSON catalogs through the same loader with `type: "javascript/auto"`                                                      | `resolve.alias["typedintl/syntax/icu$"]` (every importer); `exclude`d importers are rewritten to import the real parser                |
| Next (Turbopack) | Next 16: `turbopack.rules["*"]` with `condition: { all: [{ not: "foreign" }, ...] }`, and `rules["*.json"]` with `as: "*.js"`. Next 15 (no `condition`): one rule per catalog glob, keyed `./<glob>` | `turbopack.resolveAlias["typedintl/syntax/icu"]` (every importer); `exclude`d importers as with webpack                                |

The plugins compile with the app's own `typedintl` (resolved from `root`), so the IR always matches the runtime that reads it; a `typedintl` without precompiled-ICU support fails the build with a clear message. An invalid ICU message fails the module with `Invalid ICU message at <file>:<line>:<column>` (the Vite dev overlay shows it). A catalog that cannot be read statically produces a warning and keeps the parser for that module only; one that does not parse produces a warning too (its messages are not precompiled). Catalogs above `root` (`../` globs) are precompiled while they stay inside the workspace root (the nearest `pnpm-workspace.yaml`, `package.json` with `workspaces`, or `.git`); if a catalog the globs list cannot be precompiled (outside the workspace, or not a `.ts`/`.js`/`.json` module), the plugins warn and turn precompilation off, so its messages still format. `index` barrels matching the `catalogs` globs are precompiled too.

Under Vitest (`VITEST` set, or Vite's `mode` is `test`), the Vite plugin still precompiles catalogs but does not alias `typedintl/syntax/icu`, so unit tests that format inline messages (`createTestIntl`) keep the parser. Pass `precompile: true` to alias there too.

`withTypedintl` returns a config function (`(phase, { defaultConfig }) => Promise<NextConfig>`) and accepts a config object or function. It keeps your `webpack()` and `turbopack` settings, and merges rules you already have for the same key into an array. For other bundlers, `transformCatalogModule({ code, id, config, root })` and `transformJsonCatalog({ json, id, config, root })` from `@typedintl/cli` are the shared transforms: they return `{ code, map }` or `null`, and throw `CatalogTransformError` (with `file`, `line` and `column`).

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
| `--default-locale <l>` | config `defaultLocale`  | The locale that other `.ts` modules are typed against. |
| `--dry-run`            | off                     | Print the planned changes without writing.             |

What it converts from i18next: `{{name}}` and the unescaped `{{- name}}` become `{name}`; `{{x, number}}`, `{{d, date}}`, `{{d, time}}` and `{{d, datetime}}` become `{x, number}` / `{d, date}` / `{d, time}`, and other formats (`currency(EUR)`, custom formatters) are dropped with a warning. ICU argument names cannot contain `.` or `-`, so `{{user.name}}` becomes `{user_name}`, with a warning listing each rename (pass the new name at call sites). Plural groups: `item_one` / `item_other` key groups become one ICU `plural` message (`item: "{count, plural, one {...} other {...}}"`), using the first placeholder found as the count variable and `count` otherwise. next-intl messages are already ICU and are carried over, as are arrays and nested objects.

With `--to ts` the default locale becomes `export const en = {...} as const;` and every other locale becomes `export const fr = {...} as const satisfies LocaleShape<typeof en>;`, which gives you parity checking from the compiler. Review the output: features that have no ICU equivalent (i18next nesting `$t(...)`, context suffixes) are not converted. See [Migrating](../migrating.md).

## `typedintl export` and `import`

Round-trip catalogs through translation tools. Nested catalogs are flattened to dotted keys on export and unflattened on import. The round trip is lossless: a key that itself contains a dot (a flat catalog's `"auth.login"`) is exported as `auth\.login`, so import restores the original shape, flat or nested.

```bash
typedintl export --format po --locale fr --in locales/fr.json --out fr.po
typedintl export --format xliff --locale fr --default-locale en --source locales/en.json --in locales/fr.json --out fr.xlf
typedintl import --format po --in fr.po --out locales/fr.json
```

| Export option          | Default                | Description                                          |
| ---------------------- | ---------------------- | ---------------------------------------------------- |
| `--in <file>`          | required               | Catalog JSON to export.                              |
| `-f, --format`         | `po`                   | `json`, `po` or `xliff`.                             |
| `-l, --locale`         | config `defaultLocale` | Locale of the catalog.                               |
| `--default-locale <l>` | config `defaultLocale` | Source locale written into XLIFF.                    |
| `--source <file>`      | none                   | Source-language catalog JSON, for reference strings. |
| `--out <file>`         | stdout                 | Write to a file.                                     |

| Import option  | Default  | Description                                               |
| -------------- | -------- | --------------------------------------------------------- |
| `--in <file>`  | required | PO, XLIFF or JSON file to import.                         |
| `-f, --format` | `po`     | `json`, `po` or `xliff`.                                  |
| `--flat`       | off      | Output flat dotted keys instead of restoring the nesting. |
| `--out <file>` | stdout   | Write to a file.                                          |

The workflow around these two commands is described in [Working with translators](../guides/organizing-translations.md#working-with-translators). PO output is escaped (a newline in a message cannot start a new PO entry), and XLIFF is built and parsed with a real XML library.

## `typedintl gen errors`

```bash
typedintl gen errors --lang <ts|json|go|py> --registry <file> [--out <file>] [--public] [options]
```

Projects an [error registry](../guides/error-contract.md) (schema `typedintl/errors-registry@1`). The registry is validated first; on issues the command prints one `<file>: <path>: <problem>` line per issue, writes nothing and exits 1.

- `--lang json` writes the canonical projection (sorted keys, defaults filled in, transport codes included), for other repositories and languages, or to serve at `/.well-known/errors.registry.json`.
- `--lang ts` turns a JSON registry into `export const apiErrors = defineErrors({ ... } as const)`, a data module with literal types, for projects where another language owns the registry. It contains no switches or per-code functions.
- `--lang go` writes a Go package: `--out` gets the code from the registry (`Code` constants, enum types, one params struct per code, `New<Code>` and `Field<Code>` constructors, `Registry`), and the same directory gets the static runtime `problem.go` (`Problem`, `FieldError`, wire types, `WriteProblem`) plus `problem_strict.go` and `problem_release.go`. The output is gofmt-clean and uses the standard library only. See [Go backends](../integrations/go.md).
- `--lang py` writes one stdlib-only module for Python 3.11+: `Literal` codes and enums, a `TypedDict` per code, keyword-only constructors, `Problem`, `FieldError` and `problem_response`. See [Python backends](../integrations/python.md).

The Go, Python and TypeScript headers name the contract and its contract hash (`registryHash`, the `sha256` a `contract pull` lock records). Every registry string reaches the generated code as an escaped string literal or a single-line comment with control and bidi characters removed, so a title or description cannot inject code.

| Option              | Default                   | Description                                                                                       |
| ------------------- | ------------------------- | ------------------------------------------------------------------------------------------------- |
| `--lang <lang>`     | required                  | `ts`, `json`, `go` or `py`.                                                                       |
| `--registry <file>` | required                  | A `.json` registry, or a module (`.ts`, `.mts`, `.js`, `.mjs`) exporting one from `defineErrors`. |
| `--out <file>`      | stdout                    | Write to a file. Required for `--lang go`, whose runtime files go next to it.                     |
| `--public`          | off                       | Strip descriptions, owners, extensions and codes marked `"visibility": "internal"`.               |
| `--name <id>`       | `apiErrors`               | Name of the generated constant (`--lang ts`).                                                     |
| `--package <name>`  | `apierrors`               | Go package name (`--lang go`).                                                                    |
| `--export <name>`   | the first registry export | Export to read from a module registry.                                                            |
| `--cwd <dir>`       | current directory         | Project root.                                                                                     |

```bash
typedintl gen errors --lang json --public --registry src/contract/errors.ts --out public/errors.registry.json
typedintl gen errors --lang ts --registry errors.registry.json --out src/errors.registry.ts
typedintl gen errors --lang go --package apierrors --registry errors.registry.json --out internal/apierrors/errors_gen.go
typedintl gen errors --lang py --registry errors.registry.json --out app/api_errors.py
```

## `typedintl contract`

```bash
typedintl contract pull [--from <src>] [--out <file>] [--lock <file>] [--gen <lang>:<file>]
typedintl contract check [--out <file>] [--lock <file>] [--against <src>] [--format <format>]
typedintl contract diff <old> <new> [--require-bump] [--format <format>]
```

Keeps a copy of another repository's [error registry](../guides/error-contract.md#sharing-the-contract) in sync. A source (`--from`, `--against`, and the two `diff` arguments) is one of:

- a path: a `.json` registry is copied byte for byte; a module registry (`.ts`, `.mts`, `.js`, `.mjs`) is written as its canonical projection. Paths resolve inside the workspace root unless `--allow-outside-root` is given.
- an `https://` URL, for example a backend's `/.well-known/errors.registry.json`. Redirects are followed only to `https`, the body is limited to 10 MB, a request times out after 30 seconds, and URLs with credentials are refused (they would end up in the lock).
- `git+https://<host>/<repo>.git#<path>` or `#<ref>:<path>` (a branch or tag). The file is read from a shallow, sparse clone into a temporary directory, so `git` must be on the `PATH`; private repositories use your git credential helper.

**`pull`** reads the source, validates it (nothing is written when it has issues; exit 1), writes it to `--out`, generates every `--gen` target from it (`ts:<file>` runs `gen errors --lang ts`, `json:<file>` `--lang json`, `go:<file>[,package=<name>]` `--lang go --out <file>` with the package name (default `apierrors`), `py:<file>` `--lang py`) and writes the lock. Without `--from`, it pulls again from the lock's `source`.

```json title="errors.registry.lock.json"
{
  "source": "git+https://github.com/acme/api.git#contract/errors.registry.json",
  "name": "shop-api",
  "version": "1.3.0",
  "sha256": "9f2c…",
  "targets": [{ "lang": "ts", "out": "src/errors.registry.ts" }],
  "generated": { "src/errors.registry.ts": "sha256:4b1a…" }
}
```

`sha256` is the contract hash (`registryHash`): the canonical JSON of the registry (sorted keys, defaults filled in) without documentation: `title`, `description` (at every depth), domain `owner` and `extensions`. Generated Go, Python and TypeScript headers carry the same hash. `targets` records each `--gen` target (`lang`, `out`, Go `package`). `generated` holds the SHA-256 of each generated file, including the Go runtime files (`problem.go`, `problem_strict.go`, `problem_release.go`) written next to a `go:` target.

Every write (here and in every other command) goes to a temporary file that is renamed over the target. A target that is a symlink, or that resolves outside the workspace root through a symlinked directory, is refused before anything is written.

**`check`** exits 1 when the vendored registry is missing or invalid, its hash or `name@version` differs from the lock, a file one of the lock's `targets` generates (runtime files included) is missing, stale (regenerating the target from the vendored registry gives different output) or edited, the lock's `generated` list leaves out a file the targets produce or lists one they do not, or the source's contract hash differs from the vendored copy; the changes are then listed with their class. Documentation-only differences from the source do not fail: they are printed as information. The source is `--against <src>` or, when that is omitted, the lock's `source` if it is a local path that exists. A URL or `git+https` source is never fetched implicitly: pass it with `--against` to compare with it.

**`diff`** classifies every change from `<old>` to `<new>` as `patch`, `minor`, `major` or `forbidden` (the [compatibility table](../guides/error-contract.md#versioning)). It exits 1 on a forbidden change and, with `--require-bump`, when `<new>`'s `version` bump is smaller than the strictest change. Before 1.0.0, a minor bump covers major changes and a patch bump covers minor ones.

| Option                | Default                     | Description                                                                                                       |
| --------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `--from <src>`        | the lock's `source`         | Source to pull (`pull`).                                                                                          |
| `--out <file>`        | `errors.registry.json`      | Vendored registry (`pull`, `check`).                                                                              |
| `--lock <file>`       | `errors.registry.lock.json` | Lock file (`pull`, `check`).                                                                                      |
| `--gen <lang>:<file>` | none                        | Generate `ts`, `json`, `go` (`go:<file>,package=<name>`) or `py` from the vendored registry; repeatable (`pull`). |
| `--against <src>`     | the lock's local `source`   | Compare the vendored registry with a source (`check`). URLs are only fetched when passed here.                    |
| `--require-bump`      | off                         | Enforce the version bump (`diff`).                                                                                |
| `-f, --format <f>`    | `pretty`                    | `pretty`, `json` or `github` (workflow annotations).                                                              |
| `--cwd <dir>`         | current directory           | Project root.                                                                                                     |

```bash
typedintl contract pull --from https://api.example.com/.well-known/errors.registry.json --gen ts:src/errors.registry.ts
typedintl contract pull --from ../api/errors.registry.json --gen go:internal/apierrors/errors_gen.go,package=apierrors
typedintl contract check --format github
typedintl contract check --against https://api.example.com/.well-known/errors.registry.json
git show origin/main:errors.registry.json > base.registry.json
typedintl contract diff base.registry.json errors.registry.json --require-bump
```

## `typedintl import-registry`

```bash
typedintl import-registry --from <code-list-v3|typedintl> <file> [--out <file>] [--name <name>] [--contract-version <v>]
```

Converts a registry to the canonical `typedintl/errors-registry@1` JSON and validates it; on issues it prints them, writes nothing and exits 1. `--from typedintl` normalizes a typedintl registry (JSON or module). `--from code-list-v3` maps code-list's schema v3 `registry.public.json`, see [Adopting a code-list registry](../guides/error-contract.md#adopting-a-code-list-v3-registry).

| Option                   | Default                  | Description                                                       |
| ------------------------ | ------------------------ | ----------------------------------------------------------------- |
| `--from <format>`        | required                 | `code-list-v3` or `typedintl`.                                        |
| `--out <file>`           | `errors.registry.json`   | Output file.                                                      |
| `--name <name>`          | the file's name, `code-list` | Contract `name` (code-list files have none).                          |
| `--contract-version <v>` | `1.0.0`                  | Contract `version`. code-list's `"version": 3` is the schema version. |
| `--cwd <dir>`            | current directory        | Project root.                                                     |

## Programmatic use

`@typedintl/cli` also exports its building blocks (`checkProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `formatDiagnostics`, `parseCliConfig`, `runCli` and the `SourceProvider` interface), which makes it possible to run the checker against an in-memory file set in tests. The binary is the supported interface.
