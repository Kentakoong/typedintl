import path from "node:path";
import { parseArgs } from "node:util";
import type { CheckRunOptions, KeyReference } from "./check/checker.js";
import type { MigrateLayout, MigrateSource, MigrateTarget } from "./convert/migrate.js";
import type { TmsFormat } from "./convert/tms.js";
// Command modules are imported on demand: `--version`, `--help` and each command load only what
// they use (the scanner, ICU parser, zod and XML tooling are slow to load).
import type { CliConfig, CliConfigInput } from "./project/config.js";
import { createDiskSourceProvider } from "./project/source-provider.js";
import { escapeControls as shown, trimEndOf } from "./terminal-text.js";
import type { CheckResult, DiagnosticFormat, SourceProvider } from "./types.js";
import { TYPEDINTL_CLI_VERSION } from "./version.js";

/** Output sinks and file access for {@link runCli}; override them to run the CLI in-process. */
export interface CliIo {
  /** Receives normal output (reports, help, version). */
  readonly stdout: (message: string) => void;
  /** Receives errors and usage problems. */
  readonly stderr: (message: string) => void;
  /** Creates the `SourceProvider` for `--cwd` (defaults to a disk provider). */
  readonly createProvider?: ((cwd?: string) => SourceProvider) | undefined;
}

const HELP_TEXT = `typedintl v${TYPEDINTL_CLI_VERSION}

Usage:
  typedintl check [--workspace] [--strict] [options]
  typedintl explain [options]
  typedintl migrate --from <i18next|next-intl|json> (--out <dir> | --in-place | --dry-run) [options]
  typedintl migrate --to namespaces [--workspace] [--dry-run] [options]
  typedintl export [--format <json|po|xliff>] [--locale <loc>] [--in <file>] [--source <file>] [--out <file>]
  typedintl import --in <file> [--format <json|po|xliff>] [--locale <loc>] [--out <file>] [--flat] [--include-fuzzy] [--source-fallback] [--base <ref>[:<path>] [--prune] [--on-conflict <fail|ours|theirs>]]
  typedintl gen errors --lang <ts|json|go|py> --registry <file> [--out <file>] [--public] [--check]
  typedintl contract pull [--from <path|https URL|git+https URL|repo#ref:path>] [--from-format <auto|typedintl|code-list-v3>] [--gen <ts|json|go|py>:<file>] [--keep-source <file>] [--contract-version <semver|derived>] [--frozen] [--expect-sha256 <hex>]
  typedintl contract check [--against <path|URL>] [--from-format <auto|typedintl|code-list-v3>] [--format <pretty|json|github>] [--path-prefix <dir>]
  typedintl contract diff <old> <new> [--require-bump] [--format <pretty|json|github>]
  typedintl import-registry --from <code-list-v3|typedintl> <file> [--out <file>]

Global options:
  -v, --version          Print CLI version
  -h, --help             Print help
  --allow-outside-root   Load a config or errors.registry module that resolves outside the
                         workspace (or project) root (the CLI imports and runs those modules)
`;

const CHECK_HELP = `Usage: typedintl check [--workspace] [--strict] [options]

Validate catalogs and source code (missing/unused keys, ICU syntax, parity, hardcoded text).

Options:
  -c, --config <file>       Config file (default: typedintl.config.{ts,mts,json} or .typedintlrc.json)
  -w, --workspace           Check every workspace package (pnpm-workspace.yaml or package.json
                            "workspaces") that has a typedintl config, each with its own config,
                            and report one result with paths relative to --cwd
  -f, --format <format>     Output format: pretty | json | github | sarif (default: pretty)
      --cwd <dir>           Project root (default: current directory)
      --default-locale <l>  Override the default locale from config
      --fail-on-warnings    Exit 1 when warnings are reported
      --strict              Report dynamic-key, key-types-unread, hardcoded-text,
                            hardcoded-zod-message and translator-escape as errors (config
                            "rules" entries still win)
      --no-workers          Scan files on the main thread
      --no-key-types        Do not read TypeScript types to resolve keys built from variables
      --allow-empty         Do not fail when no source files match the include patterns
      --verbose             Print debug lines (worker pool, fallbacks) to stderr
      --render-errors       Render every error code in every locale with sample params
                            (needs errors.registry in the config)
      --files <path...>     Report only the findings in these files (relative to --cwd, or
                            absolute), and fail only on them: for a git hook. The whole project
                            is still read. A catalog also reports its namespace's files in the
                            other languages and the sources that read the namespace; a source
                            file also reports the catalogs of the namespaces it reads (a key it
                            stopped reading is unused), or every catalog of its project when it
                            reads no key. Catalogs that other packages load count for each of
                            them. A catalog path that no longer exists counts as one. A directory names its files. A path that matches
                            nothing, or lies outside the project, is warned about. Findings
                            that name no file (project-level) are left out; per-locale
                            "catalogs" maps are matched by listed files only. Pass the paths
                            after the flag, or repeat it.
      --catalogs-only       Check only the catalogs (parity, ICU syntax, plurals, duplicates):
                            scan no source file, and turn off the rules that read sources
      --report-file <file>  Also write the report to this file, as printed to stdout (no colors),
                            whether the check passes or fails
      --print-inputs[=turbo]
                            Print the globs the check reads, one per line (or a JSON list with
                            --format json), and exit without checking: the config files and the
                            configs they extend, the files the registries and the customRules
                            module import, the tsconfig files and what they extend or reference,
                            package.json, the workspace root's package.json and
                            pnpm-workspace.yaml, the catalogs, the sources, then the excluded
                            globs as "!" entries. Paths are relative to --cwd (to the workspace
                            root with --workspace). Without --workspace, the packages this
                            project depends on follow, as ../../packages/<name>/... With
                            =turbo, print them as the entries of a turbo.json task's
                            "inputs" ($TURBO_ROOT$/... outside the project)
      --path-prefix <dir>   Prefix github/sarif paths with <dir>, the project root relative to the
                            repository root (default: from GITHUB_WORKSPACE when set, else none)
  -h, --help                Print this help

Config files may "extends" other configs (a path, or a package's file), and "requiredLocales" is
a floor the extending config's "locales" may add to but not drop.

Config defaults differ by file type: JSON configs default to syntax "icu" and defaultLocale "en";
TypeScript/JavaScript configs (defineI18n) default to syntax "simple" and their first locale.

Example:
  typedintl check --format github --fail-on-warnings
  typedintl check --cwd apps/web --format sarif --path-prefix apps/web
`;

const MIGRATE_HELP = `Usage: typedintl migrate --from <i18next|next-intl|json> (--out <dir> | --in-place | --dry-run) [options]
       typedintl migrate --to namespaces [--workspace] [--dry-run] [options]

Convert JSON catalogs to TypeScript namespace modules in ICU message syntax (or, with --to icu, to
ICU JSON). Pass --out to write a copy, or --in-place to write next to the inputs (with --to icu
that OVERWRITES the input JSON).

i18next: {{var}} becomes {var}; key_one/key_other become {count, plural, ...} under "key";
key_ordinal_* becomes {count, selectordinal, ...}; key_male/key_female next to "key" become
{context, select, ...}; literal ', {, } and # are escaped. Every result is checked with the ICU
parser; $t() nesting and anything lossy is reported as a warning.

Options:
      --from <source>       Source format: i18next | next-intl | json (required)
      --to <target>         Output: ts | icu (default: ts)
      --in <path>           Input .json file or directory (default: locales/**/*.json)
      --out <dir>           Output directory; paths below the input directory are kept
                            (locales/en/common.json -> <dir>/en/common.json)
      --in-place            Write next to the inputs instead (--to icu rewrites them)
      --default-locale <l>  Default locale (default: config defaultLocale, else en)
      --layout <layout>     auto | locale-first | namespace-first (default: auto)
      --force               Overwrite outputs that exist (default: skip them, with a warning;
                            --to icu --in-place still rewrites its inputs)
      --dry-run             Print planned changes without writing files
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

--to ts writes one language file per namespace and locale: the default locale's
export default defineMessages({ ... }), the others' { ... } satisfies TranslationOf<typeof ns>.
locales/{lng}/{ns}.json becomes locales/{lng}/{ns}.ts; in the namespace-first layout
(locales/pages/auth/{lng}.json, picked per file by auto when the file name is a locale and the
first folder is not) the folders are the namespace (pages.auth); a whole-locale file
locales/{lng}.json becomes locales/{lng}/<key>.ts for each top-level object (its top-level
messages go to the namespace "common"). Where the config's catalogs pattern names a namespace at an
output, that one is used; otherwise migrate prints the catalogs pattern and the package.json
imports entry to set. Two inputs that map to the same output file (in any case) are an error, and
so is a file whose name or folder names no locale. Delete the JSON inputs once the check passes.

--to namespaces edits the app's source once, in place, from string namespaces (0.3) to namespace
values (0.4). Each project's package.json gets "imports": {"#locales/*": ...} (the catalogs
pattern at the default locale), and a package whose namespaces another imports gets
"exports": {"./locales/*": ...}. The default locale's language files default-export
defineMessages({ ... }), the others { ... } satisfies TranslationOf<typeof ns>
(JSON catalogs of a {namespace} pattern become .ts files; the forms swap when the default locale
changed).
useTranslations("a.b") becomes useTranslations(a, "b") with import a from "#locales/a" (t.scope
of the root translator, loadNamespace, getTranslations, preload lists, the config's
translationHooks and their aliases alike; formErrors<...>() becomes formErrors(a, "b")), and
imports of default-locale files follow. Every script file below a project is converted once, tests
its config excludes too. defineI18n loses messages and load (its options go to namespaces()), and
removed config keys, barrels, splitCatalog indexes and word grouping in the bundler config go;
ignoreUnused ids of a mounted package become package-qualified. namespacePreloadLinks in a route's
head() gets the page's route ids. The packages whose catalogs the app mounts are converted under
their own config. What it cannot resolve (dynamic namespaces, msg() and <T id> keys, unresolved aliases) is
reported as file:line and left as it is. A second run changes nothing.

  -c, --config <file>       Config file (--to namespaces)
  -w, --workspace           Every workspace package with a typedintl config (--to namespaces)

Example:
  typedintl migrate --from i18next --in public/locales --out src/locales --dry-run
  typedintl migrate --from i18next --to icu --in locales --out locales-icu --dry-run
  typedintl migrate --to namespaces --dry-run
`;

const EXPORT_HELP = `Usage: typedintl export [options]

Export a locale's words for translation management systems.

Without --in, the words are the project's catalog modules of --locale (every namespace, its keys
below the namespace: checkout.title), and the default locale's are the source. A declared locale
with no files yet exports the source keys untranslated. Values that cannot be read without running
the module (a spread of an import, a call) are left out, with a warning.

Options:
      --in <file>           One catalog to export instead: a language file (.ts, .js) or JSON
  -f, --format <format>     json | po | xliff (default: from the extension of --out, else po)
  -l, --locale <locale>     Locale to export (default: config defaultLocale, else en)
      --default-locale <l>  Source locale for XLIFF (default: config defaultLocale, else en)
      --source <file>       Source-language catalog (.ts, .js or JSON): reference strings, and its
                            keys the catalog lacks are exported untranslated (PO msgstr "", XLIFF
                            <target state="needs-translation">). Default without --in: the
                            project's default locale
      --out <file>          Write to a file instead of stdout
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl export --format po --locale fr --out fr.po
  typedintl export --format xliff --in src/locales/fr/checkout.ts --source src/locales/en/checkout.ts
`;

const IMPORT_HELP = `Usage: typedintl import --in <file> [options]

Import a translated PO/XLIFF/JSON file back into the project's language files, or into JSON.

With --locale, each namespace's words are merged into its language file of that locale, key by
key: the string literals of the keys that changed are replaced and missing keys are added; keys the
import lacks, comments and formatting stay. A file it cannot merge into (a changed key that is no
literal, a syntax error) stops the import before anything is written. A missing file is created
where the config's catalogs pattern puts it, as \`{ ... } satisfies TranslationOf<typeof ns>\`.
With --out <file.ts>, only that language file is written. Otherwise the words are printed as JSON,
or written to --out <file.json>. Importing nothing is an error. A file that names its language (PO
"Language:", XLIFF target-language) must name the locale written into: --locale, or the locale of
the --out language file.

Options:
      --in <file>           File to import (required)
  -f, --format <format>     json | po | xliff (default: from the extension of --in: .po, .xliff,
                            .xlf or .json)
  -l, --locale <locale>     Write the language files of this locale
      --out <file>          A language file (.ts, .js) or a JSON file to write
      --flat                Keep dotted keys instead of unflattening to nested objects (JSON only)
      --include-fuzzy       Import PO "#, fuzzy" and XLIFF needs-review-* entries as translated
      --source-fallback     Fill untranslated entries with their source text (XLIFF <source>,
                            PO "#. source:" comment) instead of leaving them out
      --base <ref>[:<path>] Import only the keys --in changed since this git revision, against the
                            language files (a three-way comparison). <path> names the copy at the
                            revision, from the repository root (needed for an --in outside it)
      --prune               With --base, also remove the keys --in held at that revision and lacks
      --on-conflict <how>   A key both the language files (edited, deleted or retyped) and --in
                            changed since the revision: fail (default: stop, write nothing), ours
                            (keep the language files' version) or theirs (take --in's). A list
                            is one value
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Untranslated entries (PO msgstr "", XLIFF units with no or an empty <target>, or state new /
needs-translation) and fuzzy entries are left out and reported, so missing translations stay
visible to "typedintl check" and the runtime's fallback locale.

Example:
  typedintl import --format po --in fr.po --locale fr
`;

const GEN_HELP = `Usage: typedintl gen errors --lang <ts|json|go|py> --registry <file> [options]

Project an error registry (typedintl/errors-registry@1). The registry is validated first.

Options:
      --lang <lang>         ts: a compact "as const" data module wrapped in defineErrors (for
                            JSON-first projects; defaults and documentation left out); json: the
                            canonical sorted projection; go: a Go package (typed params,
                            constructors, Registry, plus problem.go and its build-tagged checks
                            next to --out); py: one stdlib-only Python module (required)
      --registry <file>     Registry: .json, or a module exporting a defineErrors registry (required)
      --out <file>          Write to a file instead of stdout (required for --lang go)
      --public              Strip descriptions, owners, extensions and internal codes
      --no-titles           Leave each code's title out of --lang ts (a title is the fallback
                            message of a code without a catalog entry, and what a TypeScript
                            server sends as the problem title)
      --check               Write nothing; exit 1 when --out (or a Go runtime file next to it) is
                            missing or differs from what would be generated (CI)
      --name <identifier>   Constant name for --lang ts (default: apiErrors)
      --package <name>      Go package name for --lang go (default: apierrors)
      --runtime <mode>      --lang go and py. full (default): also the problem runtime
                            (Problem, FieldError, WriteProblem / problem_response) and the
                            New<Code> / Field<Code> constructors. none: the contract data only
                            (constants, enums, params types, Registry with Meta and ParamSpec,
                            ContractName, ContractVersion, TypeBase, ContractHeader), in one
                            file, for a service that writes problems itself
      --code-type <name>    --lang go --runtime none: an existing string type of the package
                            to type the code constants and Registry keys with (no Code type is
                            generated), e.g. Code when the package declares its own
      --params <mode>       --lang go --runtime none. full (default): a params struct per code
                            with params. none: no params structs and no param types (DateTime,
                            Money, ...), for a package with params types of its own
      --go-type <t>=<Go>    --lang go --runtime none: the Go type of the params struct fields of
                            a registry param type (repeatable, or comma-separated), e.g.
                            datetime=time.Time,money=example.com/acme/types.MoneyMinor; an import
                            path is imported, and the mapped param type is not generated. Not
                            with the full runtime: its problem writer sends typedintl's own types
      --export <name>       Export to read from a module registry (default: the first registry)
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl gen errors --lang ts --registry errors.registry.json --out src/errors.registry.ts
  typedintl gen errors --lang json --public --registry src/contract/errors.ts --out public/errors.registry.json
  typedintl gen errors --lang go --package apierrors --registry errors.registry.json --out internal/apierrors/errors_gen.go
  typedintl gen errors --lang py --registry errors.registry.json --out app/api_errors.py
  typedintl gen errors --lang go --registry errors.registry.json --out internal/apierrors/errors_gen.go --check
  typedintl gen errors --lang go --runtime none --code-type Code --package apierr --registry errors.registry.json --out internal/apierr/contract_gen.go
  typedintl gen errors --lang go --runtime none --go-type datetime=time.Time,duration_seconds=time.Duration --registry errors.registry.json --out internal/apierr/contract_gen.go
`;

const CONTRACT_HELP = `Usage: typedintl contract <pull|check|diff> [options]

Share an error registry across repositories: vendor it with a lock, check it for drift in CI and
classify changes between versions.

  typedintl contract pull [--from <src>] [--out <file>] [--lock <file>] [--gen <lang>:<file>]
    Copy (path) or fetch the registry, validate it, write it to --out, generate --gen files from
    it and write the lock. Sources: a path; an https:// URL; git+https://host/repo.git#[ref:]path
    (ref: a branch, a tag or a full commit SHA; needs git); or a local checkout,
    <repo path>#[ref:]path, read from the commit (never the working tree; outside the workspace
    root only with --allow-outside-root) and recorded as its https origin at that commit.
    --from defaults to the lock's source. The lock records the commit a git source
    resolved to, the SHA-256 of the source file (sourceSha256), of the vendored file (fileSha256)
    and of the contract (sha256), and the hash of every generated file. A code-list v3 registry
    (schema "version": 3, codes as a list) is converted first (see --from-format): only its own
    codes, enum values in its order, its other fields in extensions["x-code-list"]; without
    contractVersion its version is derived from the changes since the vendored copy, or set with
    --contract-version, which the lock keeps for later pulls (--contract-version derived drops
    it). --keep-source also vendors the source file byte for byte. In CI, --frozen
    (the lock's commit and hashes) or --expect-sha256 pins the registry: one that differs is
    refused and nothing is written.

  typedintl contract check [--out <file>] [--lock <file>] [--against <src>] [--format <f>]
    CI: exit 1 when --out (or the --keep-source file) differs from its hash in the lock by any
    byte, generated files are missing or stale, or the source would vendor another file (the
    changes are classified). --against defaults to the lock's source when it is a local path
    that exists; URLs and checkouts are only read with --against.

  typedintl contract diff <old> <new> [--require-bump] [--format <f>]
    Classify every change (patch | minor | major | forbidden), extensions field by field. Exit 1
    on forbidden changes and, with --require-bump, when the version bump of <new> is smaller than
    the changes (or, for a code list without contractVersion, on any change).

Each subcommand refuses options it does not read. pull: --from --out --lock --gen --keep-source
--contract-version --frozen --expect-sha256 --from-format. check: --out --lock --against --format
--from-format --path-prefix. diff: --require-bump --format --from-format. All take --cwd.

Options:
      --from <src>          Source: a path (.json or a registry module), https://, git+https:// or
                            a local checkout, <repo path>#[ref:]path
      --out <file>          Vendored registry (default: errors.registry.json)
      --lock <file>         Lock file (default: errors.registry.lock.json)
      --gen <lang>:<file>   Generate from the vendored registry (repeatable):
                            ts:<file>[,no-titles], json:<file>, go:<file>[,package=<name>]
                            (default package apierrors) or py:<file>; runtime=none on go and py
                            and code-type=<Name> on go, as in "gen errors --runtime none
                            --code-type <Name>": go:<file>,package=apierr,runtime=none,code-type=Code
      --against <src>       Compare the vendored registry with this source (check; default: the
                            lock's source when it is a local path)
      --keep-source <file>  Also vendor the source file byte for byte at <file> (pull)
      --contract-version <v>  Version of a converted code list, over its own contractVersion (pull;
                            kept in the lock for later pulls; "derived" drops it: the source's
                            own, else derived from the changes since the vendored copy)
      --frozen              Refuse a source whose commit or hashes differ from the lock's (pull)
      --expect-sha256 <hex> Refuse a registry whose hash is not <hex> (pull; the lock's sha256)
      --from-format <f>     Format of --from, --against and the diff inputs: auto | typedintl |
                            code-list-v3 (default: auto, which converts a code-list v3 registry,
                            detected by its numeric "version": 3, like import-registry does)
      --require-bump        Fail when the version bump is smaller than the changes (diff)
  -f, --format <format>     pretty | json | github (default: pretty)
      --path-prefix <dir>   Prefix github paths with <dir>, the project root relative to the
                            repository root (default: from GITHUB_WORKSPACE when set, else none)
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl contract pull --from git+https://github.com/acme/api.git#contract/errors.registry.json --gen ts:src/errors.registry.ts
  typedintl contract check --format github
  typedintl contract pull --from git+https://github.com/acme/api.git#contracts/registry.public.json --from-format code-list-v3
  typedintl contract pull --from ../api#main:contracts/registry.public.json --keep-source vendor/registry.public.json
  typedintl contract diff base/errors.registry.json errors.registry.json --require-bump
`;

const IMPORT_REGISTRY_HELP = `Usage: typedintl import-registry --from <code-list-v3|typedintl> <file> [options]

Convert an error registry to the canonical typedintl/errors-registry@1 JSON. code-list-v3 maps
a registry with a numeric schema "version": 3 whose codes are a list of { code, ... } (origin
"auth" becomes "server"; legacy numeric codes, details and original origins, unknown param types
such as "uuid" (imported as "string") are kept in extensions["x-code-list"], and every other
field of a code in that code's own "x-code-list" vendor field). The result is validated before it
is written. contract pull / check / diff read code-list v3 registries directly too
(--from-format).

Options:
      --from <format>       code-list-v3 | typedintl (required)
      --out <file>          Output (default: errors.registry.json)
      --name <name>         Contract name (default: the registry's "name" field, else "errors")
      --contract-version <v>
                            Contract semver (default: the registry's "contractVersion" or
                            "registryVersion" field, else 1.0.0 with a warning). A code-list
                            registry's "version" is its schema version, so without either every import is
                            1.0.0 and "contract diff --require-bump" cannot see a bump: pass it
      --type-base <uri>     Problem type prefix, e.g. https://errors.example.com/ (default: the
                            registry's "typeBase" field; a code list has none)
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl import-registry --from code-list-v3 contracts/registry.public.json --name errors --contract-version 3.0.0
  typedintl import-registry --from code-list-v3 contracts/registry.public.json --type-base https://errors.example.com/
`;

const EXPLAIN_HELP = `Usage: typedintl explain [options]

Print the call contract of every message key as JSON:
{ defaultLocale, locales, keys: { key: { params, tags } } }. The params and tags are those of the
default locale's message (a key only another locale has uses that one). A script reads it instead of
parsing the catalogs.

Options:
  -c, --config <file>       Config file (default: typedintl.config.{ts,mts,json} or .typedintlrc.json)
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl explain > contract.json
`;

const COMMAND_HELP: Readonly<Record<string, string>> = {
  explain: EXPLAIN_HELP,
  check: CHECK_HELP,
  migrate: MIGRATE_HELP,
  export: EXPORT_HELP,
  import: IMPORT_HELP,
  gen: GEN_HELP,
  contract: CONTRACT_HELP,
  "import-registry": IMPORT_REGISTRY_HELP,
};

const ERROR_PREFIX = "[typedintl]";
const UNKNOWN_OPTION_RE = /Unknown option '([^']+)'/u;
const MISSING_VALUE_RE = /Option '([^']+)' argument missing/u;

function isDiagnosticFormat(value: string | undefined): value is DiagnosticFormat {
  return value === "pretty" || value === "json" || value === "github" || value === "sarif";
}

function isMigrateSource(value: string | undefined): value is MigrateSource {
  return value === "i18next" || value === "next-intl" || value === "json";
}

function isMigrateTarget(value: string | undefined): value is MigrateTarget {
  return value === "icu" || value === "ts";
}

function isMigrateLayout(value: string): value is MigrateLayout {
  return value === "auto" || value === "locale-first" || value === "namespace-first";
}

function isGenErrorsLang(value: string | undefined): value is "ts" | "json" | "go" | "py" {
  return value === "ts" || value === "json" || value === "go" || value === "py";
}

function isTmsFormat(value: string | undefined): value is TmsFormat {
  return value === "json" || value === "po" || value === "xliff";
}

/** The exchange format a file's extension names: `.po`/`.pot`, `.xliff`/`.xlf` or `.json`. */
function tmsFormatOf(file: string | undefined): TmsFormat | undefined {
  const extension = /\.([^./\\]+)$/u.exec(file ?? "")?.[1]?.toLowerCase();
  if (extension === "po" || extension === "pot") return "po";
  if (extension === "xliff" || extension === "xlf") return "xliff";
  return extension === "json" ? "json" : undefined;
}

/** Two locale tags name one locale: `pt_BR`, `pt-br` and `PT-BR` all do. */
const sameLocale = (one: string, other: string): boolean =>
  one.replaceAll("_", "-").toLowerCase() === other.replaceAll("_", "-").toLowerCase();

/** The script a locale tag is written in, named or implied by its language and region. */
const scriptOf = (tag: string): string | undefined =>
  new Intl.Locale(tag.replaceAll("_", "-")).maximize().script?.toLowerCase();

/**
 * The imported file's declared locale fits the target when they are the same locale, or the target
 * names only a language (`de`) and the file declares a region of it (`de_DE`, `de-AT`) that is
 * written in the same script (`zh_TW` is not a `zh`).
 */
const declaredFits = (declared: string, target: string): boolean => {
  if (sameLocale(declared, target)) return true;
  if (/[-_]/u.test(target)) return false;
  const language = declared.split(/[-_]/u)[0] ?? declared;
  if (!sameLocale(language, target)) return false;
  // The header must be written in the script the bare language is: a script it names (`zh_Hant_TW`)
  // or one its region implies (`zh_TW` is Traditional, `zh` alone is Simplified).
  try {
    return scriptOf(declared) === scriptOf(target);
  } catch {
    return !/(?:^|[-_])[A-Za-z]{4}(?:[-_]|$)/u.test(declared);
  }
};

/** The format `import` reads `file` as: `--format`, else its extension's; or the error to report. */
function importFormatOf(
  given: string | undefined,
  file: string | undefined,
): { readonly format: TmsFormat } | string {
  if (given !== undefined && !isTmsFormat(given)) {
    return 'Invalid --format. Expected: "json" | "po" | "xliff".';
  }
  if (file === undefined || file.length === 0) return "Missing required --in <file> argument.";
  const format = given ?? tmsFormatOf(file);
  return format === undefined
    ? `Cannot tell the format of ${shown(file)} from its extension: pass --format "json" | "po" | "xliff".`
    : { format };
}

/**
 * The error for an imported file that names another language than where it goes: `target` is the
 * locale given (`--locale`) or the language file written, named by `where`. Locale tags are the same
 * when they differ only in case and `_` for `-`; a target with no region also takes a region of
 * its language (`de_DE` into `de`).
 */
function declaredMismatch(
  declared: { readonly file: string; readonly locale: string } | undefined,
  target: string | undefined,
  where: string,
): string | undefined {
  if (declared === undefined || target === undefined || declaredFits(declared.locale, target)) {
    return undefined;
  }
  return where === "--locale"
    ? `${shown(declared.file)} translates into "${shown(declared.locale)}", not --locale "${shown(target)}".`
    : `${shown(declared.file)} translates into "${shown(declared.locale)}", not "${shown(target)}", the locale of ${shown(where)}.`;
}

/** Turn raw `parseArgs` failures into a short, actionable message. */
function friendlyArgsError(command: string, err: Error): string {
  const unknown = UNKNOWN_OPTION_RE.exec(err.message)?.[1];
  if (unknown !== undefined) {
    return `Unknown option "${unknown}" for "${command}". Run "typedintl ${command} --help".`;
  }
  const missing = MISSING_VALUE_RE.exec(err.message)?.[1];
  if (missing !== undefined) {
    return `Option "${missing}" for "${command}" requires a value. Run "typedintl ${command} --help".`;
  }
  return `${err.message} Run "typedintl ${command} --help".`;
}

class ArgsError extends Error {}

/**
 * Refuse positional arguments past the first `allowed` (`typedintl check apps/web` used to check
 * the whole project and ignore the path).
 */
function checkPositionals(command: string, positionals: readonly string[], allowed: number): void {
  const extra = positionals[allowed];
  if (extra === undefined) return;
  throw new ArgsError(
    `Unexpected argument "${extra}" for "${command}". Run "typedintl ${command} --help".`,
  );
}

function withArgsErrors<Parsed>(command: string, parse: () => Parsed): Parsed {
  try {
    return parse();
  } catch (error) {
    throw error instanceof Error && error.message.includes("'")
      ? new ArgsError(friendlyArgsError(command, error))
      : error;
  }
}

const DEFAULT_IO: CliIo = {
  stdout: (message) => {
    console.log(message);
  },
  stderr: (message) => {
    console.error(message);
  },
};

interface CommandContext {
  readonly args: readonly string[];
  readonly io: CliIo;
  readonly getProvider: (cwd?: string) => SourceProvider;
  readonly fail: (message: string) => number;
}

/** `loadCliConfig`, imported on demand. */
async function loadConfig(sources: SourceProvider, configFile?: string): Promise<CliConfig> {
  const { loadCliConfig } = await import("./project/config.js");
  return loadCliConfig(sources, configFile);
}

function warnWithoutRegistry(ctx: CommandContext, config: CliConfigInput): void {
  const { errors } = config;
  const entries = [errors ?? []].flat();
  if (!entries.some((entry) => entry.registry !== undefined)) {
    ctx.io.stderr(`${ERROR_PREFIX} warning: --render-errors needs errors.registry in the config.`);
  }
}

/** Collects the keys a check reads when `wanted`: what `--files` relates sources to catalogs by. */
function referenceCollector(wanted: boolean): {
  readonly references: KeyReference[];
  readonly onReferences: CheckRunOptions["onReferences"];
} {
  const references: KeyReference[] = [];
  return {
    references,
    onReferences: wanted
      ? (found) => {
          references.push(...found);
        }
      : undefined,
  };
}

async function runCheck(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("check", () =>
    parseArgs({
      // `--print-inputs=turbo` names the task runner: parsed as a flag and its value.
      args: ctx.args.flatMap((arg) =>
        arg.startsWith("--print-inputs=")
          ? ["--print-inputs", `--inputs-as=${arg.slice("--print-inputs=".length)}`]
          : [arg],
      ),
      options: {
        format: { type: "string", short: "f", default: "pretty" },
        config: { type: "string", short: "c" },
        cwd: { type: "string" },
        "default-locale": { type: "string" },
        "fail-on-warnings": { type: "boolean", default: false },
        "no-workers": { type: "boolean", default: false },
        "no-key-types": { type: "boolean", default: false },
        "allow-empty": { type: "boolean", default: false },
        verbose: { type: "boolean", default: false },
        "render-errors": { type: "boolean", default: false },
        "path-prefix": { type: "string" },
        workspace: { type: "boolean", short: "w", default: false },
        strict: { type: "boolean", default: false },
        files: { type: "string", multiple: true },
        "catalogs-only": { type: "boolean", default: false },
        "report-file": { type: "string" },
        "print-inputs": { type: "boolean", default: false },
        "inputs-as": { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  // After `--files a`, more paths are positionals: `--files a b c` names three files.
  const onlyFiles = [...(values.files ?? []), ...positionals];
  if (values.files === undefined) checkPositionals("check", positionals, 0);

  const format = values.format;
  if (!isDiagnosticFormat(format)) {
    return ctx.fail(`Invalid format "${format ?? ""}". Expected: pretty | json | github | sarif.`);
  }
  if (values.workspace && values.config !== undefined) {
    return ctx.fail("--config cannot be used with --workspace: each package uses its own config.");
  }

  const sources = ctx.getProvider(values.cwd);
  if (values["print-inputs"]) return printInputs(ctx, sources, values, format);
  const onDebug = values.verbose
    ? (message: string): void => {
        ctx.io.stderr(`${ERROR_PREFIX} debug: ${shown(message)}`);
      }
    : undefined;
  const onNotice = (message: string): void => {
    ctx.io.stderr(`${ERROR_PREFIX} warning: ${shown(message)}`);
  };
  const renderErrors = values["render-errors"];
  // The keys the sources read, for `--files` (it reports the catalogs a source file reads).
  const { references, onReferences } = referenceCollector(values.files !== undefined);
  const overrides: CheckOverrides = {
    ...values,
    catalogsOnly: values["catalogs-only"]
      ? (await import("./check/catalogs-only.js")).catalogsOnly
      : undefined,
  };
  const run = values.workspace
    ? await checkWorkspaceRun(ctx, sources, overrides, {
        onDebug,
        onNotice,
        renderErrors,
        onReferences,
      })
    : await checkProjectRun(ctx, sources, overrides, {
        onDebug,
        onNotice,
        renderErrors,
        onReferences,
      });
  if (typeof run === "number") return run;
  const result =
    values.files === undefined
      ? run.result
      : await restrictRun(ctx, sources, run, { files: onlyFiles, references });
  return printReport(ctx, sources, { ...run, result }, { ...values, format });
}

/** Print a check's report (and write `--report-file`); the exit code the run earned. */
async function printReport(
  ctx: CommandContext,
  sources: SourceProvider,
  run: CheckRun,
  values: {
    readonly format: DiagnosticFormat;
    readonly "path-prefix"?: string | undefined;
    readonly "report-file"?: string | undefined;
    readonly workspace: boolean;
  },
): Promise<number> {
  const { configFile, empty, result } = run;
  const { format } = values;
  const { formatDiagnostics, resolveReportPaths } = await import("./check/formatters.js");
  const reportPaths = resolveReportPaths({
    root: sources.root,
    pathPrefix: values["path-prefix"],
    workspace: process.env["GITHUB_WORKSPACE"],
  });
  const rendered = formatDiagnostics(result, format, {
    fallbackFile: configFile ?? "package.json",
    ...reportPaths,
  });
  if (rendered.length > 0) ctx.io.stdout(rendered);
  if (values["report-file"] !== undefined) {
    await sources.writeFile(
      values["report-file"],
      rendered === "" || rendered.endsWith("\n") ? rendered : `${rendered}\n`,
    );
  }
  if (empty.length > 0) {
    const where = values.workspace ? ` in ${shown(empty.join(", "))}` : "";
    ctx.io.stderr(
      `${ERROR_PREFIX} No source files matched the include patterns${where}, so no code was checked. Pass --allow-empty or set rules["no-files"] to "off" to allow it.`,
    );
  }
  return result.passed && empty.length === 0 ? 0 : 1;
}

/** `typedintl check` flags that override values of the loaded config. */
interface CheckOverrides {
  readonly "default-locale"?: string | undefined;
  readonly "fail-on-warnings"?: boolean | undefined;
  readonly "no-workers"?: boolean | undefined;
  readonly "no-key-types"?: boolean | undefined;
  readonly "allow-empty"?: boolean | undefined;
  readonly strict?: boolean | undefined;
  readonly config?: string | undefined;
  /** `--catalogs-only`'s transform of the config, loaded when the flag is given. */
  readonly catalogsOnly?: ((config: CliConfigInput) => CliConfigInput) | undefined;
  readonly workspace?: boolean | undefined;
}

interface CheckRun {
  readonly result: CheckResult;
  /** File project-level findings point at (SARIF needs a location for every result). */
  readonly configFile: string | undefined;
  /**
   * Where no source file matched while the `no-files` rule is on (`"."` for a single project, the
   * package directories for a workspace): the run fails. `--allow-empty` or `rules: { "no-files":
   * "off" }` (per package) allows an empty run.
   */
  readonly empty: readonly string[];
  /** Each project's config (`dir` is `""` for a single project), which `--files` lists catalogs from. */
  readonly projects: readonly { readonly dir: string; readonly config: CliConfigInput }[];
  /** Whether a warning in `file` fails the run (the file's package's `failOnWarnings`). */
  readonly failOnWarnings: (file: string) => boolean;
}

const allowsEmpty = (config: CliConfigInput): boolean => config.rules?.["no-files"] === "off";

function applyOverrides(config: CliConfig, values: CheckOverrides): CliConfigInput {
  const loaded: CliConfigInput = values.catalogsOnly?.(config) ?? config;
  return {
    ...loaded,
    ...(values["default-locale"] === undefined ? {} : { defaultLocale: values["default-locale"] }),
    ...(values["fail-on-warnings"] === true ? { failOnWarnings: true } : {}),
    ...(values["no-workers"] === true ? { workers: false } : {}),
    ...(values["no-key-types"] === true ? { keyTypes: false } : {}),
    ...(values.strict === true ? { strict: true } : {}),
    ...(values["allow-empty"] === true ? { rules: { ...loaded.rules, "no-files": "off" } } : {}),
  };
}

/**
 * The run with `--files` applied: only the findings in those files, and in the files they change
 * (see `planFiles`), failing on those only. Paths that match nothing are warned about.
 */
async function restrictRun(
  ctx: CommandContext,
  sources: SourceProvider,
  run: CheckRun,
  named: { readonly files: readonly string[]; readonly references: readonly KeyReference[] },
): Promise<CheckResult> {
  const [{ planFiles, restrictToFiles }, { parseCliConfig }, { memoryView }] = await Promise.all([
    import("./check/cli-extras.js"),
    import("./project/config.js"),
    import("./check/workspace.js"),
  ]);
  const { root } = sources;
  const sourcesOf = (dir: string): SourceProvider => {
    if (dir === "") return sources;
    return root === undefined ? memoryView(sources, dir) : ctx.getProvider(path.join(root, dir));
  };
  const projects = run.projects.map(({ dir, config }) => ({
    dir,
    config: parseCliConfig(config),
    sources: sourcesOf(dir),
  }));
  const plan = await planFiles(projects, named.files, named.references, sources);
  for (const outside of plan.outside) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: --files: ${shown(outside)} is outside the project; ignored.`,
    );
  }
  for (const missing of plan.unmatched) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: --files: ${shown(missing)} matches no file or catalog (deleted, renamed or mistyped?).`,
    );
  }
  return restrictToFiles(run.result, plan.files, run.failOnWarnings);
}

async function printInputs(
  ctx: CommandContext,
  sources: SourceProvider,
  values: {
    readonly workspace: boolean;
    readonly config?: string | undefined;
    readonly "inputs-as"?: string | undefined;
  },
  format: DiagnosticFormat,
): Promise<number> {
  const runner = values["inputs-as"];
  if (runner !== undefined && runner !== "turbo") {
    return ctx.fail(`Invalid --print-inputs value "${shown(runner)}". Expected: turbo.`);
  }
  if (format !== "pretty" && format !== "json") {
    return ctx.fail("--print-inputs prints text or JSON: use --format pretty or --format json.");
  }
  const [{ collectInputs, inputsFor }, { memoryView }] = await Promise.all([
    import("./check/print-inputs.js"),
    import("./check/workspace.js"),
  ]);
  const { root } = sources;
  const inputs = await collectInputs(sources, {
    workspace: values.workspace,
    config: values.config,
    providerFor: (dir) =>
      root === undefined ? memoryView(sources, dir) : ctx.getProvider(path.join(root, dir)),
  });
  if (runner !== undefined) {
    // The entries of a task's `inputs`, anchored where a task runner reads them.
    ctx.io.stdout(JSON.stringify(inputsFor(inputs), null, 2));
    return 0;
  }
  ctx.io.stdout(
    format === "json" ? JSON.stringify(inputs.globs, null, 2) : inputs.globs.join("\n"),
  );
  return 0;
}

async function checkProjectRun(
  ctx: CommandContext,
  sources: SourceProvider,
  values: CheckOverrides,
  options: CheckRunOptions,
): Promise<CheckRun> {
  const merged = applyOverrides(await loadConfig(sources, values.config), values);
  if (options.renderErrors === true) warnWithoutRegistry(ctx, merged);
  const { checkProjectCached } = await import("./check/checker.js");
  const { result } = await checkProjectCached(sources, merged, options, { icu: new Map() });
  // The file the config was read from: `--config`, else the one `loadCliConfig` picks.
  const { findConfigFile } = await import("./project/config.js");
  const configFile =
    values.config !== undefined && values.config.length > 0
      ? values.config
      : await findConfigFile(sources);
  const scannedNothing =
    result.stats.filesScanned === 0 && result.stats.stoppedAtJsonCatalogs !== true;
  const empty = scannedNothing && !allowsEmpty(merged) ? ["."] : [];
  return {
    result,
    configFile,
    empty,
    projects: [{ dir: "", config: merged }],
    failOnWarnings: () => merged.failOnWarnings === true,
  };
}

async function checkWorkspaceRun(
  ctx: CommandContext,
  sources: SourceProvider,
  values: CheckOverrides,
  options: CheckRunOptions,
): Promise<CheckRun | number> {
  const { checkWorkspaceRun: checkWorkspace, findWorkspacePackages } =
    await import("./check/workspace.js");
  const packages = await findWorkspacePackages(sources);
  if (packages.length === 0) {
    return ctx.fail(
      'No workspace package has a typedintl config (packages come from pnpm-workspace.yaml or package.json "workspaces").',
    );
  }
  const root = sources.root;
  const emptyAllowed = new Set<string>();
  const failing = new Set<string>();
  const configs: { dir: string; config: CliConfigInput }[] = [];
  const result = await checkWorkspace(sources, {
    ...options,
    packages,
    configure: (loaded, dir) => {
      const merged = applyOverrides(loaded, values);
      if (options.renderErrors === true) warnWithoutRegistry(ctx, merged);
      if (allowsEmpty(merged)) emptyAllowed.add(dir);
      if (merged.failOnWarnings === true) failing.add(dir);
      configs.push({ dir: dir === "." ? "" : dir, config: merged });
      return merged;
    },
    // The CLI's own provider factory, so warnings reach stderr as they do without --workspace.
    providerFor: root === undefined ? undefined : (dir) => ctx.getProvider(path.join(root, dir)),
  });
  const [manifest] = await sources.listFiles([
    "pnpm-workspace.yaml",
    "pnpm-workspace.yml",
    "package.json",
  ]);
  return {
    result,
    configFile: manifest,
    projects: configs,
    // The package a file is in: the deepest listed directory that holds it.
    failOnWarnings: (file) => {
      const owner = packages
        .filter((dir) => dir === "." || file.startsWith(`${dir}/`))
        .toSorted((left, right) => right.length - left.length)[0];
      return owner !== undefined && failing.has(owner);
    },
    // Decided per package: a catalog-only package that turns `no-files` off fails nothing.
    empty: result.packages
      .filter(
        (pkg) =>
          pkg.stats.filesScanned === 0 &&
          pkg.stats.stoppedAtJsonCatalogs !== true &&
          !emptyAllowed.has(pkg.dir),
      )
      .map((pkg) => pkg.dir),
  };
}

/** Whether `cwd` (on disk) is an existing directory. */
async function isDirectory(cwd: string): Promise<boolean> {
  const { statSync } = await import("node:fs");
  return statSync(path.resolve(cwd), { throwIfNoEntry: false })?.isDirectory() === true;
}

/** `migrate` writes only where asked: `--out <dir>`, `--in-place`, or nothing with `--dry-run`. */
function migrateOutputError(values: {
  readonly out?: string | undefined;
  readonly "in-place": boolean;
  readonly "dry-run": boolean;
}): string | undefined {
  const hasOut = values.out !== undefined && values.out.length > 0;
  if (hasOut && values["in-place"]) return "Pass either --out <dir> or --in-place, not both.";
  if (hasOut || values["in-place"] || values["dry-run"]) return undefined;
  return "Pass --out <dir> to write migrated catalogs to a directory, or --in-place to write them next to the inputs (--to icu overwrites them). Add --dry-run to preview.";
}

/**
 * `file` relative to the project root when it is absolute: the source provider takes root-relative
 * paths, and dropped the leading `/` of an absolute one, so `--out /tmp/x` wrote to `<cwd>/tmp/x`.
 * A path outside the root then goes through the provider's `--allow-outside-root` check.
 */
const projectRelative = (sources: SourceProvider, file: string | undefined): string | undefined =>
  file !== undefined && sources.root !== undefined && path.isAbsolute(file)
    ? path.relative(sources.root, file).replaceAll(path.sep, "/") || "."
    : file;

/** `migrate --to namespaces`: the one-time source edit from string namespaces to namespace values. */
async function runMigrateNamespaces(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("migrate", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        to: { type: "string" },
        cwd: { type: "string" },
        config: { type: "string", short: "c" },
        workspace: { type: "boolean", short: "w", default: false },
        "dry-run": { type: "boolean", default: false },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("migrate", positionals, 0);
  const cwd = path.resolve(values.cwd ?? ".");
  if (!(await isDirectory(cwd))) return ctx.fail(`--cwd "${cwd}" is not an existing directory.`);
  const { migrateToNamespaces, lineDiff } = await import("./convert/namespaces/index.js");
  const dryRun = values["dry-run"];
  const result = await migrateToNamespaces({
    cwd,
    configPath: values.config,
    workspace: values.workspace,
    dryRun,
  });
  const shownPath = (file: string): string =>
    shown(path.relative(cwd, file).replaceAll(path.sep, "/") || ".");
  const created = result.changes.filter((change) => change.kind === "create").length;
  const deleted = result.changes.filter((change) => change.kind === "delete").length;
  ctx.io.stdout(
    `${dryRun ? "[dry-run] " : ""}${result.changes.length} files ${dryRun ? "to change" : "changed"} (${created} created, ${deleted} deleted), ${result.findings.length} left to review`,
  );
  const marks = { modify: "M", create: "A", delete: "D" } as const;
  for (const change of result.changes) {
    ctx.io.stdout(`${marks[change.kind]} ${shownPath(change.file)}`);
    if (dryRun && change.kind !== "delete") {
      for (const line of lineDiff(change.before, change.after)) ctx.io.stdout(`    ${shown(line)}`);
    }
  }
  for (const finding of result.findings) {
    const where = `${shownPath(finding.file)}${finding.line === undefined ? "" : `:${finding.line}`}`;
    ctx.io.stderr(`${ERROR_PREFIX} ${where}: ${shown(finding.message)}`);
  }
  return 0;
}

async function runMigrate(ctx: CommandContext): Promise<number> {
  if (
    ctx.args.some(
      (arg, at) =>
        arg === "--to=namespaces" || (arg === "--to" && ctx.args[at + 1] === "namespaces"),
    )
  ) {
    return runMigrateNamespaces(ctx);
  }
  const { values, positionals } = withArgsErrors("migrate", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        from: { type: "string" },
        to: { type: "string" },
        in: { type: "string" },
        out: { type: "string" },
        cwd: { type: "string" },
        "default-locale": { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "in-place": { type: "boolean", default: false },
        force: { type: "boolean", default: false },
        layout: { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("migrate", positionals, 0);

  if (!isMigrateSource(values.from)) {
    return ctx.fail('Missing or invalid --from. Expected: "i18next" | "next-intl" | "json".');
  }
  if (values.to !== undefined && !isMigrateTarget(values.to)) {
    return ctx.fail('Invalid --to. Expected: "icu" | "ts" | "namespaces".');
  }
  if (values.layout !== undefined && !isMigrateLayout(values.layout)) {
    return ctx.fail('Invalid --layout. Expected: "auto" | "locale-first" | "namespace-first".');
  }
  const outputError = migrateOutputError(values);
  if (outputError !== undefined) return ctx.fail(outputError);

  const sources = ctx.getProvider(values.cwd);
  const config = await loadConfig(sources);
  const defaultLocale = values["default-locale"] ?? config.defaultLocale;
  const inputPath = projectRelative(sources, values.in);
  const inputPatterns =
    inputPath !== undefined && inputPath.length > 0
      ? [inputPath.endsWith(".json") ? inputPath : `${trimEndOf(inputPath, "/")}/**/*.json`]
      : undefined;

  const { migrateCatalogs } = await import("./convert/migrate.js");
  const result = await migrateCatalogs(
    {
      from: values.from,
      to: values.to,
      defaultLocale,
      inputPatterns,
      outDir: projectRelative(sources, values.out),
      dryRun: values["dry-run"],
      layout: values.layout,
      locales: config.locales,
      namespaces: config.catalogPatterns,
      force: values.force,
    },
    sources,
  );

  for (const file of result.files) {
    ctx.io.stdout(
      `${values["dry-run"] ? "[dry-run] " : ""}${shown(file.sourcePath)} -> ${shown(file.targetPath)}`,
    );
  }
  for (const warning of result.warnings)
    ctx.io.stderr(`${ERROR_PREFIX} warning: ${shown(warning)}`);
  await printCatalogsSetup(ctx, result.patterns, defaultLocale);
  return 0;
}

/** The config and package.json entries the namespace modules `migrate` wrote need. */
async function printCatalogsSetup(
  ctx: CommandContext,
  patterns: readonly string[],
  locale: string,
): Promise<void> {
  const [only] = patterns;
  if (only === undefined) return;
  const catalogs = patterns.length === 1 ? JSON.stringify(only) : JSON.stringify(patterns);
  ctx.io.stdout(`Set "catalogs": ${catalogs} in the typedintl config.`);
  const { compileCatalogPattern } = await import("./catalog/patterns.js");
  const { localeImportsTarget } = await import("./project/locale-imports.js");
  const catalogPatterns = patterns.map((pattern) => compileCatalogPattern(pattern));
  const { target } = localeImportsTarget({ catalogPatterns, defaultLocale: locale }, ".", ".");
  if (target === undefined) return;
  ctx.io.stdout(
    `Set "imports": { "#locales/*": ${JSON.stringify(target)} } in package.json, so code imports a namespace as "#locales/<namespace>".`,
  );
}

/** Write `content` to `out` when given, otherwise to stdout. */
async function emitOutput(
  ctx: CommandContext,
  sources: SourceProvider,
  out: string | undefined,
  content: string,
): Promise<void> {
  if (out !== undefined && out.length > 0) {
    await sources.writeFile(out, content);
  } else {
    ctx.io.stdout(content);
  }
}

const given = (file: string | undefined): file is string => file !== undefined && file.length > 0;

async function runExport(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("export", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        format: { type: "string", short: "f" },
        locale: { type: "string", short: "l" },
        "default-locale": { type: "string" },
        in: { type: "string" },
        source: { type: "string" },
        out: { type: "string" },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("export", positionals, 0);

  // Without --format, the extension of --out names it; PO when it does not.
  const format = values.format ?? tmsFormatOf(values.out) ?? "po";
  if (!isTmsFormat(format)) {
    return ctx.fail('Invalid --format. Expected: "json" | "po" | "xliff".');
  }

  const sources = ctx.getProvider(values.cwd);
  const config = await loadConfig(sources);
  const defaultLocale = values["default-locale"] ?? config.defaultLocale;
  const locale = values.locale ?? defaultLocale;
  const { exportCatalog } = await import("./convert/tms.js");
  const { projectWords, readCatalogWords } = await import("./convert/tms-project.js");
  // Without --in: the locale's words from the project's catalog modules, nested by namespace, and
  // the default locale's as the source.
  const fromProject = !given(values.in);
  const skipped: string[] = [];
  const messages = given(values.in)
    ? await readCatalogWords(sources, values.in, skipped)
    : await projectWords(sources, config, locale, skipped);
  let sourceMessages: Record<string, unknown> | undefined;
  if (given(values.source))
    sourceMessages = await readCatalogWords(sources, values.source, skipped);
  else if (fromProject && locale !== config.defaultLocale) {
    sourceMessages = await projectWords(sources, config, config.defaultLocale, skipped);
  }
  if (skipped.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${skipped.length} values cannot be read without running their module, so they are not exported: ${sample(skipped)}. Write them as literals (or top-level constants) to export them.`,
    );
  }

  const exported = exportCatalog({
    locale,
    defaultLocale,
    messages,
    sourceMessages,
    format,
  });
  await emitOutput(ctx, sources, values.out, exported);
  return 0;
}

async function runImport(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("import", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        format: { type: "string", short: "f" },
        in: { type: "string" },
        out: { type: "string" },
        locale: { type: "string", short: "l" },
        flat: { type: "boolean", default: false },
        "include-fuzzy": { type: "boolean", default: false },
        "source-fallback": { type: "boolean", default: false },
        base: { type: "string" },
        prune: { type: "boolean", default: false },
        "on-conflict": { type: "string" },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("import", positionals, 0);

  const named = importFormatOf(values.format, values.in);
  if (typeof named === "string") return ctx.fail(named);
  const format = named.format;
  // `importFormatOf` checked it, which the type does not know.
  const file = values.in ?? "";

  const sources = ctx.getProvider(values.cwd);
  const content = await sources.readFile(file);
  const { importCatalog } = await import("./convert/tms.js");
  const importOptions = {
    unflatten: !values.flat,
    includeFuzzy: values["include-fuzzy"],
    sourceFallback: values["source-fallback"],
  };
  const imported = importCatalog(content, format, importOptions);
  const { out, locale } = values;
  const toModule = out !== undefined && CATALOG_MODULE_RE.test(out);
  const optionsError = importOptionsError(values, locale !== undefined || toModule);
  if (optionsError !== undefined) return ctx.fail(optionsError);
  const wrongLocale = declaredMismatch(
    imported.locale === undefined ? undefined : { file, locale: imported.locale },
    locale,
    "--locale",
  );
  if (wrongLocale !== undefined) return ctx.fail(wrongLocale);
  // The namespace `--out <file.ts>` names, which the warnings below name keys with.
  let namespace: readonly string[] = [];
  if (locale !== undefined || toModule) {
    const { base } = values;
    const written = await importIntoModules(ctx, sources, {
      out: toModule ? out : undefined,
      locale,
      declared: imported.locale === undefined ? undefined : { file, locale: imported.locale },
      messages: imported.messages,
      atNamespace: (segments) => {
        namespace = segments;
      },
      since:
        base === undefined
          ? undefined
          : {
              file,
              base,
              prune: values.prune,
              onConflict: conflictChoice(values["on-conflict"]),
              read: (text) => importCatalog(text, format, importOptions),
            },
    });
    if (written !== 0) return written;
  } else {
    await emitOutput(ctx, sources, out, `${JSON.stringify(imported.messages, null, 2)}\n`);
  }
  reportImportGaps(ctx, imported, namespace);
  return 0;
}

const CATALOG_MODULE_RE = /\.(?:[cm]?ts|[cm]?js)$/u;

/** What is wrong with `import`'s options together, when something is. */
function importOptionsError(
  values: {
    readonly flat: boolean;
    readonly base?: string | undefined;
    readonly prune: boolean;
    readonly "on-conflict"?: string | undefined;
  },
  toModules: boolean,
): string | undefined {
  const choice = values["on-conflict"];
  if ((values.prune || choice !== undefined) && values.base === undefined) {
    return `${values.prune ? "--prune" : "--on-conflict"} works only with --base <ref>: it compares --in with its copy at that revision.`;
  }
  if (choice !== undefined && !CONFLICT_CHOICES.has(choice)) {
    return 'Invalid --on-conflict. Expected: "fail" | "ours" | "theirs".';
  }
  if (toModules && values.flat) {
    return "--flat writes JSON only: leave it out to write language files.";
  }
  if (values.base !== undefined && !toModules) {
    return "--base imports into language files: pass --locale, or --out <file.ts>.";
  }
  return undefined;
}

const CONFLICT_CHOICES: ReadonlySet<string> = new Set(["fail", "ours", "theirs"]);

/** `--on-conflict`, checked by {@link importOptionsError}. @default "fail" */
const conflictChoice = (value: string | undefined): "fail" | "ours" | "theirs" =>
  value === "ours" || value === "theirs" ? value : "fail";

/** `import --base`: what to compare, and how to resolve a key both sides changed. */
interface ImportSinceOptions {
  readonly file: string;
  readonly base: string;
  readonly prune: boolean;
  readonly onConflict: "fail" | "ours" | "theirs";
  readonly read: (text: string) => {
    readonly messages: Record<string, unknown>;
    readonly listed: readonly (readonly string[])[];
  };
}

/** `count` and `noun`, plural but for one: "1 key", "2 keys". */
const counted = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** `counted`, with the verb that agrees: "1 key is", "2 keys are" (or was/were). */
function countedAre(count: number, noun: string, past = false): string {
  const verbs = past ? (["was", "were"] as const) : (["is", "are"] as const);
  return `${counted(count, noun)} ${count === 1 ? verbs[0] : verbs[1]}`;
}

/**
 * `import --locale` (every namespace's language file of the locale) or `import --out x.ts` (one
 * language file, its namespace and locale from the config's catalogs pattern).
 */
async function importIntoModules(
  ctx: CommandContext,
  sources: SourceProvider,
  input: {
    readonly out: string | undefined;
    readonly locale: string | undefined;
    /** The locale `--in` says it translates into (PO `Language:`, XLIFF `target-language`). */
    readonly declared?: { readonly file: string; readonly locale: string } | undefined;
    readonly messages: Record<string, unknown>;
    readonly since: ImportSinceOptions | undefined;
    /** Told the namespace `out` names, whose keys are above the file's words. */
    readonly atNamespace?: ((segments: readonly string[]) => void) | undefined;
  },
): Promise<number> {
  const config = await loadConfig(sources);
  const { writeProjectWords } = await import("./convert/tms-project.js");
  let locale = input.locale;
  let segments: readonly string[] = [];
  if (input.out !== undefined) {
    const out = projectRelative(sources, input.out) ?? input.out;
    const { matchCatalogEntry } = await import("./catalog/patterns.js");
    const found = matchCatalogEntry(out, config.catalogPatterns ?? [], config.locales);
    if (found === undefined || found.namespace.length === 0) {
      return ctx.fail(
        `${shown(out)} is no language file of a namespace: the config's catalogs pattern must name one there ({locale} and {namespace}).`,
      );
    }
    if (locale !== undefined && locale !== found.locale) {
      return ctx.fail(
        `${shown(out)} is a file of "${shown(found.locale)}", not --locale "${shown(locale)}".`,
      );
    }
    const mismatch = declaredMismatch(input.declared, found.locale, out);
    if (mismatch !== undefined) return ctx.fail(mismatch);
    locale = found.locale;
    segments = found.namespace.split(".");
  }
  if (locale === undefined) return ctx.fail("Missing --locale.");
  // The file's words, nested at its namespace, as `writeProjectWords` places them.
  const nest = (words: Record<string, unknown>): Record<string, unknown> =>
    segments.reduceRight<Record<string, unknown>>(
      (inner, segment) => ({ [segment]: inner }),
      words,
    );
  const { since } = input;
  input.atNamespace?.(segments);
  if (since === undefined) {
    const written = await writeProjectWords(sources, config, locale, {
      words: nest(input.messages),
    });
    return reportWritten(ctx, written);
  }
  const { importSince } = await import("./convert/import-since.js");
  const found = await importSince(sources, config, { ...since, locale, segments });
  if (found.notice !== undefined) ctx.io.stderr(`${ERROR_PREFIX} notice: ${shown(found.notice)}`);
  const conflicts = reportConflicts(ctx, since, found);
  if (conflicts !== 0) return conflicts;
  const written = await writeProjectWords(sources, config, locale, {
    words: found.changed,
    remove: found.remove,
    removedObjects: found.removedObjects,
  });
  const kept =
    since.onConflict === "ours"
      ? found.conflicts.length + found.untranslatedLists.length
      : found.refused.length;
  return reportWritten(ctx, written, { options: since, kept });
}

/** `single` for one key, else `plural`. */
const one = (keys: readonly string[], single: string, plural: string): string =>
  keys.length === 1 ? single : plural;

/**
 * Keys the language files and `--in` both changed: an error by default, else a warning. Lists not
 * taken under `theirs`, as `--in` holds them with untranslated items, are warned about too.
 */
function reportConflicts(
  ctx: CommandContext,
  since: ImportSinceOptions,
  found: {
    readonly conflicts: readonly string[];
    readonly refused: readonly string[];
    readonly untranslatedLists: readonly string[];
  },
): number {
  const file = shown(since.file);
  const { conflicts, refused, untranslatedLists: lists } = found;
  if (refused.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${countedAre(refused.length, "list", true)} not taken from ${file}, as ${one(refused, "it has", "they have")} untranslated items and taking ${one(refused, "it", "them")} in part would lose items (${sample(refused)}). Translate every item, or edit the language files by hand.`,
    );
  }
  const what = `${counted(conflicts.length, "key")} changed both in the language files (edited, deleted or written as another type) and in ${file} since "${shown(since.base)}" (${sample(conflicts)})`;
  const listed = `${file} changed ${counted(lists.length, "list")} since "${shown(since.base)}" that ${one(lists, "has", "have")} untranslated items (${sample(lists)})`;
  if (since.onConflict === "fail") {
    const lines = [
      ...(conflicts.length > 0
        ? [
            `${what}. Pass --on-conflict ours to keep the language files' text, or --on-conflict theirs to take ${file}'s.`,
          ]
        : []),
      ...(lists.length > 0
        ? [`${listed}: translate them, or pass --on-conflict theirs to import the rest.`]
        : []),
    ];
    return lines.length === 0 ? 0 : ctx.fail(`${lines.join("\n")}\nNothing was written.`);
  }
  if (conflicts.length > 0) {
    const kept =
      since.onConflict === "ours"
        ? "the language files' text was kept"
        : `${file}'s text was taken`;
    ctx.io.stderr(`${ERROR_PREFIX} warning: ${what}: ${kept}.`);
  }
  if (lists.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${listed}: the language files' ${one(lists, "list was", "lists were")} kept.`,
    );
  }
  return 0;
}

/** What `--prune` left: namespaces to delete, keys the target added, keys other locales hold. */
function reportPrune(ctx: CommandContext, written: Parameters<typeof reportWritten>[1]): void {
  for (const { namespace, files } of written.removedNamespaces) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: the branch removed the namespace "${shown(namespace)}": delete its language files (${files.map((file) => shown(file)).join(", ")}).`,
    );
  }
  if (written.kept.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${countedAre(written.kept.length, "key", true)} kept below an object the branch removed, as the language files added or changed them since (${sample(written.kept)}). Remove them by hand if they go too.`,
    );
  }
  if (written.elsewhere.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${counted(written.elsewhere.length, "key")} removed from the default locale ${written.elsewhere.length === 1 ? "is" : "are"} still in other locales (${sample(written.elsewhere)}): prune those locales too, or remove them by hand.`,
    );
  }
}

/** What `import` wrote into the language files; non-zero when nothing was imported. */
function reportWritten(
  ctx: CommandContext,
  written: {
    readonly files: readonly string[];
    readonly placed: number;
    readonly unplaced: readonly string[];
    readonly extra: readonly string[];
    readonly partial: readonly string[];
    readonly removed: readonly string[];
    readonly kept: readonly string[];
    readonly removedNamespaces: readonly {
      readonly namespace: string;
      readonly files: readonly string[];
    }[];
    readonly elsewhere: readonly string[];
  },
  since?: { readonly options: ImportSinceOptions; readonly kept: number },
): number {
  for (const file of written.files) ctx.io.stdout(`-> ${shown(file)}`);
  if (written.removed.length > 0) {
    ctx.io.stdout(`Removed ${counted(written.removed.length, "key")}: ${sample(written.removed)}.`);
  }
  reportPrune(ctx, written);
  reportLeftOut(ctx, written);
  if (written.placed === 0 && written.removed.length === 0)
    return nothingWritten(ctx, written, since);
  if (written.unplaced.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${countedAre(written.unplaced.length, "key")} in no namespace of the project (${sample(written.unplaced)}): ${written.unplaced.length === 1 ? "it was" : "they were"} not written.`,
    );
  }
  if (written.files.length === 0) {
    ctx.io.stdout("The language files already hold these translations.");
  }
  return 0;
}

/** Keys the import left out of the language files, though they are in a namespace. */
function reportLeftOut(ctx: CommandContext, written: Parameters<typeof reportWritten>[1]): void {
  if (written.extra.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${countedAre(written.extra.length, "key")} not in the default locale (${sample(written.extra)}): not written, as its language files define the keys. Add them there first.`,
    );
  }
  if (written.partial.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: ${countedAre(written.partial.length, "list")} translated only in part, and their language file holds no items to fill the rest (${sample(written.partial)}): not written. Translate every item.`,
    );
  }
}

/**
 * An import that wrote and removed nothing: an error when keys were left out (or there were none),
 * "Nothing to do" for `--base` when the language files already hold the branch's changes.
 */
function nothingWritten(
  ctx: CommandContext,
  written: Parameters<typeof reportWritten>[1],
  since: Parameters<typeof reportWritten>[2],
): number {
  if (written.unplaced.length > 0) {
    return ctx.fail(
      `Nothing was imported: ${written.unplaced.length === 1 ? "its one key is" : `all ${written.unplaced.length} keys are`} in no namespace of the project (${sample(written.unplaced)}).`,
    );
  }
  if (written.extra.length > 0 || written.partial.length > 0) {
    return ctx.fail("Nothing was imported: every key was left out (see the warnings above).");
  }
  if (since === undefined) return ctx.fail("Nothing was imported: the file holds no translation.");
  const { file, base } = since.options;
  const rest = `the language files already hold what ${shown(file)} changed since "${shown(base)}"`;
  ctx.io.stdout(
    since.kept > 0
      ? `Nothing to do: kept the language files' text for ${counted(since.kept, "key")}, and ${rest}.`
      : `Nothing to do: ${rest}.`,
  );
  return 0;
}

const SAMPLE_KEYS = 5;
const sample = (keys: readonly string[]): string =>
  `${shown(keys.slice(0, SAMPLE_KEYS).join(", "))}${keys.length > SAMPLE_KEYS ? ", …" : ""}`;

/** `N untranslated entries (a, b, …)` on stderr, so gaps never pass silently. */
function reportImportGaps(
  ctx: CommandContext,
  imported: {
    readonly skipped: {
      readonly untranslated: readonly string[];
      readonly fuzzy: readonly string[];
      readonly inline: readonly string[];
      readonly plural: readonly string[];
    };
    readonly fromSource: readonly string[];
  },
  namespace: readonly string[] = [],
): void {
  const named = (keys: readonly string[]): readonly string[] =>
    namespace.length === 0 ? keys : keys.map((key) => [...namespace, key].join("."));
  const untranslated = named(imported.skipped.untranslated);
  const fuzzy = named(imported.skipped.fuzzy);
  const inline = named(imported.skipped.inline);
  const plural = named(imported.skipped.plural);
  const fromSource = named(imported.fromSource);
  if (plural.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: skipped ${plural.length} PO plural entries (${sample(plural)}); a typedintl message holds its plural forms in one ICU string ({n, plural, ...}), so write those in the catalog.`,
    );
  }
  if (inline.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: skipped ${inline.length} entries with inline XLIFF elements such as <g> or <x/> (${sample(inline)}); a message cannot keep them, so translate those as plain text.`,
    );
  }
  if (untranslated.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: skipped ${untranslated.length} untranslated entries (${sample(untranslated)}); pass --source-fallback to fill them with the source text.`,
    );
  }
  if (fuzzy.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: skipped ${fuzzy.length} fuzzy entries (${sample(fuzzy)}); pass --include-fuzzy to import them.`,
    );
  }
  if (fromSource.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} warning: filled ${fromSource.length} entries with the source text (${sample(fromSource)}).`,
    );
  }
}

/** `gen errors --check`: exit 1 when a file is missing or differs (line endings ignored). */
async function checkGenerated(
  ctx: CommandContext,
  sources: SourceProvider,
  files: readonly { readonly name: string; readonly content: string }[],
): Promise<number> {
  const { normalizeEol } = await import("./contract/registry-hash.js");
  const stale: string[] = [];
  for (const file of files) {
    let current: string | undefined;
    try {
      // oxlint-disable-next-line no-await-in-loop -- Few files, read in order.
      current = await sources.readFile(file.name);
    } catch {
      current = undefined;
    }
    if (current === undefined) stale.push(`${file.name} (missing)`);
    else if (normalizeEol(current) !== normalizeEol(file.content)) stale.push(file.name);
  }
  if (stale.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} Generated error files are stale: ${shown(stale.join(", "))}. Run "typedintl gen errors" without --check.`,
    );
    return 1;
  }
  ctx.io.stdout(
    `Generated error files are up to date: ${files.map((file) => file.name).join(", ")}`,
  );
  return 0;
}

/** The usage error of `gen errors` flags that do not fit together, if any. */
function genUsageError(values: {
  readonly lang?: string | undefined;
  readonly "no-titles": boolean;
  readonly check: boolean;
  readonly out?: string | undefined;
  readonly runtime?: string | undefined;
  readonly params?: string | undefined;
}): string | undefined {
  const { runtime, params } = values;
  if (runtime !== undefined && runtime !== "full" && runtime !== "none") {
    return 'Invalid --runtime. Expected: "full" | "none".';
  }
  if (params !== undefined && params !== "full" && params !== "none") {
    return 'Invalid --params. Expected: "full" | "none".';
  }
  if (values["no-titles"] && values.lang !== "ts") {
    return "--no-titles applies to --lang ts only (the other languages keep every field).";
  }
  if (values.check && (values.out === undefined || values.out.length === 0)) {
    return "--check compares generated files: pass --out <file>.";
  }
  return undefined;
}

/** A `full` / `none` flag value (checked by {@link genUsageError}). */
const modeOf = (value: string | undefined): "full" | "none" | undefined =>
  value === "full" || value === "none" ? value : undefined;

async function runGen(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("gen", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        lang: { type: "string" },
        registry: { type: "string" },
        out: { type: "string" },
        public: { type: "boolean", default: false },
        "no-titles": { type: "boolean", default: false },
        check: { type: "boolean", default: false },
        name: { type: "string" },
        export: { type: "string" },
        package: { type: "string" },
        runtime: { type: "string" },
        "code-type": { type: "string" },
        params: { type: "string" },
        "go-type": { type: "string", multiple: true },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("gen", positionals, 1);
  if (positionals[0] !== "errors") {
    return ctx.fail('Unknown generator. Expected: "typedintl gen errors".');
  }
  if (!isGenErrorsLang(values.lang))
    return ctx.fail('Missing or invalid --lang. Expected: "ts" | "json" | "go" | "py".');
  if (values.registry === undefined || values.registry.length === 0) {
    return ctx.fail("Missing required --registry <file> argument.");
  }
  const usage = genUsageError(values);
  if (usage !== undefined) return ctx.fail(usage);
  const sources = ctx.getProvider(values.cwd);
  // Loaded on demand so other commands never import typedintl/errors.
  const { generateErrors, parseGoTypes } = await import("./codegen/generate.js");
  const goTypes = values["go-type"] === undefined ? undefined : parseGoTypes(values["go-type"]);
  if (goTypes !== undefined && "error" in goTypes) return ctx.fail(goTypes.error);
  const result = await generateErrors(sources, {
    lang: values.lang,
    registry: values.registry,
    public: values.public,
    titles: !values["no-titles"],
    name: values.name,
    exportName: values.export,
    package: values.package,
    out: values.out,
    runtime: modeOf(values.runtime),
    codeType: values["code-type"],
    params: modeOf(values.params),
    goTypes: goTypes?.goTypes,
  });
  if (result.issues.length > 0) {
    const lines = result.issues.map(
      (issue) =>
        `${ERROR_PREFIX} ${values.registry}: ${shown(issue.path)}: ${shown(issue.message)}`,
    );
    ctx.io.stderr(lines.join("\n"));
    return 1;
  }
  const files = [{ name: values.out ?? "", content: result.content }, ...result.files];
  if (values.check) return checkGenerated(ctx, sources, files);
  await emitOutput(ctx, sources, values.out, result.content);
  await Promise.all(result.files.map((file) => sources.writeFile(file.name, file.content)));
  if (values.out !== undefined && values.out.length > 0) {
    ctx.io.stdout(`Generated ${values.out} (${result.codes} codes, --lang ${values.lang})`);
  }
  return 0;
}

function isContractFormat(value: string | undefined): value is "pretty" | "json" | "github" {
  return value === "pretty" || value === "json" || value === "github";
}

interface ContractValues {
  readonly from?: string | undefined;
  readonly out?: string | undefined;
  readonly lock?: string | undefined;
  readonly gen?: string[] | undefined;
  readonly against?: string | undefined;
  readonly "require-bump": boolean;
  readonly frozen: boolean;
  readonly "expect-sha256"?: string | undefined;
  readonly "keep-source"?: string | undefined;
  readonly "contract-version"?: string | undefined;
  readonly format: "pretty" | "json" | "github";
  /** `--from-format`: format of `--from`, `--against` and the `diff` inputs. */
  readonly sourceFormat: "auto" | "typedintl" | "code-list-v3";
  readonly onWarning: (message: string) => void;
}

function isRegistrySourceFormat(
  value: string | undefined,
): value is ContractValues["sourceFormat"] {
  return value === "auto" || value === "typedintl" || value === "code-list-v3";
}

async function runContractPull(
  ctx: CommandContext,
  sources: SourceProvider,
  values: ContractValues,
): Promise<number> {
  const contract = await import("./contract/vendor.js");
  // `undefined` without --gen: the lock's targets are regenerated, not dropped.
  const gen = values.gen?.map((spec) => contract.parseGenTarget(spec));
  const result = await contract.pullContract(sources, {
    ...values,
    gen,
    expectSha256: values["expect-sha256"],
    keepSource: values["keep-source"],
    contractVersion: values["contract-version"],
  });
  if (result.lock === undefined) {
    ctx.io.stderr(
      result.issues
        .map((issue) => `${ERROR_PREFIX} ${shown(issue.path)}: ${shown(issue.message)}`)
        .join("\n"),
    );
    return 1;
  }
  const { name, version, source, sourceFormat } = result.lock;
  const converted = sourceFormat === undefined ? "" : ` (converted from ${sourceFormat})`;
  ctx.io.stdout(
    `Pulled ${name}@${version} (${result.codes} ${result.codes === 1 ? "code" : "codes"}) from ${source}${converted} -> ${result.written.join(", ")}`,
  );
  if (result.removed !== undefined && result.removed.length > 0) {
    ctx.io.stdout(`Removed ${result.removed.join(", ")} (no longer generated)`);
  }
  if (result.leftover !== undefined && result.leftover.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} No longer generated, but left in place (changed since, or not a file a pull deletes): ${result.leftover.map((file) => shown(file)).join(", ")}. Delete them if nothing else needs them.`,
    );
  }
  return 0;
}

async function runContractDiff(
  ctx: CommandContext,
  sources: SourceProvider,
  values: ContractValues,
  files: readonly string[],
): Promise<number> {
  const [before, after] = files;
  if (before === undefined || after === undefined) {
    return ctx.fail("Usage: typedintl contract diff <old> <new> [--require-bump].");
  }
  const { loadRegistrySource } = await import("./contract/source.js");
  const { diffRegistries } = await import("./contract/diff.js");
  const { loadedRegistryIssues } = await import("./contract/vendor.js");
  const { bumpMissing, formatContractDiff } = await import("./contract/format.js");
  const [old, next] = await Promise.all([
    loadRegistrySource(sources, before, values),
    loadRegistrySource(sources, after, values),
  ]);
  const invalid = [
    ...loadedRegistryIssues(old.raw).map((issue) => `${before}: ${issue.path}: ${issue.message}`),
    ...loadedRegistryIssues(next.raw).map((issue) => `${after}: ${issue.path}: ${issue.message}`),
  ];
  if (invalid.length > 0) return ctx.fail(invalid.join("\n"));
  const diff = diffRegistries(old.raw, next.raw);
  const requireBump = values["require-bump"];
  const unversioned = [...(old.versioned ? [] : [before]), ...(next.versioned ? [] : [after])];
  const rendered = formatContractDiff(diff, values.format, requireBump, unversioned);
  if (rendered.length > 0) ctx.io.stdout(rendered);
  return diff.level === "forbidden" || (requireBump && bumpMissing(diff, unversioned)) ? 1 : 0;
}

/** The flags each `contract` subcommand reads; any other flag is refused. */
const CONTRACT_FLAGS: Readonly<Record<string, ReadonlySet<string>>> = {
  pull: new Set([
    "from",
    "out",
    "lock",
    "gen",
    "keep-source",
    "contract-version",
    "frozen",
    "expect-sha256",
    "from-format",
    "cwd",
  ]),
  check: new Set(["out", "lock", "against", "format", "from-format", "path-prefix", "cwd"]),
  diff: new Set(["require-bump", "format", "from-format", "cwd"]),
};

async function runContract(ctx: CommandContext): Promise<number> {
  const { values, positionals, tokens } = withArgsErrors("contract", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        from: { type: "string" },
        out: { type: "string" },
        lock: { type: "string" },
        gen: { type: "string", multiple: true },
        against: { type: "string" },
        "require-bump": { type: "boolean", default: false },
        format: { type: "string", short: "f", default: "pretty" },
        "from-format": { type: "string", default: "auto" },
        "path-prefix": { type: "string" },
        frozen: { type: "boolean", default: false },
        "expect-sha256": { type: "string" },
        "keep-source": { type: "string" },
        "contract-version": { type: "string" },
        cwd: { type: "string" },
      },
      allowPositionals: true,
      tokens: true,
    }),
  );
  const [action, ...files] = positionals;
  checkPositionals(`contract ${action ?? ""}`.trim(), positionals, action === "diff" ? 3 : 1);
  const allowed =
    action !== undefined && Object.hasOwn(CONTRACT_FLAGS, action)
      ? CONTRACT_FLAGS[action]
      : undefined;
  const foreign = tokens.find(
    (token) => token.kind === "option" && allowed?.has(token.name) === false,
  );
  if (foreign?.kind === "option") {
    return ctx.fail(
      `Option "${foreign.rawName}" does not apply to "contract ${String(action)}". Run "typedintl contract --help".`,
    );
  }
  const { format } = values;
  if (!isContractFormat(format)) {
    return ctx.fail(`Invalid format "${format ?? ""}". Expected: pretty | json | github.`);
  }
  const sourceFormat = values["from-format"];
  if (!isRegistrySourceFormat(sourceFormat)) {
    return ctx.fail(
      `Invalid --from-format "${sourceFormat ?? ""}". Expected: auto | typedintl | code-list-v3.`,
    );
  }
  const sources = ctx.getProvider(values.cwd);
  const onWarning = (message: string): void => {
    ctx.io.stderr(`${ERROR_PREFIX} warning: ${shown(message)}`);
  };
  const options: ContractValues = { ...values, format, sourceFormat, onWarning };
  // Loaded on demand so other commands never import the contract tooling.
  if (action === "pull") return runContractPull(ctx, sources, options);
  if (action === "diff") return runContractDiff(ctx, sources, options, files);
  if (action !== "check") {
    return ctx.fail('Unknown contract command. Expected: "pull" | "check" | "diff".');
  }
  const { checkContract } = await import("./contract/vendor.js");
  const { formatContractCheck } = await import("./contract/format.js");
  const { resolveReportPaths } = await import("./check/formatters.js");
  const result = await checkContract(sources, options);
  const { pathPrefix } = resolveReportPaths({
    root: sources.root,
    pathPrefix: values["path-prefix"],
    workspace: process.env["GITHUB_WORKSPACE"],
  });
  ctx.io.stdout(formatContractCheck(result, format, { pathPrefix }));
  return result.findings.length === 0 ? 0 : 1;
}

async function runImportRegistry(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("import-registry", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        from: { type: "string" },
        out: { type: "string" },
        name: { type: "string" },
        "contract-version": { type: "string" },
        "type-base": { type: "string" },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("import-registry", positionals, 1);
  if (values.from !== "code-list-v3" && values.from !== "typedintl") {
    return ctx.fail('Missing or invalid --from. Expected: "code-list-v3" | "typedintl".');
  }
  const [file] = positionals;
  if (file === undefined) return ctx.fail("Missing the registry <file> to import.");
  const sources = ctx.getProvider(values.cwd);
  const { loadRegistryFile } = await import("./codegen/generate.js");
  const { importRegistry } = await import("./contract/import-registry.js");
  const result = importRegistry(await loadRegistryFile(sources, file), {
    from: values.from,
    name: values.name,
    version: values["contract-version"],
    typeBase: values["type-base"],
  });
  for (const warning of result.warnings)
    ctx.io.stderr(`${ERROR_PREFIX} warning: ${shown(warning)}`);
  if (result.issues.length > 0) {
    ctx.io.stderr(
      result.issues
        .map((issue) => `${ERROR_PREFIX} ${file}: ${shown(issue.path)}: ${shown(issue.message)}`)
        .join("\n"),
    );
    return 1;
  }
  const out = values.out ?? "errors.registry.json";
  await sources.writeFile(out, `${JSON.stringify(result.registry, null, 2)}\n`);
  ctx.io.stdout(`Imported ${result.codes} codes (--from ${values.from}) -> ${out}`);
  return 0;
}

async function runExplain(ctx: CommandContext): Promise<number> {
  const { values, positionals } = withArgsErrors("explain", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        config: { type: "string", short: "c" },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );
  checkPositionals("explain", positionals, 0);
  const sources = ctx.getProvider(values.cwd);
  const config = await loadConfig(sources, values.config);
  const { dumpContract } = await import("./explain.js");
  ctx.io.stdout(JSON.stringify(await dumpContract(sources, config), null, 2));
  return 0;
}

/** Global flag letting config and registry modules resolve outside the project root. */
const ALLOW_OUTSIDE_ROOT = "--allow-outside-root";

const COMMAND_RUNNERS: Readonly<Record<string, (ctx: CommandContext) => Promise<number>>> = {
  check: runCheck,
  explain: runExplain,
  migrate: runMigrate,
  export: runExport,
  import: runImport,
  gen: runGen,
  contract: runContract,
  "import-registry": runImportRegistry,
};

/** Commands an earlier release had, with what to do instead. */
const REMOVED_COMMANDS: Readonly<Record<string, string>> = {
  compile:
    '"typedintl compile" was removed in 0.6.0. Delete the generated module and use icuSyntax from "@typedintl/core/syntax/icu": the runtime parser formats as fast, and the Vite and Next.js plugins precompile catalogs at build time.',
};

/** Why `command` does not run: removed in an earlier release, or never a command. */
function unknownCommandMessage(command: string): string {
  return Object.hasOwn(REMOVED_COMMANDS, command)
    ? (REMOVED_COMMANDS[command] ?? "")
    : `Unknown command "${command}". Run "typedintl --help" for usage.`;
}

/**
 * Run a `typedintl` CLI command (`check`, `explain`, `migrate`, `export`, `import`, `gen`, `contract`,
 * `import-registry`) in-process.
 *
 * @param argv - Arguments after the binary name, e.g. `["check", "--format", "json"]`.
 * @param io - Output sinks and provider factory; defaults to `process.stdout` / `stderr` and disk.
 * @returns The process exit code: `0` on success, `1` when `check` reports problems,
 * `2` on usage errors (unknown command or flag, bad value) and runtime errors (unreadable or
 * invalid file).
 * @example
 * ```ts
 * const lines: string[] = [];
 * const code = await runCli(["check", "--format", "json"], {
 *   stdout: (message) => lines.push(message),
 *   stderr: (message) => lines.push(message),
 *   createProvider: () => createMemorySourceProvider({ "locales/en.json": "{}" }),
 * });
 * ```
 */
export async function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): Promise<number> {
  if (argv[0] === "--version" || argv[0] === "-v") {
    io.stdout(TYPEDINTL_CLI_VERSION);
    return 0;
  }
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    io.stdout(HELP_TEXT);
    return 0;
  }

  const [command, ...flags] = argv;
  const allowOutsideRoot = flags.includes(ALLOW_OUTSIDE_ROOT);
  const rest = flags.filter((arg) => arg !== ALLOW_OUTSIDE_ROOT);
  if (rest.includes("--help") || rest.includes("-h")) {
    io.stdout(COMMAND_HELP[String(command)] ?? HELP_TEXT);
    return 0;
  }

  // Every line prefixed, so text from a project (in an error message) never starts a line: no
  // GitHub workflow command, and no control or format character reaches the terminal.
  const fail = (message: string): number => {
    io.stderr(
      message
        .split("\n")
        .map((line) => `${ERROR_PREFIX} ${shown(line)}`)
        .join("\n"),
    );
    return 2;
  };
  const onWarning = (message: string): void => {
    io.stderr(`${ERROR_PREFIX} warning: ${shown(message)}`);
  };
  const getProvider =
    io.createProvider ??
    ((cwd?: string) => createDiskSourceProvider(cwd, { onWarning, allowOutsideRoot }));
  const runner = Object.hasOwn(COMMAND_RUNNERS, String(command))
    ? COMMAND_RUNNERS[String(command)]
    : undefined;

  try {
    if (!runner) return fail(unknownCommandMessage(String(command)));
    return await runner({ args: rest, io, getProvider, fail });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}
